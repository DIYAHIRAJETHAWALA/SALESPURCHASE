import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  useUploadedData,
  UploadResult,
  OutletData,
  ItemRow,
} from '../context/UploadedDataContext';
import { normalizeOutletStr, resolveCanonicalOutlet, isTotalRowLabel } from '../utils/outletFuzzy';
import { isCoreFoodItem, CORE_FOOD_CATEGORIES, FoodCategory, getFoodCategory, getFoodCategories } from '../utils/coreFoodFilter';
import { fuzzyMatch } from '../utils/fuzzySearch';
import { parseExcelFileClientSide } from '../utils/clientExcelParser';
import { clientHeaders } from '../utils/clientId';
import { compactDatasetsForSync } from '../utils/clientFactoryFranchise';
import { RecipeModal } from '../components/RecipeModal';
import { DEFAULT_RECIPE_BOM, findMatchingRecipe, RecipeBomItem } from '../utils/recipeBom';
import {
  UploadCloud,
  Store,
  Search,
  FileSpreadsheet,
  Package,
  TrendingUp,
  Percent,
  Layers,
  AlertCircle,
  CheckCircle2,
  Calendar,
  X,
  History,
  Trash2,
  Info,
  Copy,
  Check,
  Download,
} from 'lucide-react';

const isJunkItemName = (name: string): boolean => {
  const low = String(name || '').trim().toLowerCase();
  if (!low || isTotalRowLabel(low)) return true;
  if (/^col\s*\d+$/i.test(low)) return true;
  if (['price', 'rate', 'mrp', 'total qty', 'total quantity', 'total count', 'sr no', 'sr. no', 's.no', 'sno'].includes(low)) {
    return true;
  }
  return false;
};

const isOutletLikeName = (name: string, knownOutlets?: Set<string>): boolean => {
  const raw = String(name || '').trim();
  if (!raw) return false;
  if (knownOutlets && knownOutlets.has(normalizeOutletStr(raw))) return true;
  if (/^\([^)]+\)\s*-/i.test(raw)) return true;
  if (/\bOUT-\d+\b/i.test(raw)) return true;
  if (/\b(enterprise|tastify|r k foods|msr foods|narayan food|shakti fast food|gajanand food|r j foods|n p food|samito food|warehouse)\b/i.test(raw)) {
    return true;
  }
  return false;
};

const isPackagingName = (name: string): boolean => {
  const low = String(name || '').toLowerCase();
  return ['cup', 'straw', 'paper', 'bag', 'box', 'dish', 'puree', 'bottle', 'water', 'parcel', 'charger'].some((w) =>
    low.includes(w)
  );
};

const getMatchedSalesForPurchaseItem = (purchItem: ItemRow, outletItems: ItemRow[]): number => {
  if (purchItem.sales_qty > 0) return purchItem.sales_qty;
  if (isPackagingName(purchItem.name)) return 0;
  const cat = getFoodCategory(purchItem.name);
  if (cat === 'Other') return 0;
  const low = purchItem.name.toLowerCase();
  if (low.includes('jain') && low.includes('tikki')) {
    return outletItems
      .filter((it) => it.sales_qty > 0 && it.name.toLowerCase().includes('jain') && (it.name.toLowerCase().includes('tikki') || it.name.toLowerCase().includes('burger')))
      .reduce((s, it) => s + it.sales_qty, 0);
  }
  if (low.includes('aloo') && low.includes('tikki')) {
    return outletItems
      .filter((it) => it.sales_qty > 0 && it.name.toLowerCase().includes('aloo') && (it.name.toLowerCase().includes('tikki') || it.name.toLowerCase().includes('burger')))
      .reduce((s, it) => s + it.sales_qty, 0);
  }
  if (low.includes('veg') && low.includes('tikki')) {
    const vegMatches = outletItems.filter(
      (it) => it.sales_qty > 0 && it.name.toLowerCase().includes('veg') && (it.name.toLowerCase().includes('tikki') || it.name.toLowerCase().includes('burger'))
    );
    if (vegMatches.length > 0) return vegMatches.reduce((s, it) => s + it.sales_qty, 0);
  }
  if (low.includes('cheesy') || low.includes('patty')) {
    return outletItems
      .filter((it) => it.sales_qty > 0 && getFoodCategory(it.name) === 'Burger' && (it.name.toLowerCase().includes('cheesy') || it.name.toLowerCase().includes('cheese')))
      .reduce((s, it) => s + it.sales_qty, 0);
  }
  return outletItems
    .filter((it) => it.sales_qty > 0 && getFoodCategory(it.name) === cat)
    .reduce((s, it) => s + it.sales_qty, 0);
};

export interface CategoryUploadPageProps {
  mode?: 'summary' | 'outlets_qty';
}

export const CategoryUploadPage: React.FC<CategoryUploadPageProps> = ({ mode = 'summary' }) => {
  const { datasets, setDatasets } = useUploadedData();
  // -1 = Merged view, 0+ = individual file tab
  const [activeCategoryIdx, setActiveCategoryIdx] = useState<number>(-1);
  const [activeRawSheetIdx, setActiveRawSheetIdx] = useState<number>(0);
  const [selectedOutlet, setSelectedOutlet] = useState<string>(() =>
    datasets.length > 0 ? '__ALL__' : ''
  );
  const [selectedItem, setSelectedItem] = useState<string>(
    mode === 'summary' ? '__SUMMARY__' : '__ALL_ITEMS__'
  );
  const [outletQuickSearch, setOutletQuickSearch] = useState<string>('');
  const [outletSearchOpen, setOutletSearchOpen] = useState<boolean>(false);
  const [copiedCol, setCopiedCol] = useState<string | null>(null);

  const copyColumnValues = (colKey: string, values: Array<string | number>) => {
    const text = values.map((v) => String(v ?? '')).join('\n');
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedCol(colKey);
      setTimeout(() => setCopiedCol((cur) => (cur === colKey ? null : cur)), 1500);
    } catch {}
  };

  const renderCopyBtn = (colKey: string, values: Array<string | number>, label = 'Copy column') => (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        copyColumnValues(colKey, values);
      }}
      title={label}
      className={`inline-flex items-center gap-1 ml-1.5 px-1.5 py-0.5 rounded border text-[10px] font-semibold transition-colors cursor-pointer ${
        copiedCol === colKey
          ? 'bg-emerald-600 text-white border-emerald-600'
          : 'bg-white/80 text-slate-500 border-slate-300 hover:text-slate-900 hover:border-slate-400'
      }`}
    >
      {copiedCol === colKey ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
      {copiedCol === colKey && <span>Copied</span>}
    </button>
  );

  React.useEffect(() => {
    setSelectedItem(mode === 'summary' ? '__SUMMARY__' : '__ALL_ITEMS__');
    setOutletQuickSearch('');
    setOutletSearchOpen(false);
    if (mode === 'outlets_qty') {
      setActiveCategoryIdx(-1);
    }
  }, [mode]);
  // Date / period controls
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [periodLabel, setPeriodLabel] = useState<string>('');
  const [showDateInput, setShowDateInput] = useState<boolean>(false);
  const [showHistory, setShowHistory] = useState<boolean>(false);
  const [itemSearch, setItemSearch] = useState<string>('');
  const [hideZeroSales, setHideZeroSales] = useState<boolean>(false);
  const [itemTypeFilter, setItemTypeFilter] = useState<'all' | 'sales' | 'purchase'>('all');
  const [coreItemsOnly, setCoreItemsOnly] = useState<boolean>(false);
  const [selectedFoodCategory, setSelectedFoodCategory] = useState<'__ALL__' | FoodCategory>('__ALL__');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedKpiInfo, setSelectedKpiInfo] = useState<
    'sales_qty' | 'sales_amt' | 'purch_qty' | 'purch_amt' | 'qty_diff' | 'rm_pct' | null
  >(null);
  const [selectedSalesFileIdx, setSelectedSalesFileIdx] = useState<string>('__ALL__');
  const [selectedPurchaseFileIdx, setSelectedPurchaseFileIdx] = useState<string>('__ALL__');
  const [modalRecipe, setModalRecipe] = useState<{
    recipe: RecipeBomItem | null;
    clickedItemName: string;
    qtySold: number;
    outletName?: string;
  } | null>(null);

  React.useEffect(() => {
    if (datasets.length > 0 && !selectedOutlet) {
      setSelectedOutlet('__ALL__');
    }
  }, [datasets.length, selectedOutlet]);

  // When activeCategoryIdx is -1 → merged view; else show that specific dataset
  const data = activeCategoryIdx >= 0 ? (datasets[activeCategoryIdx] || null) : null;

  // ── Merged data across selected Sales + Purchase datasets (or ALL) ───────
  const mergedData = useMemo(() => {
    if (datasets.length === 0) return null;
    const isPurchDataset = (d: UploadResult) =>
      d.report_type === 'purchase' ||
      d.category === 'purchase' ||
      d.outlets.some((o) => o.summary.purchase_units > 0 || (o.summary.purchase_amount || 0) > 0);

    let activeDatasets = datasets;
    if (selectedSalesFileIdx !== '__ALL__' || selectedPurchaseFileIdx !== '__ALL__') {
      const chosen = new Set<number>();
      if (selectedSalesFileIdx !== '__ALL__') {
        const sIdx = Number(selectedSalesFileIdx);
        if (datasets[sIdx]) chosen.add(sIdx);
      } else {
        datasets.forEach((d, i) => {
          if (!isPurchDataset(d) || d.outlets.some((o) => o.summary.total_sales_qty > 0 || (o.summary.sales_amount || 0) > 0)) {
            chosen.add(i);
          }
        });
      }
      if (selectedPurchaseFileIdx !== '__ALL__') {
        const pIdx = Number(selectedPurchaseFileIdx);
        if (datasets[pIdx]) chosen.add(pIdx);
      } else {
        datasets.forEach((d, i) => {
          if (isPurchDataset(d)) chosen.add(i);
        });
      }
      activeDatasets = Array.from(chosen)
        .sort((a, b) => a - b)
        .map((i) => datasets[i])
        .filter(Boolean);
    }

    // Collect all outlets across selected datasets, merge items by canonical outlet key + item name
    const outletMap = new Map<string, OutletData>();
    for (const ds of activeDatasets) {
      const dsOutlets: OutletData[] =
        ds.outlets && ds.outlets.length > 0
          ? ds.outlets
          : (ds.raw_sheets || []).flatMap((sheet) => {
              const headers = sheet.headers || [];
              const rows = sheet.rows || [];
              if (headers.length === 0 || rows.length === 0) return [];
              // Never turn horizontal outlet-column sheets into food items
              if (headers.some((h) => isOutletLikeName(String(h || '')))) return [];
              let outletColIdx = headers.findIndex((h) => {
                const low = String(h || '').toLowerCase();
                return low.includes('outlet') || low.includes('location') || low.includes('branch') || low.includes('store');
              });
              if (outletColIdx === -1) outletColIdx = 0;
              const isPurch = (ds.report_type || '').toLowerCase() === 'purchase' || ds.filename.toLowerCase().includes('purchase');
              const outList: OutletData[] = [];
              for (const r of rows) {
                const outletName = String(r[outletColIdx] ?? '').trim();
                if (!outletName || /^[\d.,\-%]+$/.test(outletName) || isTotalRowLabel(outletName)) continue;
                const items: ItemRow[] = [];
                let rowSum = 0;
                headers.forEach((h, cIdx) => {
                  if (cIdx === outletColIdx || !h || isJunkItemName(String(h)) || isOutletLikeName(String(h))) return;
                  const num = parseFloat(String(r[cIdx] ?? '').replace(/,/g, ''));
                  if (isNaN(num) || num === 0) return;
                  rowSum += num;
                  items.push({
                    name: String(h).trim(),
                    size: '',
                    menu_ref: '',
                    individual_sales: isPurch ? 0 : num,
                    combo_sales: 0,
                    sales_qty: isPurch ? 0 : num,
                    purchase_packs: isPurch ? num : 0,
                    purchase_units: isPurch ? num : 0,
                    sales_amount: 0,
                    purchase_amount: 0,
                    rmd_pct: 0,
                    size_breakdown: {},
                  });
                });
                if (items.length > 0) {
                  outList.push({
                    outlet: outletName,
                    items,
                    summary: {
                      individual_sales: isPurch ? 0 : rowSum,
                      combo_sales: 0,
                      total_sales_qty: isPurch ? 0 : rowSum,
                      purchase_packs: isPurch ? rowSum : 0,
                      purchase_units: isPurch ? rowSum : 0,
                      sales_amount: 0,
                      purchase_amount: 0,
                      rmd_pct: 0,
                      size_breakdown: {},
                    },
                  });
                }
              }
              return outList;
            });

      const knownOutlets = new Set(dsOutlets.map((x) => normalizeOutletStr(x.outlet)));
      const extractOutCode = (s: string) => (s.match(/\bOUT-\d+\b/i)?.[0] || '').toUpperCase();
      const stripOutCode = (s: string) =>
        normalizeOutletStr(s.replace(/\b(out|mf)\s*[-_]?\s*\d+\b/gi, ''));

      for (const o of dsOutlets) {
        const canonical = resolveCanonicalOutlet(o.outlet);
        let key = normalizeOutletStr(canonical);
        if (!key) continue;
        if (!outletMap.has(key)) {
          const curCode = extractOutCode(canonical);
          const curStripped = stripOutCode(canonical);
          for (const [existingKey, existingVal] of outletMap.entries()) {
            const exCode = extractOutCode(existingVal.outlet);
            const exStripped = stripOutCode(existingVal.outlet);
            if (curCode && exCode) {
              if (curCode === exCode) {
                key = existingKey;
                break;
              }
            } else if (curStripped && exStripped && curStripped === exStripped) {
              key = existingKey;
              if (curCode && !exCode) {
                existingVal.outlet = canonical;
              }
              break;
            }
          }
        }
        const cleanItems = (o.items || [])
          .filter((it) => !isJunkItemName(it.name) && !isOutletLikeName(it.name, knownOutlets))
          .map((it) => {
            const low = it.name.replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').toLowerCase().trim();
            if (low.includes('loaded fries') || low.includes('loded fries') || (low.includes('french fries') && low.includes('2 dip'))) {
              const sQty = it.sales_qty || (it.individual_sales || 0) + (it.combo_sales || 0);
              return {
                ...it,
                name: 'Loaded Fries',
                individual_sales: sQty,
                combo_sales: 0,
                sales_qty: sQty,
              };
            }
            return it;
          });
        if (outletMap.has(key)) {
          const existing = outletMap.get(key)!;
          // Merge items by item name inside the same outlet
          const itemMap = new Map<string, ItemRow>();
          for (const it of existing.items) {
            itemMap.set(it.name.toLowerCase().trim(), { ...it });
          }
          for (const it of cleanItems) {
            const ik = it.name.toLowerCase().trim();
            if (itemMap.has(ik)) {
              const cur = itemMap.get(ik)!;
              cur.individual_sales += it.individual_sales || 0;
              cur.combo_sales += it.combo_sales || 0;
              cur.sales_qty += it.sales_qty || 0;
              cur.purchase_packs += it.purchase_packs || 0;
              cur.purchase_units += it.purchase_units || 0;
              cur.sales_amount = (cur.sales_amount || 0) + (it.sales_amount || 0);
              cur.purchase_amount = (cur.purchase_amount || 0) + (it.purchase_amount || 0);
              cur.rmd_pct = cur.purchase_units > 0 ? Math.round((cur.sales_qty / cur.purchase_units) * 10000) / 100 : 0;
            } else {
              itemMap.set(ik, { ...it });
            }
          }
          existing.items = Array.from(itemMap.values());
          // Merge summary
          existing.summary.individual_sales += o.summary.individual_sales;
          existing.summary.combo_sales += o.summary.combo_sales;
          existing.summary.total_sales_qty += o.summary.total_sales_qty;
          existing.summary.purchase_packs += o.summary.purchase_packs;
          existing.summary.purchase_units += o.summary.purchase_units;
        } else {
          outletMap.set(key, {
            outlet: canonical,
            items: cleanItems.map((it) => ({ ...it })),
            summary: { ...o.summary },
          });
        }
      }
    }
    const outlets = Array.from(outletMap.values());
    // Recalculate RMD for merged
    for (const o of outlets) {
      o.summary.rmd_pct = o.summary.purchase_units > 0
        ? Math.round((o.summary.total_sales_qty / o.summary.purchase_units) * 10000) / 100
        : 0;
    }
    return {
      filename: `${activeDatasets.length} files merged`,
      category: `All Files Merged (${activeDatasets.length})`,
      outlets,
      raw_sheets: activeDatasets.flatMap(d => d.raw_sheets || []),
    } as unknown as UploadResult;
  }, [datasets, selectedSalesFileIdx, selectedPurchaseFileIdx]);

  // Active data: merged or single file, filtered to Core 7 Food Items and selected Food Category
  const rawActiveData = activeCategoryIdx === -1 ? mergedData : data;
  const activeData = useMemo(() => {
    if (!rawActiveData) return rawActiveData;
    if (!coreItemsOnly && selectedFoodCategory === '__ALL__') return rawActiveData;
    const filteredOutlets = rawActiveData.outlets.map((o) => {
      const items = o.items.filter((it) => {
        if (coreItemsOnly && !isCoreFoodItem(it.name)) return false;
        if (selectedFoodCategory !== '__ALL__' && !getFoodCategories(it.name).includes(selectedFoodCategory)) {
          return false;
        }
        return true;
      });
      const individual_sales = items.reduce((s, r) => s + (r.individual_sales || 0), 0);
      const combo_sales = items.reduce((s, r) => s + (r.combo_sales || 0), 0);
      const total_sales_qty = items.reduce((s, r) => s + (r.sales_qty || 0), 0);
      const purchase_packs = items.reduce((s, r) => s + (r.purchase_packs || 0), 0);
      const purchase_units = items.reduce((s, r) => s + (r.purchase_units || 0), 0);
      const rmd_pct =
        purchase_units > 0 ? Math.round((total_sales_qty / purchase_units) * 10000) / 100 : 0;
      return {
        ...o,
        items,
        summary: {
          ...o.summary,
          individual_sales,
          combo_sales,
          total_sales_qty,
          purchase_packs,
          purchase_units,
          rmd_pct,
        },
      };
    });
    return { ...rawActiveData, outlets: filteredOutlets };
  }, [rawActiveData, coreItemsOnly, selectedFoodCategory]);

  // Keep selectedItem valid whenever activeData, category, or outlet changes
  React.useEffect(() => {
    if (!activeData) return;
    if (selectedItem === '__SUMMARY__' && selectedOutlet !== '__ALL__') {
      setSelectedItem('__ALL_ITEMS__');
      return;
    }
    if (selectedItem === '__ALL_ITEMS__' && selectedOutlet === '__ALL__') {
      return;
    }
    if (selectedItem !== '__SUMMARY__' && selectedItem !== '__ALL_ITEMS__') {
      const existsInCurrent =
        selectedOutlet === '__ALL__'
          ? activeData.outlets.some((o) => o.items.some((it) => it.name === selectedItem))
          : activeData.outlets
              .find((o) => o.outlet === selectedOutlet)
              ?.items.some((it) => it.name === selectedItem);
      if (!existsInCurrent) {
        setSelectedItem('__ALL_ITEMS__');
      }
    }
  }, [activeData, selectedOutlet, selectedItem]);

  const outletAmountMap = useMemo(() => {
    const map = new Map<string, { salesAmt: number; purchAmt: number }>();
    if (!activeData) return map;
    for (const o of activeData.outlets) {
      let salesAmt = 0;
      let purchAmt = 0;
      for (const it of o.items || []) {
        if ((it.sales_amount ?? 0) > 0 || (it.purchase_amount ?? 0) > 0) {
          salesAmt += it.sales_amount ?? 0;
          purchAmt += it.purchase_amount ?? 0;
        } else {
          const unitPrice = parseFloat(String(it.menu_ref || '').replace(/[^0-9.]/g, '')) || 0;
          if (unitPrice > 0) {
            salesAmt += unitPrice * (it.sales_qty || 0);
            purchAmt += unitPrice * (it.purchase_units || 0);
          }
        }
      }
      map.set(o.outlet, { salesAmt, purchAmt });
    }
    return map;
  }, [activeData]);

  const mergedTotals = useMemo(() => {
    if (!activeData) {
      return { salesQty: 0, salesAmt: 0, purchQty: 0, purchAmt: 0, diffQty: 0, rmdPct: 0 };
    }
    let salesQty = 0;
    let salesAmt = 0;
    let purchQty = 0;
    let purchAmt = 0;
    for (const o of activeData.outlets) {
      salesQty += o.summary.total_sales_qty || 0;
      purchQty += o.summary.purchase_units || 0;
      const amts = outletAmountMap.get(o.outlet);
      if (amts) {
        salesAmt += amts.salesAmt;
        purchAmt += amts.purchAmt;
      }
    }
    const rmdPct = purchQty > 0 ? Math.round((salesQty / purchQty) * 10000) / 100 : 0;
    return { salesQty, salesAmt, purchQty, purchAmt, diffQty: salesQty - purchQty, rmdPct };
  }, [activeData, outletAmountMap]);

  const handleFilesUpload = async (
    files: FileList | File[],
    sdOverride?: string,
    edOverride?: string,
    labelOverride?: string,
    roleOverride?: 'sales' | 'purchase'
  ) => {
    const fileArr = Array.from(files);
    if (fileArr.length === 0) return;

    setLoading(true);
    setError(null);
    try {
      const uploaded: UploadResult[] = [];
      for (const file of fileArr) {
        const json = await parseExcelFileClientSide(file, {
          periodLabel: labelOverride || periodLabel || file.name,
          startDate: sdOverride || startDate || '',
          endDate: edOverride || endDate || '',
          reportType: roleOverride,
        });
        json.uploaded_at = new Date().toLocaleString();
        uploaded.push(json);
      }

      const existing = new Map(datasets.map((d) => [d.filename, d]));
      for (const u of uploaded) existing.set(u.filename, u);
      const nextDatasets = [...existing.values()];
      setDatasets(nextDatasets);
      // Persist uploaded Excels to this user's own scoped store and sync Factory & Franchise pages
      try {
        await fetch('/api/saved', {
          method: 'PUT',
          headers: clientHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ datasets: compactDatasetsForSync(nextDatasets) }),
        });
        await fetch('/api/factory-franchise/sync', {
          method: 'POST',
          headers: clientHeaders(),
        });
      } catch {
        // Non-blocking sync fallback
      }
      // Always switch to Merged view after upload so ALL files are visible together
      setActiveCategoryIdx(-1);
      setActiveRawSheetIdx(0);
      setSelectedOutlet('__ALL__');
      setSelectedItem(mode === 'summary' ? '__SUMMARY__' : '__ALL_ITEMS__');
      setItemSearch('');
    } catch (err: any) {
      setError(err?.message || 'Failed to parse Excel file.');
    } finally {
      setLoading(false);
    }
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>, role?: 'sales' | 'purchase') => {
    if (e.target.files && e.target.files.length > 0) {
      handleFilesUpload(e.target.files, undefined, undefined, undefined, role);
      e.target.value = '';
    }
  };

  const handleCategorySwitch = (idx: number) => {
    setActiveCategoryIdx(idx);
    setActiveRawSheetIdx(0);
    const nextData = idx === -1 ? mergedData : datasets[idx];
    if (selectedOutlet !== '__ALL__' && nextData && !nextData.outlets.some((o) => o.outlet === selectedOutlet)) {
      setSelectedOutlet('__ALL__');
    }
    setSelectedItem(mode === 'summary' ? '__SUMMARY__' : '__ALL_ITEMS__');
  };

  const normItemKey = (s: string) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

  const purchaseItemNames = useMemo(() => {
    const set = new Set<string>();
    for (const ds of datasets) {
      if (ds.category === 'purchase') {
        for (const o of ds.outlets) {
          for (const it of o.items) {
            const k = normItemKey(it.name);
            if (k) set.add(k);
          }
        }
      }
    }
    return set;
  }, [datasets]);

  const uniqueItemNames = useMemo(() => {
    if (!activeData) return [];
    const knownOutlets = new Set(activeData.outlets.map((o) => normalizeOutletStr(o.outlet)));
    const seen = new Set<string>();
    const names: string[] = [];
    for (const o of activeData.outlets) {
      for (const it of o.items) {
        const key = normItemKey(it.name);
        if (
          key &&
          !isJunkItemName(it.name) &&
          !isOutletLikeName(it.name, knownOutlets) &&
          !seen.has(key)
        ) {
          seen.add(key);
          names.push(it.name.replace(/\s+/g, ' ').trim());
        }
      }
    }
    return names.sort((a, b) => a.localeCompare(b));
  }, [activeData]);

  const activeOutletData = useMemo(() => {
    if (!activeData || !selectedOutlet || selectedOutlet === '__ALL__') return null;
    return activeData.outlets.find((o) => o.outlet === selectedOutlet) || null;
  }, [activeData, selectedOutlet]);

  const instantOutletMatches = useMemo(() => {
    if (!activeData) return [];
    const q = outletQuickSearch.trim().toLowerCase();
    if (!q) return activeData.outlets;
    const startsWith: OutletData[] = [];
    const contains: OutletData[] = [];
    for (const o of activeData.outlets) {
      const low = o.outlet.toLowerCase();
      if (low.startsWith(q)) {
        startsWith.push(o);
      } else if (low.includes(q)) {
        contains.push(o);
      }
    }
    return [...startsWith, ...contains];
  }, [activeData, outletQuickSearch]);

  const filteredOutlets = useMemo(() => {
    if (!activeData) return [];
    const oq = outletQuickSearch.trim().toLowerCase();
    const q = itemSearch.trim();
    return activeData.outlets.filter((o) => {
      if (oq && !o.outlet.toLowerCase().includes(oq)) return false;
      if (!q) return true;
      return (
        fuzzyMatch(q, o.outlet) ||
        o.items.some((it) => fuzzyMatch(q, it.name, it.size, it.menu_ref))
      );
    });
  }, [activeData, itemSearch, outletQuickSearch]);

  const itemMatchesTerm = (it: ItemRow, term: string, termCat: FoodCategory | 'Other'): boolean => {
    const isPurchItem =
      purchaseItemNames.has(normItemKey(it.name)) || it.purchase_packs > 0 || it.purchase_units > 0;
    const itemCats = getFoodCategories(it.name);
    if (termCat !== 'Other' && itemCats.includes(termCat)) {
      if (isPurchItem && it.name.toLowerCase().includes('jain') && !term.toLowerCase().includes('jain')) {
        return false;
      }
      return true;
    }
    if (it.sales_qty > 0) {
      const rec = findMatchingRecipe(it.name, DEFAULT_RECIPE_BOM);
      if (rec && rec.ingredients.some((ing) => fuzzyMatch(term, ing.name))) {
        return true;
      }
    }
    if (isPurchItem) {
      const rec = findMatchingRecipe(term, DEFAULT_RECIPE_BOM);
      if (rec && rec.ingredients.some((ing) => fuzzyMatch(it.name, ing.name))) {
        return true;
      }
    }
    return false;
  };

  const filteredAllOutletItems = useMemo(() => {
    if (!activeData || selectedOutlet !== '__ALL__' || selectedItem === '__SUMMARY__') return [];
    const oq = outletQuickSearch.trim().toLowerCase();
    const q = itemSearch.trim();
    const selectedCat =
      selectedItem !== '__ALL_ITEMS__' ? getFoodCategory(selectedItem) : 'Other';
    const searchCat = q ? getFoodCategory(q) : 'Other';
    const rows: Array<{ outlet: string; item: ItemRow }> = [];
    for (const o of activeData.outlets) {
      if (oq && !o.outlet.toLowerCase().includes(oq)) continue;
      for (const it of o.items) {
        const isPurchItem =
          purchaseItemNames.has(normItemKey(it.name)) || it.purchase_packs > 0 || it.purchase_units > 0;
        if (selectedItem !== '__ALL_ITEMS__' && normItemKey(it.name) !== normItemKey(selectedItem)) {
          if (!itemMatchesTerm(it, selectedItem, selectedCat)) {
            continue;
          }
        }
        if (itemTypeFilter === 'sales' && it.sales_qty === 0) continue;
        if (itemTypeFilter === 'purchase' && !isPurchItem) continue;
        if (hideZeroSales && it.sales_qty === 0 && !isPurchItem) continue;
        if (q && !fuzzyMatch(q, o.outlet, it.name, it.size, it.menu_ref)) {
          if (!itemMatchesTerm(it, q, searchCat)) {
            continue;
          }
        }
        rows.push({ outlet: o.outlet, item: it });
      }
    }
    return rows.sort((a, b) => {
      const aHasP = a.item.purchase_packs > 0 || a.item.purchase_units > 0 ? 1 : 0;
      const bHasP = b.item.purchase_packs > 0 || b.item.purchase_units > 0 ? 1 : 0;
      if (aHasP !== bHasP) return bHasP - aHasP;
      return b.item.purchase_units - a.item.purchase_units || b.item.purchase_packs - a.item.purchase_packs;
    });
  }, [activeData, selectedOutlet, selectedItem, itemSearch, outletQuickSearch, hideZeroSales, itemTypeFilter]);

  const filteredItems = useMemo(() => {
    if (!activeOutletData) return [];
    const q = itemSearch.trim();
    const selectedCat =
      selectedItem !== '__ALL_ITEMS__' && selectedItem !== '__SUMMARY__'
        ? getFoodCategory(selectedItem)
        : 'Other';
    const searchCat = q ? getFoodCategory(q) : 'Other';
    const list = activeOutletData.items.filter((item) => {
      const isPurchItem =
        purchaseItemNames.has(normItemKey(item.name)) || item.purchase_packs > 0 || item.purchase_units > 0;
      if (selectedItem !== '__ALL_ITEMS__' && selectedItem !== '__SUMMARY__' && normItemKey(item.name) !== normItemKey(selectedItem)) {
        if (!itemMatchesTerm(item, selectedItem, selectedCat)) {
          return false;
        }
      }
      if (itemTypeFilter === 'sales' && item.sales_qty === 0) return false;
      if (itemTypeFilter === 'purchase' && !isPurchItem) return false;
      if (hideZeroSales && item.sales_qty === 0 && !isPurchItem) return false;
      if (!q) return true;
      if (fuzzyMatch(q, item.name, item.size, item.menu_ref)) return true;
      return itemMatchesTerm(item, q, searchCat);
    });
    return [...list].sort((a, b) => {
      const aHasP = a.purchase_packs > 0 || a.purchase_units > 0 ? 1 : 0;
      const bHasP = b.purchase_packs > 0 || b.purchase_units > 0 ? 1 : 0;
      if (aHasP !== bHasP) return bHasP - aHasP;
      return b.purchase_units - a.purchase_units || b.purchase_packs - a.purchase_packs;
    });
  }, [activeOutletData, selectedItem, itemSearch, hideZeroSales, itemTypeFilter]);

  const handleDownloadExcel = async () => {
    if (!activeData) return;
    const summaryOutlets =
      selectedOutlet === '__ALL__'
        ? filteredOutlets
        : activeOutletData
        ? [activeOutletData]
        : [];

    if (mode === 'summary') {
      const sheetRows: Array<Array<string | number>> = [
        ['Outlet Name', 'Total Sales (₹)', 'Total Purchase (₹)', 'RM %'],
      ];
      let totSales = 0;
      let totPurch = 0;
      for (const o of summaryOutlets) {
        const amts = outletAmountMap.get(o.outlet) || { salesAmt: 0, purchAmt: 0 };
        const sa = Number(amts.salesAmt.toFixed(2));
        const pa = Number(amts.purchAmt.toFixed(2));
        const rm = sa > 0 ? `${((pa * 100) / sa).toFixed(2)}%` : 'N/A';
        sheetRows.push([o.outlet, sa, pa, rm]);
        totSales += sa;
        totPurch += pa;
      }
      const totRm = totSales > 0 ? `${((totPurch * 100) / totSales).toFixed(2)}%` : 'N/A';
      sheetRows.push([
        `Grand Total (${summaryOutlets.length} outlets)`,
        Number(totSales.toFixed(2)),
        Number(totPurch.toFixed(2)),
        totRm,
      ]);

      const ws = XLSX.utils.aoa_to_sheet(sheetRows);
      ws['!cols'] = [{ wch: 42 }, { wch: 18 }, { wch: 20 }, { wch: 12 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'SP Difference');
      XLSX.writeFile(wb, 'SP_Difference_Report.xlsx');
      return;
    }

    const summary_rows = summaryOutlets.map((o) => {
      const amts = outletAmountMap.get(o.outlet) || { salesAmt: 0, purchAmt: 0 };
      return {
        outlet: o.outlet,
        individual_sales: o.summary.individual_sales,
        combo_sales: o.summary.combo_sales,
        total_sales_qty: o.summary.total_sales_qty,
        sales_amount: amts.salesAmt,
        purchase_packs: o.summary.purchase_packs,
        purchase_units: o.summary.purchase_units,
        purchase_amount: amts.purchAmt,
      };
    });

    const item_rows =
      selectedOutlet === '__ALL__'
        ? (selectedItem === '__SUMMARY__'
            ? filteredOutlets.flatMap((o) =>
                o.items.map((it) => ({ outlet: o.outlet, item: it }))
              )
            : filteredAllOutletItems
          ).map(({ outlet, item }) => ({
            outlet,
            category: getFoodCategory(item.name),
            name: item.name,
            size: item.size || '',
            individual_sales: item.individual_sales,
            combo_sales: item.combo_sales,
            sales_qty: item.sales_qty,
            sales_amount: item.sales_amount || 0,
            purchase_packs: item.purchase_packs,
            purchase_units: item.purchase_units,
            purchase_amount: item.purchase_amount || 0,
          }))
        : filteredItems.map((item) => ({
            outlet: selectedOutlet,
            category: getFoodCategory(item.name),
            name: item.name,
            size: item.size || '',
            individual_sales: item.individual_sales,
            combo_sales: item.combo_sales,
            sales_qty: item.sales_qty,
            sales_amount: item.sales_amount || 0,
            purchase_packs: item.purchase_packs,
            purchase_units: item.purchase_units,
            purchase_amount: item.purchase_amount || 0,
          }));

    try {
      const res = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename_prefix:
            selectedOutlet === '__ALL__'
              ? `All_Outlets_Sales_Purchase_RM_${selectedFoodCategory === '__ALL__' ? 'All' : selectedFoodCategory}`
              : `${selectedOutlet}_Sales_Purchase_RM`,
          summary_rows,
          item_rows,
        }),
      });
      if (!res.ok) {
        throw new Error(`Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        selectedOutlet === '__ALL__'
          ? 'Sales_Purchase_Difference_RM_Report.xlsx'
          : `${selectedOutlet.replace(/[^a-zA-Z0-9_-]/g, '_')}_Sales_Purchase_RM.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err?.message || 'Failed to download Excel report.');
    }
  };

  const getItemAmt = (item: ItemRow, kind: 'sales' | 'purchase'): number => {
    const direct = kind === 'sales' ? item.sales_amount || 0 : item.purchase_amount || 0;
    if (direct > 0) return direct;
    const unitPrice = parseFloat(String(item.menu_ref || '').replace(/[^0-9.]/g, '')) || 0;
    if (unitPrice > 0) {
      return unitPrice * (kind === 'sales' ? item.sales_qty || 0 : item.purchase_units || 0);
    }
    return 0;
  };

  const formatAmt = (n: number) =>
    n > 0 ? `₹${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : '—';

  const formatNum = (n: number) =>
    Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 2 });

  const computeRealMeasure = (
    qty: number,
    sizeStr?: string,
    packs?: number,
    itemName?: string,
    kind: 'sales' | 'purchase' = 'sales'
  ): { baseVal: number; baseUnit: 'g' | 'ml' | 'sachet' | 'pcs'; display: string } => {
    if (!qty || qty <= 0) return { baseVal: 0, baseUnit: 'pcs', display: '' };
    const raw = String(sizeStr || '').trim();
    const lowName = String(itemName || '').toLowerCase();
    const fmt = (val: number) =>
      Number.isInteger(val) ? val.toLocaleString() : val.toLocaleString(undefined, { maximumFractionDigits: 2 });

    const formatOut = (baseVal: number, baseUnit: 'g' | 'ml' | 'sachet' | 'pcs') => {
      if (baseUnit === 'g') {
        return baseVal >= 1000 ? `${fmt(baseVal / 1000)} kg` : `${fmt(baseVal)} g`;
      }
      if (baseUnit === 'ml') {
        return baseVal >= 1000 ? `${fmt(baseVal / 1000)} L` : `${fmt(baseVal)} ml`;
      }
      if (baseUnit === 'sachet') {
        return `${fmt(baseVal)} sachet (${fmt(baseVal / 20)} pkt)`;
      }
      return `${fmt(baseVal)} pcs`;
    };

    const packBase = kind === 'purchase' && packs && packs > 0 ? packs : qty;
    if (lowName.includes('tikki')) {
      const pcs = packBase * 6;
      return { baseVal: pcs, baseUnit: 'pcs', display: `${fmt(pcs)} pcs (${fmt(packBase)} pkt)` };
    }

    // 1. Explicit size string with '=' (e.g. "1 pkt = 2.5 kg")
    if (raw.includes('=')) {
      const lastSeg = raw.split('=').map((s) => s.trim()).pop() || '';
      const m = lastSeg.match(/(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|ml|l|ltr|litre|litres|pcs|pc|pic|pics)/i);
      if (m) {
        const val = parseFloat(m[1]);
        const u = m[2].toLowerCase();
        const count = packs && packs > 0 ? packs : qty;
        if (u === 'kg') return { baseVal: count * val * 1000, baseUnit: 'g', display: formatOut(count * val * 1000, 'g') };
        if (u === 'g' || u === 'gm' || u === 'gms') return { baseVal: count * val, baseUnit: 'g', display: formatOut(count * val, 'g') };
        if (u === 'l' || u === 'ltr' || u === 'litre' || u === 'litres') return { baseVal: count * val * 1000, baseUnit: 'ml', display: formatOut(count * val * 1000, 'ml') };
        if (u === 'ml') return { baseVal: qty * val, baseUnit: 'ml', display: formatOut(qty * val, 'ml') };
        return { baseVal: count * val, baseUnit: 'pcs', display: `${fmt(count * val)} pcs (${fmt(count)} pkt)` };
      }
    }

    // 2. Explicit unit in size string (e.g. "250ml", "2.5 kg")
    const matches = [...raw.matchAll(/(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|ml|l|ltr|litre|litres|pcs|pc|pic|pics)/gi)];
    if (matches.length > 0) {
      const wv = matches.find((x) => /^(kg|g|gm|gms|ml|l|ltr|litre|litres)$/i.test(x[2])) || matches[matches.length - 1];
      const val = parseFloat(wv[1]);
      const u = wv[2].toLowerCase();
      if (u === 'kg') return { baseVal: qty * val * 1000, baseUnit: 'g', display: formatOut(qty * val * 1000, 'g') };
      if (u === 'g' || u === 'gm' || u === 'gms') return { baseVal: qty * val, baseUnit: 'g', display: formatOut(qty * val, 'g') };
      if (u === 'l' || u === 'ltr' || u === 'litre' || u === 'litres') return { baseVal: qty * val * 1000, baseUnit: 'ml', display: formatOut(qty * val * 1000, 'ml') };
      if (u === 'ml') return { baseVal: qty * val, baseUnit: 'ml', display: formatOut(qty * val, 'ml') };
      return { baseVal: qty * val, baseUnit: 'pcs', display: formatOut(qty * val, 'pcs') };
    }

    // 3. Automatic real-world math by item type & Sales vs Purchase
    if (lowName.includes('fries')) {
      if (kind === 'purchase') {
        const kg = packBase * 2.5;
        return { baseVal: kg * 1000, baseUnit: 'g', display: formatOut(kg * 1000, 'g') };
      }
      // Sales: 100g per plate
      return { baseVal: qty * 100, baseUnit: 'g', display: formatOut(qty * 100, 'g') };
    }
    if (lowName.includes('coffee') || lowName.includes('chocolate') || lowName.includes('choclet')) {
      if (kind === 'purchase' || lowName.includes('pouch') || lowName.includes('premix') || lowName.includes('powder')) {
        // 1 pouch = 500ml
        return { baseVal: packBase * 500, baseUnit: 'ml', display: formatOut(packBase * 500, 'ml') };
      }
      const mlPerCup =
        lowName.includes('35') || lowName.includes('45') || lowName.includes('large') || lowName.includes('bigger')
          ? 350
          : lowName.includes('30') || lowName.includes('29') || lowName.includes('medium') || lowName.includes('big')
          ? 300
          : 250;
      return { baseVal: qty * mlPerCup, baseUnit: 'ml', display: formatOut(qty * mlPerCup, 'ml') };
    }
    if (lowName.includes('mayo') || lowName.includes('ketchup') || lowName.includes('sachet')) {
      const sachets = kind === 'purchase' ? packBase * 20 : qty;
      return { baseVal: sachets, baseUnit: 'sachet', display: formatOut(sachets, 'sachet') };
    }
    if (lowName.includes('masala') || lowName.includes('seasoning') || lowName.includes('peri')) {
      const g = (kind === 'purchase' ? packBase : qty * 0.005) * 1000; // 1kg pack vs 5g per serving
      return { baseVal: g, baseUnit: 'g', display: formatOut(g, 'g') };
    }
    if (lowName.includes('mozzarella')) {
      const g = (kind === 'purchase' ? packBase * 2 : qty * 0.04) * 1000; // 2kg pack vs 40g per pizza
      return { baseVal: g, baseUnit: 'g', display: formatOut(g, 'g') };
    }
    if (lowName.includes('chutney') || lowName.includes('chatni')) {
      const g = (kind === 'purchase' ? packBase : qty * 0.02) * 1000; // 1kg pack vs 20g per item
      return { baseVal: g, baseUnit: 'g', display: formatOut(g, 'g') };
    }
    if (lowName.includes('jain') && lowName.includes('tikki')) {
      const pcs = packBase * 6;
      return { baseVal: pcs, baseUnit: 'pcs', display: `${fmt(pcs)} pcs (${fmt(packBase)} pkt)` };
    }
    if (lowName.includes('tikki')) {
      const pcs = packBase * 6;
      return { baseVal: pcs, baseUnit: 'pcs', display: `${fmt(pcs)} pcs (${fmt(packBase)} pkt)` };
    }
    if (lowName.includes('bun')) {
      const pcs = packBase * 6;
      return { baseVal: pcs, baseUnit: 'pcs', display: `${fmt(pcs)} pcs (${fmt(packBase)} pkt)` };
    }
    if (lowName.includes('garlic')) {
      const pcs = packBase * 15;
      return { baseVal: pcs, baseUnit: 'pcs', display: `${fmt(pcs)} pcs (${fmt(packBase)} pkt)` };
    }
    if (lowName.includes('bread') || lowName.includes('base')) {
      const pcs = packBase * 4;
      return { baseVal: pcs, baseUnit: 'pcs', display: `${fmt(pcs)} pcs (${fmt(packBase)} pkt)` };
    }
    if (lowName.includes('patty')) {
      const pcs = packBase * 20;
      return { baseVal: pcs, baseUnit: 'pcs', display: `${fmt(pcs)} pcs (${fmt(packBase)} pkt)` };
    }
    if (lowName.includes('dip')) {
      const pcs = packBase * 50;
      return { baseVal: pcs, baseUnit: 'pcs', display: `${fmt(pcs)} pcs (${fmt(packBase)} pkt)` };
    }
    if (kind === 'purchase' && packs && packs > 0 && packs !== qty) {
      return { baseVal: qty, baseUnit: 'pcs', display: `${fmt(packs)} pkt (${fmt(qty)} pcs)` };
    }
    return { baseVal: qty, baseUnit: 'pcs', display: formatOut(qty, 'pcs') };
  };

  const formatMeasureQty = (
    qty: number,
    sizeStr?: string,
    packs?: number,
    itemName?: string,
    kind: 'sales' | 'purchase' = 'sales'
  ): string => computeRealMeasure(qty, sizeStr, packs, itemName, kind).display;

  const computePurchaseDiff = (purchItem: ItemRow, salesSource: ItemRow[]): { diffVal: number; display: string } => {
    const bought = computeRealMeasure(purchItem.purchase_units, purchItem.size, purchItem.purchase_packs, purchItem.name, 'purchase');
    const matchedSales = getMatchedSalesForPurchaseItem(purchItem, salesSource);
    const lowName = String(purchItem.name || '').toLowerCase();
    const fmt = (val: number) =>
      Number.isInteger(val) ? val.toLocaleString() : val.toLocaleString(undefined, { maximumFractionDigits: 2 });

    let soldBase = matchedSales;
    if (bought.baseUnit === 'g') {
      if (lowName.includes('fries')) soldBase = matchedSales * 100;
      else if (lowName.includes('mozzarella')) soldBase = matchedSales * 40;
      else if (lowName.includes('masala') || lowName.includes('seasoning') || lowName.includes('peri')) soldBase = matchedSales * 5;
      else soldBase = matchedSales * 20;
    } else if (bought.baseUnit === 'ml') {
      soldBase = matchedSales * 300;
    }

    const diff = bought.baseVal - soldBase;
    const sign = diff > 0 ? '+' : diff < 0 ? '-' : '';
    const abs = Math.abs(diff);

    if (bought.baseUnit === 'g') {
      const txt = abs >= 1000 ? `${fmt(abs / 1000)} kg` : `${fmt(abs)} g`;
      return { diffVal: diff, display: `${sign}${txt}` };
    }
    if (bought.baseUnit === 'ml') {
      const txt = abs >= 1000 ? `${fmt(abs / 1000)} L` : `${fmt(abs)} ml`;
      return { diffVal: diff, display: `${sign}${txt}` };
    }
    if (bought.baseUnit === 'sachet') {
      return { diffVal: diff, display: `${sign}${fmt(abs)} sachet` };
    }
    return { diffVal: diff, display: `${sign}${fmt(abs)} pcs` };
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <FileSpreadsheet className="w-7 h-7 text-blue-600" />
            <span>{mode === 'outlets_qty' ? 'All Outlets Qty' : 'SP Difference'}</span>
          </h1>
          {mode === 'outlets_qty' && (
            <p className="text-xs text-slate-500 mt-0.5">
              Outlet-wise Sales &amp; Purchase quantities — compare Sales Items and Purchase Raw Materials
            </p>
          )}
        </div>

        {/* Upload Button (SP Difference only) */}
        {mode === 'summary' && (
        <div className="flex flex-col sm:flex-row items-center gap-2">
          {/* Date range toggle */}
          <button
            type="button"
            onClick={() => setShowDateInput((v) => !v)}
            className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border text-sm font-semibold transition-colors ${
              showDateInput
                ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Calendar className="w-4 h-4" />
            {startDate ? `${startDate}${endDate ? ' → ' + endDate : ''}` : 'Set Date / Week / Month'}
            {startDate && (
              <X
                className="w-3.5 h-3.5 text-slate-400 hover:text-red-500"
                onClick={(e) => {
                  e.stopPropagation();
                  setStartDate('');
                  setEndDate('');
                  setPeriodLabel('');
                }}
              />
            )}
          </button>

          <label className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm shadow-sm cursor-pointer transition-colors">
            <UploadCloud className="w-4 h-4" />
            <span>{loading ? 'Processing...' : 'Upload Sales Excel'}</span>
            <input
              type="file"
              accept=".xlsx,.xlsm,.xls,.csv"
              multiple
              onChange={(e) => onFileChange(e, 'sales')}
              disabled={loading}
              className="hidden"
            />
          </label>

          <label className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold text-sm shadow-sm cursor-pointer transition-colors">
            <UploadCloud className="w-4 h-4" />
            <span>{loading ? 'Processing...' : 'Upload Purchase Excel'}</span>
            <input
              type="file"
              accept=".xlsx,.xlsm,.xls,.csv"
              multiple
              onChange={(e) => onFileChange(e, 'purchase')}
              disabled={loading}
              className="hidden"
            />
          </label>

          {datasets.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border text-sm font-semibold transition-colors cursor-pointer ${
                  showHistory
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <History className="w-4 h-4" />
                <span>History ({datasets.length})</span>
              </button>
          )}

          {datasets.length > 0 && (
              <button
                type="button"
                onClick={async () => {
                setDatasets([]);
                setActiveCategoryIdx(-1);
                setSelectedOutlet('');
                setSelectedItem('__ALL_ITEMS__');
                setItemSearch('');
                setError(null);
                try {
                  await fetch('/api/saved', {
                    method: 'PUT',
                    headers: clientHeaders({ 'Content-Type': 'application/json' }),
                    body: JSON.stringify({ datasets: [] }),
                  });
                  await fetch('/api/factory-franchise/sync', {
                    method: 'POST',
                    headers: clientHeaders(),
                  });
                } catch {}
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-sm transition-colors"
            >
              <X className="w-4 h-4" />
              <span>Clear</span>
            </button>
          )}
        </div>
        )}
      </div>

      {/* Saved Upload History Panel */}
      {showHistory && datasets.length > 0 && (
        <div className="bg-white border border-indigo-200 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-indigo-600" />
              <span>Saved Sales &amp; Purchase Excel History ({datasets.length} files)</span>
            </h3>
            <button type="button" onClick={() => setShowHistory(false)} className="text-slate-400 hover:text-slate-700">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {datasets.map((ds, idx) => {
              const isPurch = (ds.report_type || '').toLowerCase() === 'purchase' || ds.filename.toLowerCase().includes('purchase');
              return (
                <div key={ds.filename} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2.5">
                    <span className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] ${
                      isPurch ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                    }`}>
                      {isPurch ? 'Purchase' : 'Sales'}
                    </span>
                    <div>
                      <p className="font-semibold text-slate-900">{ds.filename}</p>
                      <p className="text-slate-500 text-[11px]">
                        {ds.outlets.length} outlets • {ds.period_label || ds.category}
                        {ds.uploaded_at ? ` • Saved: ${ds.uploaded_at}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCategoryIdx(idx);
                        setShowHistory(false);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-semibold cursor-pointer"
                    >
                      View
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const next = datasets.filter((_, i) => i !== idx);
                        setDatasets(next);
                        setActiveCategoryIdx(-1);
                        try {
                          await fetch('/api/saved', {
                            method: 'PUT',
                            headers: clientHeaders({ 'Content-Type': 'application/json' }),
                            body: JSON.stringify({ datasets: compactDatasetsForSync(next) }),
                          });
                          await fetch('/api/factory-franchise/sync', {
                            method: 'POST',
                            headers: clientHeaders(),
                          });
                        } catch {}
                      }}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                      title="Delete from history"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Date / Period Input Panel */}
      {showDateInput && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="flex items-center gap-2 flex-1">
            <Calendar className="w-4 h-4 text-indigo-600 flex-shrink-0" />
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-600 whitespace-nowrap">
              Period Label (optional):
            </span>
            <input
              type="text"
              value={periodLabel}
              onChange={(e) => setPeriodLabel(e.target.value)}
              placeholder="e.g. Week 45, Nov 2026..."
              className="flex-1 px-3 py-1.5 text-sm border border-indigo-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-400 bg-white"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold uppercase text-indigo-600 whitespace-nowrap">From:</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-1.5 text-sm border border-indigo-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-400 bg-white"
            />
            <span className="text-xs font-bold uppercase text-indigo-600 whitespace-nowrap">To:</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3 py-1.5 text-sm border border-indigo-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-400 bg-white"
            />
          </div>
          <p className="text-xs text-indigo-500">
            Upload your Excel file after setting these — the period will be tagged to it.
          </p>
        </div>
      )}

      {/* Error Alert */}
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl flex items-center gap-2.5 text-sm">
          <AlertCircle className="w-5 h-5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Empty State Dropzone */}
      {!activeData && !loading && (
        <label className="block border-2 border-dashed border-slate-300 hover:border-blue-500 bg-white rounded-2xl p-12 text-center cursor-pointer transition-colors">
          <UploadCloud className="w-12 h-12 text-blue-500 mx-auto mb-3" />
          <p className="text-base font-semibold text-slate-800">
            Click to upload any Excel or CSV file (.xlsx, .xls, .csv)
          </p>
          <p className="text-sm text-slate-500 mt-1">
            Works with Category Outlet Reports, raw POS Sales CSVs, Purchase/Order Excel files, and any unknown spreadsheet.
          </p>
          <input
            type="file"
            accept=".xlsx,.xlsm,.xls,.csv"
            multiple
            onChange={onFileChange}
            className="hidden"
          />
        </label>
      )}

      {/* Loaded Content */}
      {activeData && (
        <>
          {/* File Tabs — Merged first, then each individual file (SP Difference only) */}
          {mode === 'summary' && (
            <>
              {activeData && activeData.outlets.length > 0 && (
                <button
                  type="button"
                  onClick={handleDownloadExcel}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm shadow-sm transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Excel</span>
                </button>
              )}

              {datasets.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowHistory((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border text-sm font-semibold transition-colors cursor-pointer ${
                    showHistory
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <History className="w-4 h-4" />
                  <span>History ({datasets.length})</span>
                </button>
              )}

              {datasets.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {/* Merged tab */}
                  <button
                    onClick={() => handleCategorySwitch(-1)}
                    className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors flex items-center gap-1.5 ${
                      activeCategoryIdx === -1
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    📊 All Files Merged ({datasets.length})
                  </button>
                  {/* Individual file tabs */}
                  {datasets.map((ds, idx) => (
                    <button
                      key={`${ds.filename}-${idx}`}
                      onClick={() => handleCategorySwitch(idx)}
                      className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
                        idx === activeCategoryIdx
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {ds.category}
                    </button>
                  ))}
                </div>
              )}

              {datasets.length >= 2 && (
                <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-sm flex flex-wrap items-center gap-3">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Compare Any 2 Excel Files for RM %:
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-semibold text-emerald-700">Sales Excel:</label>
                    <select
                      value={selectedSalesFileIdx}
                      onChange={(e) => {
                        setSelectedSalesFileIdx(e.target.value);
                        setActiveCategoryIdx(-1);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold border border-emerald-200 rounded-xl bg-emerald-50/50 text-slate-800"
                    >
                      <option value="__ALL__">All Sales Files</option>
                      {datasets.map((ds, idx) => (
                        <option key={`s-${ds.filename}-${idx}`} value={String(idx)}>
                          {ds.filename}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-semibold text-amber-700">Purchase Excel:</label>
                    <select
                      value={selectedPurchaseFileIdx}
                      onChange={(e) => {
                        setSelectedPurchaseFileIdx(e.target.value);
                        setActiveCategoryIdx(-1);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold border border-amber-200 rounded-xl bg-amber-50/50 text-slate-800"
                    >
                      <option value="__ALL__">All Purchase Files</option>
                      {datasets.map((ds, idx) => (
                        <option key={`p-${ds.filename}-${idx}`} value={String(idx)}>
                          {ds.filename}
                        </option>
                      ))}
                    </select>
                  </div>
                  {(selectedSalesFileIdx !== '__ALL__' || selectedPurchaseFileIdx !== '__ALL__') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSalesFileIdx('__ALL__');
                        setSelectedPurchaseFileIdx('__ALL__');
                      }}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-800 underline cursor-pointer"
                    >
                      Reset to All
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {/* Food Category Option Bar (Burger, Pizza, Sandwich, Fries, Garlic Bread, Cold Coffee, Cold Chocolate) */}
          {activeData.outlets.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-sm flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 mr-1">
                Food Category:
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedFoodCategory('__ALL__');
                  setSelectedItem('__ALL_ITEMS__');
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  selectedFoodCategory === '__ALL__'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                All Categories
              </button>
              {CORE_FOOD_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setSelectedFoodCategory(cat);
                    setSelectedItem('__ALL_ITEMS__');
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                    selectedFoodCategory === cat
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-indigo-50/70 text-indigo-800 hover:bg-indigo-100'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          {/* File Info + Outlet Selector Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {activeCategoryIdx === -1 ? 'All Files Merged' : 'Loaded Category Workbook'}
                </div>
                <div className="text-base font-bold text-slate-900">
                  {activeData.category}{' '}
                  <span className="text-xs font-normal text-slate-500">
                    ({activeData.filename} • {activeData.outlets.length} outlets)
                  </span>
                  {activeCategoryIdx >= 0 && (data?.start_date || data?.week_label || data?.month_label || (data?.period_label && data?.period_label !== data?.filename)) && (
                    <div className="text-xs font-normal text-slate-500 mt-1 flex items-center gap-2 flex-wrap">
                      {data?.period_label && data?.period_label !== data?.filename && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                          {data.period_label}
                        </span>
                      )}
                      {data?.start_date && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-semibold">
                          <Calendar className="w-3 h-3" />
                          {data.start_date}{data.end_date ? ` → ${data.end_date}` : ''}
                        </span>
                      )}
                      {data?.week_label && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-semibold">
                          {data.week_label}
                        </span>
                      )}
                      {data?.month_label && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-semibold">
                          {data.month_label}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Outlet Search & Selectors */}
            {activeData.outlets.length > 0 && (
              <div className="flex flex-col md:flex-row md:items-center gap-3 flex-wrap">
                {/* Instant Dynamic Outlet Search */}
                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={outletQuickSearch}
                    onFocus={() => setOutletSearchOpen(true)}
                    onBlur={() => setTimeout(() => setOutletSearchOpen(false), 180)}
                    onChange={(e) => {
                      setOutletQuickSearch(e.target.value);
                      if (selectedOutlet !== '__ALL__') {
                        setSelectedOutlet('__ALL__');
                      }
                      setOutletSearchOpen(true);
                    }}
                    placeholder="Search outlet instantly (e.g. S, Adajan)..."
                    className="w-full pl-9 pr-8 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {outletQuickSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setOutletQuickSearch('');
                        setSelectedOutlet('__ALL__');
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      title="Clear outlet search"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {outletSearchOpen && outletQuickSearch.trim().length > 0 && (
                    <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-40 max-h-72 overflow-y-auto divide-y divide-slate-100">
                      <div className="px-3 py-1.5 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Matching Outlets ({instantOutletMatches.length})
                      </div>
                      {instantOutletMatches.length === 0 ? (
                        <div className="px-3 py-3 text-xs text-slate-400 text-center">
                          No outlets match "{outletQuickSearch}"
                        </div>
                      ) : (
                        instantOutletMatches.map((o) => {
                          const amts = outletAmountMap.get(o.outlet);
                          const rm = amts && amts.salesAmt > 0 ? `${((amts.purchAmt * 100) / amts.salesAmt).toFixed(2)}%` : 'N/A';
                          return (
                            <button
                              key={o.outlet}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setSelectedOutlet(o.outlet);
                                setOutletQuickSearch(o.outlet);
                                setOutletSearchOpen(false);
                                if (mode === 'outlets_qty') {
                                  setSelectedItem('__ALL_ITEMS__');
                                }
                              }}
                              className="w-full text-left px-3 py-2 hover:bg-blue-50 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <span className="text-xs font-semibold text-slate-900 truncate">{o.outlet}</span>
                              <span className="text-[11px] font-mono text-slate-500 shrink-0">
                                S:{formatNum(o.summary.total_sales_qty)} • P:{formatNum(o.summary.purchase_units)} • {rm}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 whitespace-nowrap">
                    <Store className="w-4 h-4 text-blue-600" />
                    Outlet:
                  </label>
                  <select
                    value={selectedOutlet}
                    onChange={(e) => {
                      const nextOutlet = e.target.value;
                      setSelectedOutlet(nextOutlet);
                      if (mode === 'outlets_qty' && selectedItem === '__SUMMARY__') {
                        setSelectedItem('__ALL_ITEMS__');
                      }
                      setItemSearch('');
                    }}
                    className="w-full sm:w-64 px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="__ALL__">All Outlets ({activeData.outlets.length})</option>
                    {activeData.outlets.map((o) => (
                      <option key={o.outlet} value={o.outlet}>
                        {o.outlet}
                      </option>
                    ))}
                  </select>
                </div>

                {mode === 'outlets_qty' && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 whitespace-nowrap">
                      <Layers className="w-4 h-4 text-indigo-600" />
                      ITEMS:
                    </label>
                    <select
                      value={selectedItem}
                      onChange={(e) => setSelectedItem(e.target.value)}
                      className="w-full sm:w-64 px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="__ALL_ITEMS__">RAW MATERIAL</option>
                      {uniqueItemNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Generic Table Fallback for any unknown spreadsheet */}
          {activeData.outlets.length === 0 && activeData.raw_sheets && activeData.raw_sheets.length > 0 && (() => {
            const activeSheet = activeData.raw_sheets[activeRawSheetIdx] || activeData.raw_sheets[0];
            const q = itemSearch.trim();
            const visibleRows = q
              ? activeSheet.rows.filter((r) => r.some((cell) => fuzzyMatch(q, cell)))
              : activeSheet.rows;

            return (
              <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {activeData.raw_sheets.map((sh, idx) => (
                      <button
                        key={`${sh.sheet_name}-${idx}`}
                        type="button"
                        onClick={() => setActiveRawSheetIdx(idx)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          idx === activeRawSheetIdx
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {sh.sheet_name}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-3 flex-1 max-w-md">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={itemSearch}
                        onChange={(e) => setItemSearch(e.target.value)}
                        placeholder="Search any column in this sheet..."
                        className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <span className="text-xs font-semibold text-slate-500 whitespace-nowrap">
                      {visibleRows.length} rows
                    </span>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        {activeSheet.headers.map((h, i) => (
                          <th key={i} className="py-3 px-4 whitespace-nowrap border-r border-slate-100">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {visibleRows.map((r, rIdx) => (
                        <tr key={rIdx} className="hover:bg-slate-50/80">
                          {r.map((cell, cIdx) => (
                            <td key={cIdx} className="py-2.5 px-4 text-slate-700 whitespace-nowrap border-r border-slate-50">
                              {cell || '0'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {/* Merged Totals KPI Strip */}
          {selectedOutlet === '__ALL__' && activeData.outlets.length > 0 && (
            <>
              <div className={`grid gap-3 ${mode === 'summary' ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'}`}>
                {mode === 'outlets_qty' && (
                  <button
                    type="button"
                    onClick={() => setSelectedKpiInfo((v) => (v === 'sales_qty' ? null : 'sales_qty'))}
                    className={`text-left bg-white border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                      selectedKpiInfo === 'sales_qty' ? 'border-emerald-600 ring-2 ring-emerald-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-[11px] font-bold uppercase text-slate-400">Total Sales Qty</p>
                      <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </div>
                    <p className="text-xl font-extrabold text-emerald-700 mt-1">{formatNum(mergedTotals.salesQty)}</p>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedKpiInfo((v) => (v === 'sales_amt' ? null : 'sales_amt'))}
                  className={`text-left bg-emerald-50/70 border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                    selectedKpiInfo === 'sales_amt' ? 'border-emerald-600 ring-2 ring-emerald-200' : 'border-emerald-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-bold uppercase text-emerald-700">Sales Amount (₹)</p>
                    <Info className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  </div>
                  <p className="text-xl font-extrabold text-emerald-900 mt-1">
                    ₹{mergedTotals.salesAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  </p>
                </button>
                {mode === 'outlets_qty' && (
                  <button
                    type="button"
                    onClick={() => setSelectedKpiInfo((v) => (v === 'purch_qty' ? null : 'purch_qty'))}
                    className={`text-left bg-white border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                      selectedKpiInfo === 'purch_qty' ? 'border-amber-600 ring-2 ring-amber-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-[11px] font-bold uppercase text-slate-400">Total Purchase Qty</p>
                      <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </div>
                    <p className="text-xl font-extrabold text-amber-700 mt-1">{formatNum(mergedTotals.purchQty)}</p>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedKpiInfo((v) => (v === 'purch_amt' ? null : 'purch_amt'))}
                  className={`text-left bg-amber-50/70 border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                    selectedKpiInfo === 'purch_amt' ? 'border-amber-600 ring-2 ring-amber-200' : 'border-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-bold uppercase text-amber-700">Purchase Amount (₹)</p>
                    <Info className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  </div>
                  <p className="text-xl font-extrabold text-amber-900 mt-1">
                    ₹{mergedTotals.purchAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  </p>
                </button>
                {mode === 'outlets_qty' && (
                  <button
                    type="button"
                    onClick={() => setSelectedKpiInfo((v) => (v === 'qty_diff' ? null : 'qty_diff'))}
                    className={`text-left bg-white border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                      selectedKpiInfo === 'qty_diff' ? 'border-rose-600 ring-2 ring-rose-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-[11px] font-bold uppercase text-slate-400">Qty Diff (P − S)</p>
                      <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </div>
                    <p className={`text-xl font-extrabold mt-1 ${(mergedTotals.purchQty - mergedTotals.salesQty) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {(mergedTotals.purchQty - mergedTotals.salesQty) > 0 ? '+' : ''}{formatNum(mergedTotals.purchQty - mergedTotals.salesQty)}
                    </p>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedKpiInfo((v) => (v === 'rm_pct' ? null : 'rm_pct'))}
                  className={`text-left bg-blue-50/80 border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                    selectedKpiInfo === 'rm_pct' ? 'border-blue-600 ring-2 ring-blue-200' : 'border-blue-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-bold uppercase text-blue-700">RM % (Purch/Sales)</p>
                    <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  </div>
                  <p className="text-xl font-extrabold text-blue-900 mt-1">
                    {mergedTotals.salesAmt > 0 ? `${((mergedTotals.purchAmt * 100) / mergedTotals.salesAmt).toFixed(2)}%` : 'N/A'}
                  </p>
                </button>
              </div>

              {/* Side-View Description Drawer */}
              {selectedKpiInfo && (() => {
                const qtyDiff = mergedTotals.purchQty - mergedTotals.salesQty;
                const rmPct = mergedTotals.salesAmt > 0 ? `${((mergedTotals.purchAmt * 100) / mergedTotals.salesAmt).toFixed(2)}%` : 'N/A';
                const salesFiles = datasets.filter((d) => d.category === 'sales').map((d) => d.filename);
                const purchFiles = datasets.filter((d) => d.category === 'purchase').map((d) => d.filename);
                const catLabel = selectedFoodCategory === '__ALL__' ? 'All Categories' : selectedFoodCategory;

                const salesAgg = new Map<string, { name: string; qty: number; amt: number }>();
                const purchAgg = new Map<string, { name: string; qty: number; amt: number }>();
                for (const o of activeData.outlets) {
                  for (const it of o.items) {
                    if (it.sales_qty > 0 || (it.sales_amount || 0) > 0) {
                      const prev = salesAgg.get(it.name) || { name: it.name, qty: 0, amt: 0 };
                      prev.qty += it.sales_qty;
                      prev.amt += it.sales_amount || 0;
                      salesAgg.set(it.name, prev);
                    }
                    if (it.purchase_units > 0 || (it.purchase_amount || 0) > 0) {
                      const prev = purchAgg.get(it.name) || { name: it.name, qty: 0, amt: 0 };
                      prev.qty += it.purchase_units;
                      prev.amt += it.purchase_amount || 0;
                      purchAgg.set(it.name, prev);
                    }
                  }
                }
                const salesItems = Array.from(salesAgg.values()).sort((a, b) => b.amt - a.amt || b.qty - a.qty);
                const purchItems = Array.from(purchAgg.values()).sort((a, b) => b.amt - a.amt || b.qty - a.qty);

                const infoMap = {
                  sales_qty: {
                    title: 'Total Sales Qty',
                    value: formatNum(mergedTotals.salesQty),
                    accent: 'text-emerald-700',
                    purpose: `Shows the total quantity of ${catLabel} food items sold across all ${activeData.outlets.length} outlets.`,
                    source: `Sum of the Qty / Quantity column for ${catLabel} items across all outlet rows in the uploaded Sales Excel/CSV report(s).`,
                    formula: `Sum of ${catLabel} Sales Qty across ${activeData.outlets.length} outlets = ${formatNum(mergedTotals.salesQty)}`,
                    files: salesFiles,
                    showSales: true,
                    showPurch: false,
                  },
                  sales_amt: {
                    title: 'Sales Amount (₹)',
                    value: `₹${mergedTotals.salesAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
                    accent: 'text-emerald-900',
                    purpose: `Shows the total gross ${catLabel} sales revenue earned across all ${activeData.outlets.length} outlets.`,
                    source: `Sum of the Amount / Total (₹) column for ${catLabel} items across all outlet rows in the uploaded Sales Excel/CSV report(s).`,
                    formula: `Sum of ${catLabel} Sales Amount across ${activeData.outlets.length} outlets = ₹${mergedTotals.salesAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
                    files: salesFiles,
                    showSales: true,
                    showPurch: false,
                  },
                  purch_qty: {
                    title: 'Total Purchase Qty',
                    value: formatNum(mergedTotals.purchQty),
                    accent: 'text-amber-700',
                    purpose: `Shows the total ${catLabel} raw material units/pieces/packs purchased by outlets from the Factory.`,
                    source: `Sum of Purchase Qty × Pack Multiplier for ${catLabel} raw materials from the uploaded Purchase Excel report(s).`,
                    formula: `Sum of ${catLabel} Purchase Qty across ${activeData.outlets.length} outlets = ${formatNum(mergedTotals.purchQty)}`,
                    files: purchFiles,
                    showSales: false,
                    showPurch: true,
                  },
                  purch_amt: {
                    title: 'Purchase Amount (₹)',
                    value: `₹${mergedTotals.purchAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
                    accent: 'text-amber-900',
                    purpose: `Shows the total ${catLabel} raw material purchase cost billed across all ${activeData.outlets.length} outlets.`,
                    source: `Sum of Qty × Price (Total ₹) for ${catLabel} raw materials in the uploaded Purchase Excel report(s).`,
                    formula: `Sum of ${catLabel} Purchase Amount across ${activeData.outlets.length} outlets = ₹${mergedTotals.purchAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
                    files: purchFiles,
                    showSales: false,
                    showPurch: true,
                  },
                  qty_diff: {
                    title: 'Qty Diff (P − S)',
                    value: `${qtyDiff > 0 ? '+' : ''}${formatNum(qtyDiff)}`,
                    accent: qtyDiff >= 0 ? 'text-emerald-700' : 'text-rose-700',
                    purpose: `Compares ${catLabel} Total Purchase Qty against Total Sales Qty across all ${activeData.outlets.length} outlets.`,
                    source: 'Calculated directly from Total Purchase Qty minus Total Sales Qty.',
                    formula: `${formatNum(mergedTotals.purchQty)} − ${formatNum(mergedTotals.salesQty)} = ${qtyDiff > 0 ? '+' : ''}${formatNum(qtyDiff)}`,
                    files: [...purchFiles, ...salesFiles],
                    showSales: true,
                    showPurch: true,
                  },
                  rm_pct: {
                    title: 'RM % (Purch/Sales)',
                    value: rmPct,
                    accent: 'text-blue-900',
                    purpose: `Raw Material Cost Percentage for ${catLabel} — shows how much of every ₹100 in Sales goes toward Raw Material Purchases.`,
                    source: 'Calculated from Purchase Amount (₹) divided by Sales Amount (₹) multiplied by 100.',
                    formula: `(₹${mergedTotals.purchAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })} ÷ ₹${mergedTotals.salesAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}) × 100 = ${rmPct}`,
                    files: [...purchFiles, ...salesFiles],
                    showSales: true,
                    showPurch: true,
                  },
                }[selectedKpiInfo];

                return (
                  <div className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-white border-l border-slate-200 shadow-2xl p-5 flex flex-col justify-between overflow-y-auto">
                    <div className="space-y-4">
                      <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                            {catLabel} • All Outlets ({activeData.outlets.length})
                          </p>
                          <h3 className="text-lg font-extrabold text-slate-900 mt-0.5">{infoMap.title}</h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedKpiInfo(null)}
                          className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
                          title="Close"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                        <p className="text-[11px] font-bold uppercase text-slate-400">Current Value</p>
                        <p className={`text-2xl font-extrabold mt-1 ${infoMap.accent}`}>{infoMap.value}</p>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 border border-slate-200 rounded-xl p-3">
                        <div>
                          <span className="text-slate-500 block">Sales Qty / Amt</span>
                          <span className="font-bold text-emerald-700">{formatNum(mergedTotals.salesQty)}</span>
                          <span className="text-slate-400"> • </span>
                          <span className="font-bold text-emerald-900">₹{mergedTotals.salesAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Purch Qty / Amt</span>
                          <span className="font-bold text-amber-700">{formatNum(mergedTotals.purchQty)}</span>
                          <span className="text-slate-400"> • </span>
                          <span className="font-bold text-amber-900">₹{mergedTotals.purchAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Qty Diff (P − S)</span>
                          <span className={`font-bold ${qtyDiff >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {qtyDiff > 0 ? '+' : ''}{formatNum(qtyDiff)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">RM % (Purch/Sales)</span>
                          <span className="font-bold text-blue-700">{rmPct}</span>
                        </div>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                        <p className="text-[11px] font-bold uppercase text-slate-500 mb-1">Calculation</p>
                        <p className="text-xs font-mono text-slate-800 break-words">{infoMap.formula}</p>
                      </div>

                      {infoMap.showSales && salesItems.length > 0 && (
                        <div>
                          <p className="text-xs font-bold uppercase text-emerald-700 mb-1.5">
                            Individual Sales Items ({salesItems.length})
                          </p>
                          <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                            {salesItems.map((it) => (
                              <div key={it.name} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                                <span className="font-medium text-slate-800 truncate">{it.name}</span>
                                <span className="shrink-0 font-mono text-right">
                                  <span className="font-bold text-emerald-700">{formatNum(it.qty)}</span>
                                  <span className="text-slate-400"> • </span>
                                  <span className="font-semibold text-slate-900">
                                    ₹{it.amt.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                  </span>
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {infoMap.showPurch && purchItems.length > 0 && (
                        <div>
                          <p className="text-xs font-bold uppercase text-amber-700 mb-1.5">
                            Individual Purchase Raw Materials ({purchItems.length})
                          </p>
                          <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                            {purchItems.map((it) => (
                              <div key={it.name} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                                <span className="font-medium text-slate-800 truncate">{it.name}</span>
                                <span className="shrink-0 font-mono text-right">
                                  <span className="font-bold text-amber-700">{formatNum(it.qty)}</span>
                                  <span className="text-slate-400"> • </span>
                                  <span className="font-semibold text-slate-900">
                                    ₹{it.amt.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                  </span>
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {infoMap.files.length > 0 && (
                        <div>
                          <p className="text-xs font-bold uppercase text-slate-500 mb-1.5">Source File(s)</p>
                          <ul className="space-y-1">
                            {infoMap.files.map((f, idx) => (
                              <li key={idx} className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center gap-2">
                                <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                <span className="truncate">{f}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedKpiInfo(null)}
                      className="mt-6 w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                );
              })()}
            </>
          )}

          {/* All Outlets Table (Detailed with Item Name, or Combined Summary) */}
          {selectedOutlet === '__ALL__' && (
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={itemSearch}
                    onChange={(e) => {
                      const val = e.target.value;
                      setItemSearch(val);
                      if (mode === 'outlets_qty' && val.trim().length >= 2 && selectedOutlet === '__ALL__' && selectedItem === '__SUMMARY__') {
                        const matchesOutlet = activeData.outlets.some((o) => fuzzyMatch(val, o.outlet));
                        const matchesItem = activeData.outlets.some((o) =>
                          o.items.some((it) => fuzzyMatch(val, it.name, it.size, it.menu_ref))
                        );
                        if (!matchesOutlet && matchesItem) {
                          setSelectedItem('__ALL_ITEMS__');
                        }
                      }
                    }}
                    placeholder="Search raw material or outlet (typo-friendly: tiky, tikky, veg tikki, Adajan)..."
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <label
                    className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer select-none transition-colors ${
                      coreItemsOnly
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                        : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                    title="Show only Cold Coffee (Small/Big/Bigger + Combos), Cold Chocolate (+ Combos), Burger (+ Combos), Sandwich (+ Combos), Pizza (+ Combos), French Fries (+ Combos), and Garlic Bread"
                  >
                    <input
                      type="checkbox"
                      checked={coreItemsOnly}
                      onChange={(e) => setCoreItemsOnly(e.target.checked)}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>Core 7 Food Items Only</span>
                  </label>
                  {mode === 'outlets_qty' && selectedItem !== '__SUMMARY__' && (
                    <>
                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold">
                        <button
                          type="button"
                          onClick={() => setItemTypeFilter('all')}
                          className={`px-2.5 py-1 rounded-md transition-colors ${
                            itemTypeFilter === 'all'
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          All
                        </button>
                        <button
                          type="button"
                          onClick={() => setItemTypeFilter('sales')}
                          className={`px-2.5 py-1 rounded-md transition-colors ${
                            itemTypeFilter === 'sales'
                              ? 'bg-emerald-600 text-white shadow-sm'
                              : 'text-slate-600 hover:text-emerald-700'
                          }`}
                        >
                          Sales Only
                        </button>
                        <button
                          type="button"
                          onClick={() => setItemTypeFilter('purchase')}
                          className={`px-2.5 py-1 rounded-md transition-colors ${
                            itemTypeFilter === 'purchase'
                              ? 'bg-amber-600 text-white shadow-sm'
                              : 'text-slate-600 hover:text-amber-700'
                          }`}
                        >
                          Purchase Only
                        </button>
                      </div>
                      <label className="inline-flex items-center gap-2 text-sm text-slate-600 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={hideZeroSales}
                          onChange={(e) => setHideZeroSales(e.target.checked)}
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        <span>Hide 0-qty items</span>
                      </label>
                    </>
                  )}
                  <span className="text-xs font-semibold text-slate-500">
                    {mode === 'summary' || selectedItem === '__SUMMARY__'
                      ? `Showing ${filteredOutlets.length} of ${activeData.outlets.length} outlets`
                      : `Showing ${filteredAllOutletItems.length} rows`}
                  </span>
                </div>
              </div>

              {mode === 'outlets_qty' && selectedItem !== '__SUMMARY__' && itemTypeFilter === 'all' ? (() => {
                const salesRows = filteredAllOutletItems.filter(({ item }) => item.sales_qty > 0 || item.name.trim().toLowerCase() === 'oil');
                const purchRows = filteredAllOutletItems.filter(
                  ({ item }) =>
                    item.purchase_packs > 0 ||
                    item.purchase_units > 0 ||
                    (purchaseItemNames.has(normItemKey(item.name)) && item.sales_qty === 0)
                );
                const totalS = salesRows.reduce((s, r) => s + r.item.sales_qty, 0);
                const totalP = purchRows.reduce((s, r) => s + (r.item.purchase_packs > 0 ? r.item.purchase_packs : r.item.purchase_units), 0);
                const totalSAmt = salesRows.reduce((s, r) => s + getItemAmt(r.item, 'sales'), 0);
                const totalPAmt = purchRows.reduce((s, r) => s + getItemAmt(r.item, 'purchase'), 0);
                const diffQty = totalP - totalS;
                return (
                  <div className="p-4 bg-slate-50/60 space-y-3">
                    {/* Filtered Sales vs Purchase Difference Bar */}
                    <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
                      <div className="flex flex-wrap items-center gap-5 text-xs font-bold">
                        <span className="text-slate-600">
                          Total Sales Qty: <span className="text-emerald-700 font-extrabold text-sm">{formatNum(totalS)}</span>
                          {totalSAmt > 0 && <span className="ml-1.5 text-emerald-800">({formatAmt(totalSAmt)})</span>}
                        </span>
                        <span className="text-slate-600">
                          Total Purchase Units: <span className="text-amber-700 font-extrabold text-sm">{formatNum(totalP)}</span>
                          {totalPAmt > 0 && <span className="ml-1.5 text-amber-800">({formatAmt(totalPAmt)})</span>}
                        </span>
                        <span className="text-slate-600">
                          Difference (Purch − Sales):{' '}
                          <span className={`font-extrabold text-sm ${diffQty >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                            {diffQty > 0 ? `+${formatNum(diffQty)}` : formatNum(diffQty)}
                          </span>
                        </span>
                      </div>
                    </div>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Left: Sales Items */}
                    <div className="bg-white border border-blue-200 rounded-xl overflow-hidden shadow-sm">
                      <div className="px-4 py-2.5 bg-blue-50/80 border-b border-blue-200 flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-blue-800">
                          Sales Items ({salesRows.length})
                        </span>
                        <span className="text-xs font-bold text-emerald-700">
                          Total Qty: {formatNum(salesRows.reduce((s, r) => s + r.item.sales_qty, 0))}
                        </span>
                      </div>
                      <div className="overflow-x-auto max-h-[600px]">
                        <table className="w-full text-left border-collapse text-sm">
                          <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600 z-10">
                            <tr>
                              <th className="py-2.5 px-3">Outlet</th>
                              <th className="py-2.5 px-3">Food Item Name</th>
                              <th className="py-2.5 px-3 text-right">Sales Qty</th>
                              <th className="py-2.5 px-3 text-right">Used (Weight / Vol)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {salesRows.map(({ outlet, item }, idx) => (
                              <tr key={`s-${outlet}-${item.name}-${idx}`} className="hover:bg-blue-50/40">
                                <td
                                  onClick={() => { setSelectedOutlet(outlet); setItemSearch(''); }}
                                  className="py-2.5 px-3 font-semibold text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
                                >
                                  {outlet}
                                </td>
                                <td className="py-2.5 px-3 font-medium text-slate-900">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const rec = findMatchingRecipe(item.name, DEFAULT_RECIPE_BOM);
                                      setModalRecipe({
                                        recipe: rec,
                                        clickedItemName: item.name,
                                        qtySold: item.sales_qty,
                                        outletName: outlet,
                                      });
                                    }}
                                    className="text-left hover:text-blue-700 hover:underline font-medium"
                                    title="Click to view recipe & cost breakdown"
                                  >
                                    {item.name}
                                  </button>
                                </td>
                                <td className="py-2.5 px-3 text-right font-bold text-emerald-700">{item.sales_qty > 0 ? formatNum(item.sales_qty) : ''}</td>
                                <td className="py-2.5 px-3 text-right font-semibold text-blue-700 whitespace-nowrap">
                                  {formatMeasureQty(item.sales_qty, item.size, undefined, item.name, 'sales')}
                                </td>
                              </tr>
                            ))}
                            {salesRows.length === 0 && (
                              <tr>
                                <td colSpan={4} className="py-8 text-center text-slate-400 font-bold tracking-widest">----</td>
                              </tr>
                            )}
                          </tbody>
                          {salesRows.length > 0 && (
                            <tfoot className="bg-slate-900 text-white text-xs font-bold sticky bottom-0">
                              <tr>
                                <td colSpan={2} className="py-2.5 px-3">Total ({salesRows.length} rows)</td>
                                <td className="py-2.5 px-3 text-right font-mono text-emerald-300">{formatNum(totalS)}</td>
                                <td className="py-2.5 px-3"></td>
                              </tr>
                            </tfoot>
                          )}
                        </table>
                      </div>
                    </div>

                    {/* Right: Purchase Items */}
                    <div className="bg-white border border-amber-200 rounded-xl overflow-hidden shadow-sm">
                      <div className="px-4 py-2.5 bg-amber-50/80 border-b border-amber-200 flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-amber-800">
                          Purchase Items ({purchRows.length})
                        </span>
                        <span className="text-xs font-bold text-amber-700">
                          Total Qty: {formatNum(totalP)}
                        </span>
                      </div>
                      {(() => {
                        const outletSalesByCat = new Map<string, number>();
                        const outletSalesList = new Map<string, Array<{ name: string; qty: number }>>();
                        for (const sr of salesRows) {
                          for (const cat of getFoodCategories(sr.item.name)) {
                            const ck = `${sr.outlet}__${cat}`;
                            outletSalesByCat.set(ck, (outletSalesByCat.get(ck) || 0) + sr.item.sales_qty);
                          }
                          const arr = outletSalesList.get(sr.outlet) || [];
                          arr.push({ name: sr.item.name, qty: sr.item.sales_qty });
                          outletSalesList.set(sr.outlet, arr);
                        }

                        const getMatchingSalesForPurch = (outletName: string, rawName: string): number => {
                          const cat = getFoodCategory(rawName);
                          if (cat !== 'Other') {
                            return outletSalesByCat.get(`${outletName}__${cat}`) || 0;
                          }
                          const arr = outletSalesList.get(outletName) || [];
                          let sum = 0;
                          for (const s of arr) {
                            const rec = findMatchingRecipe(s.name, DEFAULT_RECIPE_BOM);
                            if (rec && rec.ingredients.some((ing) => fuzzyMatch(rawName, ing.name))) {
                              sum += s.qty;
                            }
                          }
                          return sum;
                        };

                        return (
                          <div className="overflow-x-auto max-h-[600px]">
                            <table className="w-full text-left border-collapse text-sm">
                              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600 z-10">
                                <tr>
                                  <th className="py-2.5 px-3">Outlet</th>
                                  <th className="py-2.5 px-3">Raw Material / Item</th>
                                  <th className="py-2.5 px-3 text-right">Purchase Qty</th>
                                  <th className="py-2.5 px-3 text-right">Bought (Weight / Vol)</th>
                                  <th className="py-2.5 px-3 text-right">Difference (P − S)</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {purchRows.map(({ outlet, item }, idx) => {
                                  const boughtUnits = item.purchase_units > 0 ? item.purchase_units : item.purchase_packs;
                                  const matchedSales = getMatchingSalesForPurch(outlet, item.name);
                                  const rowDiff = boughtUnits - matchedSales;
                                  return (
                                    <tr key={`p-${outlet}-${item.name}-${idx}`} className="hover:bg-amber-50/40">
                                      <td
                                        onClick={() => { setSelectedOutlet(outlet); setItemSearch(''); }}
                                        className="py-2.5 px-3 font-semibold text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
                                      >
                                        {outlet}
                                      </td>
                                      <td className="py-2.5 px-3 font-medium text-slate-900">
                                        <span>{item.name}</span>
                                      </td>
                                      <td className="py-2.5 px-3 text-right font-bold text-amber-700">
                                        {formatNum(item.purchase_packs > 0 ? item.purchase_packs : item.purchase_units)}
                                      </td>
                                      <td className="py-2.5 px-3 text-right font-semibold text-amber-800 whitespace-nowrap">
                                        {formatMeasureQty(item.purchase_units, item.size, item.purchase_packs, item.name, 'purchase')}
                                      </td>
                                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                        <span className={`font-bold ${rowDiff >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                                          {rowDiff > 0 ? `+${formatNum(rowDiff)}` : formatNum(rowDiff)}
                                        </span>
                                      </td>
                                    </tr>
                                  );
                                })}
                                {purchRows.length === 0 && (
                                  <tr>
                                    <td colSpan={5} className="py-8 text-center text-slate-400 font-bold tracking-widest">----</td>
                                  </tr>
                                )}
                              </tbody>
                              {purchRows.length > 0 && (
                                <tfoot className="bg-slate-900 text-white text-xs font-bold sticky bottom-0">
                                  <tr>
                                    <td colSpan={2} className="py-2.5 px-3">Total ({purchRows.length} rows)</td>
                                    <td className="py-2.5 px-3 text-right font-mono text-amber-300">{formatNum(totalP)}</td>
                                    <td className="py-2.5 px-3"></td>
                                    <td className="py-2.5 px-3"></td>
                                  </tr>
                                </tfoot>
                              )}
                            </table>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                  </div>
                );
              })() : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-700">
                      <th
                        rowSpan={mode === 'summary' ? 1 : 2}
                        className="py-3 px-4 align-bottom bg-slate-50 border-r border-slate-200 sticky left-0 z-10 min-w-[230px]"
                      >
                        <span className="inline-flex items-center">
                          Outlet Name
                          {renderCopyBtn(
                            'outlet',
                            mode === 'summary' || selectedItem === '__SUMMARY__'
                              ? filteredOutlets.map((o) => o.outlet)
                              : filteredAllOutletItems.map((r) => r.outlet),
                            'Copy all Outlet Names'
                          )}
                        </span>
                      </th>
                      {mode !== 'summary' && selectedItem !== '__SUMMARY__' && (
                        <th rowSpan={2} className="py-3 px-4 align-bottom bg-slate-50 border-r border-slate-200">
                          <span className="inline-flex items-center">
                            Food Item Name
                            {renderCopyBtn(
                              'item_name',
                              filteredAllOutletItems.map((r) => r.item.name),
                              'Copy all Item Names'
                            )}
                          </span>
                        </th>
                      )}
                      {mode === 'summary' ? (
                        <>
                          <th className="py-3 px-4 text-right bg-blue-50/70 text-blue-800 border-r border-slate-200">
                            <span className="inline-flex items-center justify-end">
                              Total Sales (₹)
                              {renderCopyBtn(
                                'sales_amt_sum',
                                filteredOutlets.map((o) => outletAmountMap.get(o.outlet)?.salesAmt || 0),
                                'Copy all Sales Amounts'
                              )}
                            </span>
                          </th>
                          <th className="py-3 px-4 text-right bg-amber-50/70 text-amber-800 border-r border-slate-200">
                            <span className="inline-flex items-center justify-end">
                              Total Purchase (₹)
                              {renderCopyBtn(
                                'purch_amt_sum',
                                filteredOutlets.map((o) => outletAmountMap.get(o.outlet)?.purchAmt || 0),
                                'Copy all Purchase Amounts'
                              )}
                            </span>
                          </th>
                          <th className="py-3 px-4 text-right bg-blue-50/70 text-blue-900 border-r border-slate-200">
                            <span className="inline-flex items-center justify-end">
                              RM %
                              {renderCopyBtn(
                                'rm_pct_sum',
                                filteredOutlets.map((o) => {
                                  const amts = outletAmountMap.get(o.outlet);
                                  const sa = amts?.salesAmt || 0;
                                  const pa = amts?.purchAmt || 0;
                                  return sa > 0 ? `${((pa * 100) / sa).toFixed(2)}%` : 'N/A';
                                }),
                                'Copy all RM %'
                              )}
                            </span>
                          </th>
                        </>
                      ) : (
                        <>
                          <th colSpan={2} className="py-2 px-4 text-center bg-blue-50/70 text-blue-800 border-b border-r border-slate-200">
                            Sales
                          </th>
                          <th colSpan={2} className="py-2 px-4 text-center bg-amber-50/70 text-amber-800 border-b border-r border-slate-200">
                            Purchase
                          </th>
                          <th rowSpan={2} className="py-3 px-4 text-right align-bottom bg-slate-50 border-r border-slate-200">
                            <span className="inline-flex items-center justify-end">
                              Qty Diff (P − S)
                              {renderCopyBtn(
                                'qty_diff_col',
                                selectedItem === '__SUMMARY__'
                                  ? filteredOutlets.map((o) => o.summary.purchase_units - o.summary.total_sales_qty)
                                  : filteredAllOutletItems.map((r) => r.item.purchase_units - r.item.sales_qty),
                                'Copy all Qty Diff'
                              )}
                            </span>
                          </th>
                          <th rowSpan={2} className="py-3 px-4 text-right align-bottom bg-blue-50/70 text-blue-900 border-r border-slate-200">
                            <span className="inline-flex items-center justify-end">
                              RM %
                              {renderCopyBtn(
                                'rm_pct_col',
                                selectedItem === '__SUMMARY__'
                                  ? filteredOutlets.map((o) => {
                                      const amts = outletAmountMap.get(o.outlet);
                                      const sa = amts?.salesAmt || 0;
                                      const pa = amts?.purchAmt || 0;
                                      return sa > 0 ? `${((pa * 100) / sa).toFixed(2)}%` : 'N/A';
                                    })
                                  : filteredAllOutletItems.map((r) => {
                                      const sa = getItemAmt(r.item, 'sales');
                                      const pa = getItemAmt(r.item, 'purchase');
                                      return sa > 0 ? `${((pa * 100) / sa).toFixed(2)}%` : 'N/A';
                                    }),
                                'Copy all RM %'
                              )}
                            </span>
                          </th>
                        </>
                      )}
                    </tr>
                    {mode !== 'summary' && (
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        <th className="py-2.5 px-4 text-right whitespace-nowrap">
                          <span className="inline-flex items-center justify-end">
                            Sales Qty
                            {renderCopyBtn(
                              'sales_qty_col',
                              selectedItem === '__SUMMARY__'
                                ? filteredOutlets.map((o) => o.summary.total_sales_qty)
                                : filteredAllOutletItems.map((r) => r.item.sales_qty),
                              'Copy all Sales Qty'
                            )}
                          </span>
                        </th>
                        <th className="py-2.5 px-4 text-right whitespace-nowrap border-r border-slate-200">
                          <span className="inline-flex items-center justify-end">
                            Sales Amt (₹)
                            {renderCopyBtn(
                              'sales_amt_col',
                              selectedItem === '__SUMMARY__'
                                ? filteredOutlets.map((o) => outletAmountMap.get(o.outlet)?.salesAmt || 0)
                                : filteredAllOutletItems.map((r) => getItemAmt(r.item, 'sales')),
                              'Copy all Sales Amounts'
                            )}
                          </span>
                        </th>
                        <th className="py-2.5 px-4 text-right whitespace-nowrap">
                          <span className="inline-flex items-center justify-end">
                            Purchase Qty
                            {renderCopyBtn(
                              'purch_qty_col',
                              selectedItem === '__SUMMARY__'
                                ? filteredOutlets.map((o) => o.summary.purchase_units)
                                : filteredAllOutletItems.map((r) => (r.item.purchase_packs > 0 ? r.item.purchase_packs : r.item.purchase_units)),
                              'Copy all Purchase Qty'
                            )}
                          </span>
                        </th>
                        <th className="py-2.5 px-4 text-right whitespace-nowrap border-r border-slate-200">
                          <span className="inline-flex items-center justify-end">
                            Purch Amt (₹)
                            {renderCopyBtn(
                              'purch_amt_col',
                              selectedItem === '__SUMMARY__'
                                ? filteredOutlets.map((o) => outletAmountMap.get(o.outlet)?.purchAmt || 0)
                                : filteredAllOutletItems.map((r) => getItemAmt(r.item, 'purchase')),
                              'Copy all Purchase Amounts'
                            )}
                          </span>
                        </th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {mode === 'summary' || selectedItem === '__SUMMARY__'
                      ? filteredOutlets.map((o) => {
                          return (
                            <tr
                              key={o.outlet}
                              onClick={() => {
                                setSelectedOutlet(o.outlet);
                                setOutletQuickSearch(o.outlet);
                                if (mode === 'outlets_qty') {
                                  setSelectedItem('__ALL_ITEMS__');
                                }
                                setItemSearch('');
                              }}
                              className="hover:bg-blue-50/50 cursor-pointer transition-colors"
                            >
                              <td className="py-3 px-4 font-semibold text-blue-700 hover:underline sticky left-0 bg-white border-r border-slate-100 whitespace-nowrap">
                                {o.outlet}
                              </td>
                              {mode !== 'summary' && (
                                <td className="py-3 px-4 text-right font-bold text-emerald-700">
                                  {formatNum(o.summary.total_sales_qty)}
                                </td>
                              )}
                              <td className="py-3 px-4 text-right font-semibold text-emerald-800 border-r border-slate-100">
                                {outletAmountMap.get(o.outlet)?.salesAmt
                                  ? `₹${outletAmountMap.get(o.outlet)!.salesAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                                  : '—'}
                              </td>
                              {mode !== 'summary' && (
                                <td className="py-3 px-4 text-right font-bold text-amber-700">
                                  {formatNum(o.summary.purchase_units)}
                                </td>
                              )}
                              <td className="py-3 px-4 text-right font-semibold text-amber-800 border-r border-slate-100">
                                {outletAmountMap.get(o.outlet)?.purchAmt
                                  ? `₹${outletAmountMap.get(o.outlet)!.purchAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                                  : '—'}
                              </td>
                              {mode !== 'summary' && (() => {
                                const diff = o.summary.purchase_units - o.summary.total_sales_qty;
                                return (
                                  <td className={`py-3 px-4 text-right font-bold border-r border-slate-100 ${diff >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                    {diff > 0 ? `+${formatNum(diff)}` : formatNum(diff)}
                                  </td>
                                );
                              })()}
                              {(() => {
                                const amts = outletAmountMap.get(o.outlet);
                                const sa = amts?.salesAmt || 0;
                                const pa = amts?.purchAmt || 0;
                                const rm = sa > 0 ? `${((pa * 100) / sa).toFixed(2)}%` : 'N/A';
                                return (
                                  <td className="py-3 px-4 text-right font-bold text-blue-800 border-r border-slate-100">
                                    {rm}
                                  </td>
                                );
                              })()}
                            </tr>
                          );
                        })
                      : filteredAllOutletItems.map(({ outlet, item }, idx) => (
                          <tr key={`${outlet}-${item.name}-${idx}`} className="hover:bg-slate-50/80 transition-colors">
                            <td
                              onClick={() => {
                                setSelectedOutlet(outlet);
                                setItemSearch('');
                              }}
                              className="py-3 px-4 font-semibold text-blue-700 hover:underline cursor-pointer"
                            >
                              {outlet}
                            </td>
                            <td className="py-3 px-4 font-semibold text-slate-900">{item.name}</td>
                            <td className="py-3 px-4 text-right font-bold text-emerald-700">
                              {formatNum(item.sales_qty)}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-emerald-800 border-r border-slate-100">
                              {formatAmt(getItemAmt(item, 'sales'))}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-amber-700">
                              {formatNum(item.purchase_packs > 0 ? item.purchase_packs : item.purchase_units)}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-amber-800 border-r border-slate-100">
                              {formatAmt(getItemAmt(item, 'purchase'))}
                            </td>
                            {(() => {
                              const diff = item.purchase_units - item.sales_qty;
                              return (
                                <td className={`py-3 px-4 text-right font-bold border-r border-slate-100 ${diff >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                  {diff > 0 ? `+${formatNum(diff)}` : formatNum(diff)}
                                </td>
                              );
                            })()}
                            {(() => {
                              const sa = getItemAmt(item, 'sales');
                              const pa = getItemAmt(item, 'purchase');
                              return (
                                <td className="py-3 px-4 text-right font-bold text-blue-800 border-r border-slate-100">
                                  {sa > 0 ? `${((pa * 100) / sa).toFixed(2)}%` : 'N/A'}
                                </td>
                              );
                            })()}
                          </tr>
                        ))}
                  </tbody>
                  {(mode === 'summary' || selectedItem === '__SUMMARY__') && filteredOutlets.length > 0 && (() => {
                    const totSales = filteredOutlets.reduce((s, o) => s + o.summary.total_sales_qty, 0);
                    const totPurch = filteredOutlets.reduce((s, o) => s + o.summary.purchase_units, 0);
                    const totSalesAmt = filteredOutlets.reduce((s, o) => s + (outletAmountMap.get(o.outlet)?.salesAmt || 0), 0);
                    const totPurchAmt = filteredOutlets.reduce((s, o) => s + (outletAmountMap.get(o.outlet)?.purchAmt || 0), 0);
                    const totDiff = totPurch - totSales;
                    const totRm = totSalesAmt > 0 ? `${((totPurchAmt * 100) / totSalesAmt).toFixed(2)}%` : 'N/A';
                    return (
                      <tfoot className="bg-slate-900 text-white font-bold text-xs">
                        <tr>
                          <td className="py-3 px-4 sticky left-0 bg-slate-900 border-r border-slate-700">
                            Grand Total ({filteredOutlets.length} outlets)
                          </td>
                          {mode !== 'summary' && (
                            <td className="py-3 px-4 text-right font-mono text-emerald-300">
                              {formatNum(totSales)}
                            </td>
                          )}
                          <td className="py-3 px-4 text-right font-mono text-emerald-200 border-r border-slate-700">
                            {totSalesAmt > 0 ? `₹${totSalesAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : '—'}
                          </td>
                          {mode !== 'summary' && (
                            <td className="py-3 px-4 text-right font-mono text-amber-300">
                              {formatNum(totPurch)}
                            </td>
                          )}
                          <td className="py-3 px-4 text-right font-mono text-amber-200 border-r border-slate-700">
                            {totPurchAmt > 0 ? `₹${totPurchAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : '—'}
                          </td>
                          {mode !== 'summary' && (
                            <td className={`py-3 px-4 text-right font-mono border-r border-slate-700 ${totDiff >= 0 ? 'text-emerald-300' : 'text-red-300'}`}>
                              {totDiff > 0 ? `+${formatNum(totDiff)}` : formatNum(totDiff)}
                            </td>
                          )}
                          <td className="py-3 px-4 text-right font-mono text-blue-300 border-r border-slate-700">
                            {totRm}
                          </td>
                        </tr>
                      </tfoot>
                    );
                  })()}
                </table>
              </div>
              )}
            </div>
          )}

          {/* Outlet Summary KPIs */}
          {activeOutletData && (
            <>
              <div className={`grid gap-4 ${mode === 'summary' ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'}`}>
                {mode === 'outlets_qty' && (
                  <button
                    type="button"
                    onClick={() => setSelectedKpiInfo((v) => (v === 'sales_qty' ? null : 'sales_qty'))}
                    className={`text-left bg-white border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                      selectedKpiInfo === 'sales_qty' ? 'border-emerald-600 ring-2 ring-emerald-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                      <span>Total Sales Qty</span>
                      <span className="flex items-center gap-1.5">
                        <Info className="w-3.5 h-3.5 text-slate-400" />
                        <TrendingUp className="w-4 h-4 text-emerald-500" />
                      </span>
                    </div>
                    <div className="text-2xl font-bold text-emerald-700 mt-2">
                      {activeOutletData.summary.total_sales_qty > 0 ? formatNum(activeOutletData.summary.total_sales_qty) : '----'}
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setSelectedKpiInfo((v) => (v === 'sales_amt' ? null : 'sales_amt'))}
                  className={`text-left bg-emerald-50/70 border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                    selectedKpiInfo === 'sales_amt' ? 'border-emerald-600 ring-2 ring-emerald-200' : 'border-emerald-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-semibold text-emerald-700 uppercase">
                    <span>Sales Amount (₹)</span>
                    <Info className="w-3.5 h-3.5 text-emerald-600" />
                  </div>
                  <div className="text-2xl font-bold text-emerald-900 mt-2">
                    {(outletAmountMap.get(activeOutletData.outlet)?.salesAmt || 0) > 0
                      ? formatAmt(outletAmountMap.get(activeOutletData.outlet)!.salesAmt)
                      : '----'}
                  </div>
                </button>

                {mode === 'outlets_qty' && (
                  <button
                    type="button"
                    onClick={() => setSelectedKpiInfo((v) => (v === 'purch_qty' ? null : 'purch_qty'))}
                    className={`text-left bg-white border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                      selectedKpiInfo === 'purch_qty' ? 'border-orange-600 ring-2 ring-orange-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                      <span>Total Purchase Qty</span>
                      <span className="flex items-center gap-1.5">
                        <Info className="w-3.5 h-3.5 text-slate-400" />
                        <Package className="w-4 h-4 text-orange-500" />
                      </span>
                    </div>
                    <div className="text-2xl font-bold text-orange-700 mt-2">
                      {activeOutletData.summary.purchase_units > 0 ? formatNum(activeOutletData.summary.purchase_units) : '----'}
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setSelectedKpiInfo((v) => (v === 'purch_amt' ? null : 'purch_amt'))}
                  className={`text-left bg-amber-50/70 border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                    selectedKpiInfo === 'purch_amt' ? 'border-amber-600 ring-2 ring-amber-200' : 'border-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-semibold text-amber-700 uppercase">
                    <span>Purchase Amount (₹)</span>
                    <Info className="w-3.5 h-3.5 text-amber-600" />
                  </div>
                  <div className="text-2xl font-bold text-amber-900 mt-2">
                    {(outletAmountMap.get(activeOutletData.outlet)?.purchAmt || 0) > 0
                      ? formatAmt(outletAmountMap.get(activeOutletData.outlet)!.purchAmt)
                      : '----'}
                  </div>
                </button>

                {mode === 'outlets_qty' && (() => {
                  const diff = activeOutletData.summary.purchase_units - activeOutletData.summary.total_sales_qty;
                  return (
                    <button
                      type="button"
                      onClick={() => setSelectedKpiInfo((v) => (v === 'qty_diff' ? null : 'qty_diff'))}
                      className={`text-left bg-white border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                        selectedKpiInfo === 'qty_diff' ? 'border-rose-600 ring-2 ring-rose-200' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                        <span>Diff (Purch − Sales)</span>
                        <Info className="w-3.5 h-3.5 text-slate-400" />
                      </div>
                      <div className={`text-2xl font-bold mt-2 ${diff >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                        {diff > 0 ? `+${formatNum(diff)}` : formatNum(diff)}
                      </div>
                    </button>
                  );
                })()}

                <button
                  type="button"
                  onClick={() => setSelectedKpiInfo((v) => (v === 'rm_pct' ? null : 'rm_pct'))}
                  className={`text-left bg-white border rounded-2xl p-4 shadow-sm transition-all cursor-pointer hover:shadow-md ${
                    selectedKpiInfo === 'rm_pct' ? 'border-blue-600 ring-2 ring-blue-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                    <span>RM %</span>
                    <span className="flex items-center gap-1.5">
                      <Info className="w-3.5 h-3.5 text-slate-400" />
                      <Percent className="w-4 h-4 text-blue-500" />
                    </span>
                  </div>
                  <div className="text-2xl font-bold text-blue-800 mt-2">
                    {(() => {
                      const amts = outletAmountMap.get(activeOutletData.outlet);
                      return amts && amts.salesAmt > 0
                        ? `${((amts.purchAmt * 100) / amts.salesAmt).toFixed(2)}%`
                        : 'N/A';
                    })()}
                  </div>
                </button>
              </div>

              {/* Outlet / Food Category Side-View Description Drawer */}
              {selectedKpiInfo && (() => {
                const amts = outletAmountMap.get(activeOutletData.outlet) || { salesAmt: 0, purchAmt: 0 };
                const sQty = activeOutletData.summary.total_sales_qty;
                const pQty = activeOutletData.summary.purchase_units;
                const diff = pQty - sQty;
                const rmPct = amts.salesAmt > 0 ? `${((amts.purchAmt * 100) / amts.salesAmt).toFixed(2)}%` : 'N/A';
                const catLabel = selectedFoodCategory === '__ALL__' ? 'All Categories' : selectedFoodCategory;
                const scopeLabel = `${activeOutletData.outlet} • ${catLabel}`;
                const salesFiles = datasets.filter((d) => d.category === 'sales').map((d) => d.filename);
                const purchFiles = datasets.filter((d) => d.category === 'purchase').map((d) => d.filename);

                const salesItems = activeOutletData.items
                  .filter((it) => it.sales_qty > 0 || (it.sales_amount || 0) > 0)
                  .map((it) => ({ name: it.name, qty: it.sales_qty, amt: it.sales_amount || 0 }))
                  .sort((a, b) => b.amt - a.amt || b.qty - a.qty);
                const purchItems = activeOutletData.items
                  .filter((it) => it.purchase_units > 0 || (it.purchase_amount || 0) > 0)
                  .map((it) => ({ name: it.name, qty: it.purchase_units, amt: it.purchase_amount || 0 }))
                  .sort((a, b) => b.amt - a.amt || b.qty - a.qty);

                const infoMap = {
                  sales_qty: {
                    title: 'Total Sales Qty',
                    value: sQty > 0 ? formatNum(sQty) : '0',
                    accent: 'text-emerald-700',
                    purpose: `Total ${catLabel} food items sold for this outlet.`,
                    source: `Sum of Qty / Quantity rows for ${catLabel} in this outlet from the uploaded Sales Excel/CSV report(s).`,
                    formula: `${catLabel} Sales Qty = ${formatNum(sQty)}`,
                    files: salesFiles,
                    showSales: true,
                    showPurch: false,
                  },
                  sales_amt: {
                    title: 'Sales Amount (₹)',
                    value: formatAmt(amts.salesAmt),
                    accent: 'text-emerald-900',
                    purpose: `Total gross ${catLabel} food sales revenue earned by this outlet.`,
                    source: `Sum of Amount / Total (₹) rows for ${catLabel} in this outlet from the uploaded Sales Excel/CSV report(s).`,
                    formula: `${catLabel} Sales Amount = ${formatAmt(amts.salesAmt)}`,
                    files: salesFiles,
                    showSales: true,
                    showPurch: false,
                  },
                  purch_qty: {
                    title: 'Total Purchase Qty',
                    value: pQty > 0 ? formatNum(pQty) : '0',
                    accent: 'text-orange-700',
                    purpose: `Total ${catLabel} raw material units/pieces/packs purchased by this outlet from the Factory.`,
                    source: `Sum of Purchase Qty × Pack Multiplier for ${catLabel} in this outlet from the uploaded Purchase Excel report(s).`,
                    formula: `${catLabel} Purchase Qty = ${formatNum(pQty)}`,
                    files: purchFiles,
                    showSales: false,
                    showPurch: true,
                  },
                  purch_amt: {
                    title: 'Purchase Amount (₹)',
                    value: formatAmt(amts.purchAmt),
                    accent: 'text-amber-900',
                    purpose: `Total ${catLabel} raw material purchase cost billed to this outlet.`,
                    source: `Sum of Qty × Price (Total ₹) for ${catLabel} in this outlet from the uploaded Purchase Excel report(s).`,
                    formula: `${catLabel} Purchase Amount = ${formatAmt(amts.purchAmt)}`,
                    files: purchFiles,
                    showSales: false,
                    showPurch: true,
                  },
                  qty_diff: {
                    title: 'Diff (Purch − Sales)',
                    value: diff > 0 ? `+${formatNum(diff)}` : formatNum(diff),
                    accent: diff >= 0 ? 'text-emerald-700' : 'text-red-600',
                    purpose: `Difference between ${catLabel} Purchase Qty and Sales Qty for this outlet (+ means excess purchased; − means more sold than purchased).`,
                    source: 'Calculated directly from Total Purchase Qty minus Total Sales Qty for this outlet.',
                    formula: `${formatNum(pQty)} − ${formatNum(sQty)} = ${diff > 0 ? '+' : ''}${formatNum(diff)}`,
                    files: [...purchFiles, ...salesFiles],
                    showSales: true,
                    showPurch: true,
                  },
                  rm_pct: {
                    title: 'RM %',
                    value: rmPct,
                    accent: 'text-blue-800',
                    purpose: `Raw Material Cost Percentage for ${catLabel} in this outlet — shows how much of every ₹100 in Sales goes toward Raw Material Purchases.`,
                    source: 'Calculated from Purchase Amount (₹) divided by Sales Amount (₹) multiplied by 100.',
                    formula: `(${formatAmt(amts.purchAmt)} ÷ ${formatAmt(amts.salesAmt)}) × 100 = ${rmPct}`,
                    files: [...purchFiles, ...salesFiles],
                    showSales: true,
                    showPurch: true,
                  },
                }[selectedKpiInfo];

                return (
                  <div className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-white border-l border-slate-200 shadow-2xl p-5 flex flex-col justify-between overflow-y-auto">
                    <div className="space-y-4">
                      <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 truncate max-w-[300px]">{scopeLabel}</p>
                          <h3 className="text-lg font-extrabold text-slate-900 mt-0.5">{infoMap.title}</h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedKpiInfo(null)}
                          className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
                          title="Close"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                        <p className="text-[11px] font-bold uppercase text-slate-400">Current Value</p>
                        <p className={`text-2xl font-extrabold mt-1 ${infoMap.accent}`}>{infoMap.value}</p>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 border border-slate-200 rounded-xl p-3">
                        <div>
                          <span className="text-slate-500 block">Sales Qty / Amt</span>
                          <span className="font-bold text-emerald-700">{formatNum(sQty)}</span>
                          <span className="text-slate-400"> • </span>
                          <span className="font-bold text-emerald-900">{formatAmt(amts.salesAmt)}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Purch Qty / Amt</span>
                          <span className="font-bold text-orange-700">{formatNum(pQty)}</span>
                          <span className="text-slate-400"> • </span>
                          <span className="font-bold text-amber-900">{formatAmt(amts.purchAmt)}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Qty Diff (P − S)</span>
                          <span className={`font-bold ${diff >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                            {diff > 0 ? `+${formatNum(diff)}` : formatNum(diff)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">RM %</span>
                          <span className="font-bold text-blue-700">{rmPct}</span>
                        </div>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                        <p className="text-[11px] font-bold uppercase text-slate-500 mb-1">Calculation</p>
                        <p className="text-xs font-mono text-slate-800 break-words">{infoMap.formula}</p>
                      </div>

                      {infoMap.showSales && salesItems.length > 0 && (
                        <div>
                          <p className="text-xs font-bold uppercase text-emerald-700 mb-1.5">
                            Individual Sales Items ({salesItems.length})
                          </p>
                          <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                            {salesItems.map((it) => (
                              <div key={it.name} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                                <span className="font-medium text-slate-800 truncate">{it.name}</span>
                                <span className="shrink-0 font-mono text-right">
                                  <span className="font-bold text-emerald-700">{formatNum(it.qty)}</span>
                                  <span className="text-slate-400"> • </span>
                                  <span className="font-semibold text-slate-900">
                                    ₹{it.amt.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                  </span>
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {infoMap.showPurch && purchItems.length > 0 && (
                        <div>
                          <p className="text-xs font-bold uppercase text-amber-700 mb-1.5">
                            Individual Purchase Raw Materials ({purchItems.length})
                          </p>
                          <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                            {purchItems.map((it) => (
                              <div key={it.name} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                                <span className="font-medium text-slate-800 truncate">{it.name}</span>
                                <span className="shrink-0 font-mono text-right">
                                  <span className="font-bold text-amber-700">{formatNum(it.qty)}</span>
                                  <span className="text-slate-400"> • </span>
                                  <span className="font-semibold text-slate-900">
                                    ₹{it.amt.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                  </span>
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {infoMap.files.length > 0 && (
                        <div>
                          <p className="text-xs font-bold uppercase text-slate-500 mb-1.5">Source File(s)</p>
                          <ul className="space-y-1">
                            {infoMap.files.map((f, idx) => (
                              <li key={idx} className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center gap-2">
                                <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                <span className="truncate">{f}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedKpiInfo(null)}
                      className="mt-6 w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                );
              })()}

              {/* Size Breakdown Chips */}
              {Object.keys(activeOutletData.summary.size_breakdown).length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl px-5 py-3.5 shadow-sm flex flex-wrap items-center gap-3">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Size / Variant Sales:
                  </span>
                  {Object.entries(activeOutletData.summary.size_breakdown).map(([label, val]) => (
                    <span
                      key={label}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-slate-800 text-xs font-semibold"
                    >
                      <span>{label}:</span>
                      <span className="text-blue-700 font-bold">{formatNum(val)}</span>
                    </span>
                  ))}
                </div>
              )}

              {/* Search & Filter Controls + Items Table (All Outlets Qty page only) */}
              {mode === 'outlets_qty' ? (
              <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-md">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={itemSearch}
                      onChange={(e) => setItemSearch(e.target.value)}
                      placeholder="Search recipe or item (typo-friendly: tiky, tikky, veg tikki, tandoori)..."
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setItemTypeFilter('all')}
                        className={`px-2.5 py-1 rounded-md transition-colors ${
                          itemTypeFilter === 'all'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setItemTypeFilter('sales')}
                        className={`px-2.5 py-1 rounded-md transition-colors ${
                          itemTypeFilter === 'sales'
                            ? 'bg-emerald-600 text-white shadow-sm'
                            : 'text-slate-600 hover:text-emerald-700'
                        }`}
                      >
                        Sales Only
                      </button>
                      <button
                        type="button"
                        onClick={() => setItemTypeFilter('purchase')}
                        className={`px-2.5 py-1 rounded-md transition-colors ${
                          itemTypeFilter === 'purchase'
                            ? 'bg-amber-600 text-white shadow-sm'
                            : 'text-slate-600 hover:text-amber-700'
                          }`}
                      >
                        Purchase Only
                      </button>
                    </div>
                    <label className="inline-flex items-center gap-2 text-sm text-slate-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={hideZeroSales}
                        onChange={(e) => setHideZeroSales(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>Hide 0-qty items</span>
                    </label>
                    <span className="text-xs font-semibold text-slate-500">
                      Showing {filteredItems.length} of {activeOutletData.items.length} items
                    </span>
                  </div>
                </div>

                {itemTypeFilter === 'all' ? (() => {
                  const salesItems = filteredItems.filter((it) => it.sales_qty > 0 || it.name.trim().toLowerCase() === 'oil');
                  const purchItems = filteredItems.filter((it) => it.purchase_packs > 0 || it.purchase_units > 0);
                  const totalS = salesItems.reduce((s, r) => s + r.sales_qty, 0);
                  const totalP = purchItems.reduce((s, r) => s + r.purchase_units, 0);
                  const totalSAmt = salesItems.reduce((s, r) => s + getItemAmt(r, 'sales'), 0);
                  const totalPAmt = purchItems.reduce((s, r) => s + getItemAmt(r, 'purchase'), 0);
                  const diffQty = totalP - totalS;
                  return (
                    <div className="p-4 bg-slate-50/60 space-y-3">
                      <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
                        <div className="flex flex-wrap items-center gap-5 text-xs font-bold">
                          <span className="text-slate-600">
                            Filtered Sales Qty: <span className="text-emerald-700 font-extrabold text-sm">{formatNum(totalS)}</span>
                            {totalSAmt > 0 && <span className="ml-1.5 text-emerald-800">({formatAmt(totalSAmt)})</span>}
                          </span>
                          <span className="text-slate-600">
                            Filtered Purchase Units: <span className="text-amber-700 font-extrabold text-sm">{formatNum(totalP)}</span>
                            {totalPAmt > 0 && <span className="ml-1.5 text-amber-800">({formatAmt(totalPAmt)})</span>}
                          </span>
                          <span className="text-slate-600">
                            Difference (Purch − Sales):{' '}
                            <span className={`font-extrabold text-sm ${diffQty >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                              {diffQty > 0 ? `+${formatNum(diffQty)}` : formatNum(diffQty)}
                            </span>
                          </span>
                        </div>
                      </div>
                      {(() => {
                        if (salesItems.length === 0 || (!itemSearch.trim() && selectedItem === '__ALL_ITEMS__')) return null;
                        const primary = salesItems[0];
                        const rec = findMatchingRecipe(primary.name, DEFAULT_RECIPE_BOM);
                        if (!rec) return null;
                        const qty = salesItems.length === 1 ? primary.sales_qty : totalS;
                        return (
                          <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="px-2 py-0.5 rounded bg-indigo-600 text-white font-bold uppercase text-[10px]">
                                Recipe: {rec.name}
                              </span>
                              <span className="text-slate-700 font-medium">
                                {rec.ingredients.map((ing) => ing.name).join(' • ')}
                              </span>
                              <span className="text-indigo-800 font-bold">
                                (Making ₹{(rec.making_cost * qty).toLocaleString(undefined, { maximumFractionDigits: 0 })} • Sale ₹{(rec.sale_price * qty).toLocaleString(undefined, { maximumFractionDigits: 0 })})
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setModalRecipe({
                                  recipe: rec,
                                  clickedItemName: primary.name,
                                  qtySold: qty,
                                  outletName: activeOutletData.outlet,
                                })
                              }
                              className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shrink-0"
                            >
                              View Full Recipe
                            </button>
                          </div>
                        );
                      })()}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {/* Left: Sales Items */}
                      <div className="bg-white border border-blue-200 rounded-xl overflow-hidden shadow-sm">
                        <div className="px-4 py-2.5 bg-blue-50/80 border-b border-blue-200 flex items-center justify-between">
                          <span className="text-xs font-bold uppercase tracking-wider text-blue-800">
                            Sales Items ({salesItems.length})
                          </span>
                          <span className="text-xs font-bold text-emerald-700">
                            Total Sales: {formatNum(salesItems.reduce((s, r) => s + r.sales_qty, 0))}
                          </span>
                        </div>
                        <div className="overflow-x-auto max-h-[600px]">
                          <table className="w-full text-left border-collapse text-sm">
                            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600 z-10">
                              <tr>
                                <th className="py-2.5 px-3">Food Item Name</th>
                                <th className="py-2.5 px-3 text-right">Sales Qty</th>
                                <th className="py-2.5 px-3 text-right">Weight / Vol</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {salesItems.map((item, idx) => (
                                <tr key={`os-${item.name}-${idx}`} className="hover:bg-blue-50/40">
                                  <td className="py-2.5 px-3 font-semibold text-slate-900">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const rec = findMatchingRecipe(item.name, DEFAULT_RECIPE_BOM);
                                        setModalRecipe({
                                          recipe: rec,
                                          clickedItemName: item.name,
                                          qtySold: item.sales_qty,
                                          outletName: activeOutletData.outlet,
                                        });
                                      }}
                                      className="text-left hover:text-blue-700 hover:underline font-semibold"
                                      title="Click to view recipe & cost breakdown"
                                    >
                                      {item.name}
                                    </button>
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-bold text-emerald-700">{item.sales_qty > 0 ? formatNum(item.sales_qty) : ''}</td>
                                  <td className="py-2.5 px-3 text-right font-semibold text-blue-700 whitespace-nowrap">
                                    {formatMeasureQty(item.sales_qty, item.size, undefined, item.name, 'sales')}
                                  </td>
                                </tr>
                              ))}
                              {salesItems.length === 0 && (
                                <tr>
                                  <td colSpan={3} className="py-8 text-center text-slate-400 font-bold tracking-widest">----</td>
                                </tr>
                              )}
                            </tbody>
                            {salesItems.length > 0 && (
                              <tfoot className="bg-slate-900 text-white text-xs font-bold sticky bottom-0">
                                <tr>
                                  <td className="py-2.5 px-3">Grand Total ({salesItems.length} items)</td>
                                  <td className="py-2.5 px-3 text-right font-mono text-emerald-300">{formatNum(totalS)}</td>
                                  <td className="py-2.5 px-3"></td>
                                </tr>
                              </tfoot>
                            )}
                          </table>
                        </div>
                      </div>

                      {/* Right: Purchase Items */}
                      <div className="bg-white border border-amber-200 rounded-xl overflow-hidden shadow-sm">
                        <div className="px-4 py-2.5 bg-amber-50/80 border-b border-amber-200 flex items-center justify-between">
                          <span className="text-xs font-bold uppercase tracking-wider text-amber-800">
                            Purchase Items ({purchItems.length})
                          </span>
                          <span className="text-xs font-bold text-amber-700">
                            Total Units: {formatNum(purchItems.reduce((s, r) => s + r.purchase_units, 0))}
                          </span>
                        </div>
                        <div className="overflow-x-auto max-h-[600px]">
                          <table className="w-full text-left border-collapse text-sm">
                            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600 z-10">
                              <tr>
                                <th className="py-2.5 px-3">Food Item Name</th>
                                <th className="py-2.5 px-3 text-right">Purchase Qty</th>
                                <th className="py-2.5 px-3 text-right">Weight / Vol</th>
                                <th className="py-2.5 px-3 text-right">Diff (P − S)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {purchItems.map((item, idx) => {
                                const salesSource =
                                  itemSearch.trim() || selectedItem !== '__ALL_ITEMS__'
                                    ? salesItems
                                    : activeOutletData.items;
                                const diffInfo = computePurchaseDiff(item, salesSource);
                                return (
                                  <tr key={`op-${item.name}-${idx}`} className="hover:bg-amber-50/40">
                                    <td className="py-2.5 px-3 font-semibold text-slate-900">
                                      <span>{item.name}</span>
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-bold text-amber-700">{formatNum(item.purchase_packs > 0 ? item.purchase_packs : item.purchase_units)}</td>
                                    <td className="py-2.5 px-3 text-right font-semibold text-amber-800 whitespace-nowrap">
                                      {formatMeasureQty(item.purchase_units, item.size, item.purchase_packs, item.name, 'purchase')}
                                    </td>
                                    <td className={`py-2.5 px-3 text-right font-bold whitespace-nowrap ${diffInfo.diffVal >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                      {diffInfo.display}
                                    </td>
                                  </tr>
                                );
                              })}
                              {purchItems.length === 0 && (
                                <tr>
                                  <td colSpan={4} className="py-8 text-center text-slate-400 font-bold tracking-widest">----</td>
                                </tr>
                              )}
                            </tbody>
                            {purchItems.length > 0 && (
                              <tfoot className="bg-slate-900 text-white text-xs font-bold sticky bottom-0">
                                <tr>
                                  <td className="py-2.5 px-3">Grand Total ({purchItems.length} items)</td>
                                  <td className="py-2.5 px-3 text-right font-mono text-amber-300">{formatNum(totalP)}</td>
                                  <td className="py-2.5 px-3"></td>
                                  <td className="py-2.5 px-3"></td>
                                </tr>
                              </tfoot>
                            )}
                          </table>
                        </div>
                      </div>
                    </div>
                    </div>
                  );
                })() : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-700">
                        <th rowSpan={2} className="py-3 px-4 align-bottom bg-slate-50 border-r border-slate-200">
                          Food Item Name
                        </th>
                        <th colSpan={2} className="py-2 px-4 text-center bg-blue-50/70 text-blue-800 border-b border-r border-slate-200">
                          Sales
                        </th>
                        <th colSpan={2} className="py-2 px-4 text-center bg-amber-50/70 text-amber-800 border-b border-r border-slate-200">
                          Purchase
                        </th>
                        <th rowSpan={2} className="py-3 px-4 text-right align-bottom bg-slate-50">
                          RM %
                        </th>
                      </tr>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        <th className="py-2.5 px-4 text-right">Sales Qty</th>
                        <th className="py-2.5 px-4 text-right border-r border-slate-200">Sales Amt (₹)</th>
                        <th className="py-2.5 px-4 text-right">Purchase Qty</th>
                        <th className="py-2.5 px-4 text-right border-r border-slate-200">Purch Amt (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredItems.map((item, idx) => (
                        <tr key={`${item.name}-${idx}`} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-4 font-semibold text-slate-900">{item.name}</td>
                          <td className="py-3 px-4 text-right font-bold text-emerald-700">
                            {formatNum(item.sales_qty)}
                          </td>
                          <td className="py-3 px-4 text-right font-semibold text-emerald-800 border-r border-slate-100">
                            {formatAmt(getItemAmt(item, 'sales'))}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-amber-700">
                            {formatNum(item.purchase_packs > 0 ? item.purchase_packs : item.purchase_units)}
                          </td>
                          <td className="py-3 px-4 text-right font-semibold text-amber-800 border-r border-slate-100">
                            {formatAmt(getItemAmt(item, 'purchase'))}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-blue-800">
                            {(() => {
                              const sa = getItemAmt(item, 'sales');
                              const pa = getItemAmt(item, 'purchase');
                              return sa > 0 ? `${((pa * 100) / sa).toFixed(2)}%` : 'N/A';
                            })()}
                          </td>
                        </tr>
                      ))}
                      {filteredItems.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-500">
                            No items match your current filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    {filteredItems.length > 0 && (() => {
                      const totSales = filteredItems.reduce((s, r) => s + r.sales_qty, 0);
                      const totSalesAmt = filteredItems.reduce((s, r) => s + getItemAmt(r, 'sales'), 0);
                      const totUnits = filteredItems.reduce((s, r) => s + r.purchase_units, 0);
                      const totPurchAmt = filteredItems.reduce((s, r) => s + getItemAmt(r, 'purchase'), 0);
                      const totRm = totSalesAmt > 0 ? `${((totPurchAmt * 100) / totSalesAmt).toFixed(2)}%` : 'N/A';
                      return (
                        <tfoot className="bg-slate-100 border-t-2 border-slate-300 text-xs font-bold text-slate-900">
                          <tr>
                            <td className="py-3 px-4 border-r border-slate-200">
                              Grand Total ({filteredItems.length} items)
                            </td>
                            <td className="py-3 px-4 text-right text-emerald-800">
                              {formatNum(totSales)}
                            </td>
                            <td className="py-3 px-4 text-right text-emerald-900 border-r border-slate-200">
                              {formatAmt(totSalesAmt)}
                            </td>
                            <td className="py-3 px-4 text-right text-amber-800">
                              {formatNum(totUnits)}
                            </td>
                            <td className="py-3 px-4 text-right text-amber-900 border-r border-slate-200">
                              {formatAmt(totPurchAmt)}
                            </td>
                            <td className="py-3 px-4 text-right text-blue-800">
                              {totRm}
                            </td>
                          </tr>
                        </tfoot>
                      );
                    })()}
                  </table>
                </div>
                )}
              </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm text-slate-600">
                    Viewing summary for <span className="font-bold text-slate-900">{activeOutletData.outlet}</span>. Open <span className="font-semibold text-slate-900">All Outlets Qty</span> in the left sidebar to inspect detailed Sales &amp; Purchase item tables.
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedOutlet('__ALL__');
                      setOutletQuickSearch('');
                    }}
                    className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                  >
                    Back to All Outlets
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {modalRecipe && (
        <RecipeModal
          recipe={modalRecipe.recipe}
          clickedItemName={modalRecipe.clickedItemName}
          outlets={modalRecipe.outletName ? [modalRecipe.outletName] : []}
          qtySold={modalRecipe.qtySold}
          totalMaking={modalRecipe.recipe ? modalRecipe.recipe.making_cost * modalRecipe.qtySold : undefined}
          totalSale={modalRecipe.recipe ? modalRecipe.recipe.sale_price * modalRecipe.qtySold : undefined}
          totalProfit={
            modalRecipe.recipe
              ? (modalRecipe.recipe.sale_price - modalRecipe.recipe.making_cost) * modalRecipe.qtySold
              : undefined
          }
          marginPct={modalRecipe.recipe?.margin_pct}
          onClose={() => setModalRecipe(null)}
        />
      )}
    </div>
  );
};
