import React, { useMemo, useState } from 'react';
import {
  useUploadedData,
  UploadResult,
  OutletData,
  ItemRow,
} from '../context/UploadedDataContext';
import { normalizeOutletStr, resolveCanonicalOutlet, isTotalRowLabel } from '../utils/outletFuzzy';
import { isCoreFoodItem, CORE_FOOD_CATEGORIES, FoodCategory, getFoodCategory } from '../utils/coreFoodFilter';
import { fuzzyMatch } from '../utils/fuzzySearch';
import { FriesReconciliationSection } from '../components/FriesReconciliationSection';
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
  return outletItems
    .filter((it) => it.sales_qty > 0 && getFoodCategory(it.name) === cat)
    .reduce((s, it) => s + it.sales_qty, 0);
};

export const CategoryUploadPage: React.FC = () => {
  const { datasets, setDatasets } = useUploadedData();
  // -1 = Merged view, 0+ = individual file tab
  const [activeCategoryIdx, setActiveCategoryIdx] = useState<number>(-1);
  const [activeRawSheetIdx, setActiveRawSheetIdx] = useState<number>(0);
  const [selectedOutlet, setSelectedOutlet] = useState<string>(() =>
    datasets.length > 0 ? '__ALL__' : ''
  );
  const [selectedItem, setSelectedItem] = useState<string>('__SUMMARY__');
  // Date / period controls
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [periodLabel, setPeriodLabel] = useState<string>('');
  const [showDateInput, setShowDateInput] = useState<boolean>(false);
  const [itemSearch, setItemSearch] = useState<string>('');
  const [hideZeroSales, setHideZeroSales] = useState<boolean>(false);
  const [itemTypeFilter, setItemTypeFilter] = useState<'all' | 'sales' | 'purchase'>('all');
  const [coreItemsOnly, setCoreItemsOnly] = useState<boolean>(true);
  const [selectedFoodCategory, setSelectedFoodCategory] = useState<'__ALL__' | FoodCategory>('__ALL__');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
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

  // ── Merged data across ALL datasets ──────────────────────────────────────
  const mergedData = useMemo(() => {
    if (datasets.length === 0) return null;
    // Collect all outlets across all datasets, merge items by canonical outlet key + item name
    const outletMap = new Map<string, OutletData>();
    for (const ds of datasets) {
      const dsOutlets: OutletData[] =
        ds.outlets && ds.outlets.length > 0
          ? ds.outlets
          : (ds.raw_sheets || []).flatMap((sheet) => {
              const headers = sheet.headers || [];
              const rows = sheet.rows || [];
              if (headers.length === 0 || rows.length === 0) return [];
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
                  if (cIdx === outletColIdx || !h || isJunkItemName(String(h))) return;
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

      for (const o of dsOutlets) {
        const canonical = resolveCanonicalOutlet(o.outlet);
        const key = normalizeOutletStr(canonical);
        if (!key) continue;
        if (outletMap.has(key)) {
          const existing = outletMap.get(key)!;
          // Merge items by item name inside the same outlet
          const itemMap = new Map<string, ItemRow>();
          for (const it of existing.items) {
            itemMap.set(it.name.toLowerCase().trim(), { ...it });
          }
          for (const it of o.items) {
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
            items: o.items.map((it) => ({ ...it })),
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
      filename: `${datasets.length} files merged`,
      category: `All Files Merged (${datasets.length})`,
      outlets,
      raw_sheets: datasets.flatMap(d => d.raw_sheets || []),
    } as unknown as UploadResult;
  }, [datasets]);

  // Active data: merged or single file, filtered to Core 7 Food Items and selected Food Category
  const rawActiveData = activeCategoryIdx === -1 ? mergedData : data;
  const activeData = useMemo(() => {
    if (!rawActiveData) return rawActiveData;
    if (!coreItemsOnly && selectedFoodCategory === '__ALL__') return rawActiveData;
    const filteredOutlets = rawActiveData.outlets.map((o) => {
      const items = o.items.filter((it) => {
        if (coreItemsOnly && !isCoreFoodItem(it.name)) return false;
        if (selectedFoodCategory !== '__ALL__' && getFoodCategory(it.name) !== selectedFoodCategory) {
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
        setSelectedItem(selectedOutlet === '__ALL__' ? '__SUMMARY__' : '__ALL_ITEMS__');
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
        const formData = new FormData();
        formData.append('file', file);
        formData.append('period_label', labelOverride || periodLabel || file.name);
        formData.append('start_date', sdOverride || startDate || '');
        formData.append('end_date', edOverride || endDate || '');
        if (roleOverride) {
          formData.append('report_type', roleOverride);
        }

        const res = await fetch('/api/excel-upload', {
          method: 'POST',
          body: formData,
        });

        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody.detail || `Upload failed for ${file.name} (${res.status})`);
        }

        const json: UploadResult = await res.json();
        uploaded.push(json);
      }

      setDatasets((prev) => {
        const existing = new Map(prev.map((d) => [d.filename, d]));
        for (const u of uploaded) existing.set(u.filename, u);
        return [...existing.values()];
      });
      // Always switch to Merged view after upload so ALL files are visible together
      setActiveCategoryIdx(-1);
      setActiveRawSheetIdx(0);
      setSelectedOutlet('__ALL__');
      setSelectedItem('__SUMMARY__');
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
    setSelectedItem('__SUMMARY__');
  };

  const uniqueItemNames = useMemo(() => {
    if (!activeData) return [];
    const seen = new Set<string>();
    const names: string[] = [];
    for (const o of activeData.outlets) {
      for (const it of o.items) {
        if (!isJunkItemName(it.name) && !seen.has(it.name)) {
          seen.add(it.name);
          names.push(it.name);
        }
      }
    }
    return names;
  }, [activeData]);

  const activeOutletData = useMemo(() => {
    if (!activeData || !selectedOutlet || selectedOutlet === '__ALL__') return null;
    return activeData.outlets.find((o) => o.outlet === selectedOutlet) || null;
  }, [activeData, selectedOutlet]);

  const filteredOutlets = useMemo(() => {
    if (!activeData) return [];
    const q = itemSearch.trim();
    return activeData.outlets.filter((o) => {
      if (!q) return true;
      return (
        fuzzyMatch(q, o.outlet) ||
        o.items.some((it) => fuzzyMatch(q, it.name, it.size, it.menu_ref))
      );
    });
  }, [activeData, itemSearch]);

  const filteredAllOutletItems = useMemo(() => {
    if (!activeData || selectedOutlet !== '__ALL__' || selectedItem === '__SUMMARY__') return [];
    const q = itemSearch.trim();
    const selectedCat =
      selectedItem !== '__ALL_ITEMS__' ? getFoodCategory(selectedItem) : 'Other';
    const searchCat = q ? getFoodCategory(q) : 'Other';
    const rows: Array<{ outlet: string; item: ItemRow }> = [];
    for (const o of activeData.outlets) {
      for (const it of o.items) {
        const isPurchItem = it.purchase_packs > 0 || it.purchase_units > 0;
        const itemCat = getFoodCategory(it.name);
        if (selectedItem !== '__ALL_ITEMS__' && it.name !== selectedItem) {
          // Keep purchase items from the same food category so Sales & Purchase show side-by-side
          if (!(isPurchItem && selectedCat !== 'Other' && itemCat === selectedCat)) {
            continue;
          }
        }
        if (itemTypeFilter === 'sales' && it.sales_qty === 0) continue;
        if (itemTypeFilter === 'purchase' && !isPurchItem) continue;
        if (hideZeroSales && it.sales_qty === 0 && !isPurchItem) continue;
        if (q && !fuzzyMatch(q, o.outlet, it.name, it.size, it.menu_ref)) {
          // If searching for a specific sales variant like "Chocolate 29", also show Purchase items of the same Food Category
          if (!(isPurchItem && searchCat !== 'Other' && itemCat === searchCat)) {
            continue;
          }
          // Skip Jain-specific raw materials unless user searched for "jain"
          if (it.name.toLowerCase().includes('jain') && !q.toLowerCase().includes('jain')) {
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
  }, [activeData, selectedOutlet, selectedItem, itemSearch, hideZeroSales, itemTypeFilter]);

  const filteredItems = useMemo(() => {
    if (!activeOutletData) return [];
    const q = itemSearch.trim();
    const selectedCat =
      selectedItem !== '__ALL_ITEMS__' && selectedItem !== '__SUMMARY__'
        ? getFoodCategory(selectedItem)
        : 'Other';
    const searchCat = q ? getFoodCategory(q) : 'Other';
    const list = activeOutletData.items.filter((item) => {
      const isPurchItem = item.purchase_packs > 0 || item.purchase_units > 0;
      const itemCat = getFoodCategory(item.name);
      if (selectedItem !== '__ALL_ITEMS__' && selectedItem !== '__SUMMARY__' && item.name !== selectedItem) {
        if (!(isPurchItem && selectedCat !== 'Other' && itemCat === selectedCat)) {
          return false;
        }
      }
      if (itemTypeFilter === 'sales' && item.sales_qty === 0) return false;
      if (itemTypeFilter === 'purchase' && !isPurchItem) return false;
      if (hideZeroSales && item.sales_qty === 0 && !isPurchItem) return false;
      if (!q) return true;
      if (fuzzyMatch(q, item.name, item.size, item.menu_ref)) return true;
      if (isPurchItem && searchCat !== 'Other' && itemCat === searchCat) {
        if (item.name.toLowerCase().includes('jain') && !q.toLowerCase().includes('jain')) {
          return false;
        }
        return true;
      }
      return false;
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

    const res = await fetch('/api/excel-upload/export', {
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
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      selectedOutlet === '__ALL__'
        ? 'Sales_Purchase_Difference_RM_Report.xlsx'
        : `${selectedOutlet.replace(/[^a-zA-Z0-9_-]/g, '_')}_Sales_Purchase_RM.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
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

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <FileSpreadsheet className="w-7 h-7 text-blue-600" />
            <span>Universal Excel &amp; CSV Viewer</span>
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Upload any Excel or CSV file from anywhere (Outlet Reports, POS Sales, Purchase/Order Reports, or any custom sheet) to inspect sales, purchases, and RMD %.
          </p>
        </div>

        {/* Upload Button */}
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

          <button
            type="button"
            onClick={() => {
              setActiveCategoryIdx(-1);
              setActiveRawSheetIdx(0);
              setSelectedOutlet('__ALL__');
              setSelectedItem('__SUMMARY__');
              setItemSearch('');
            }}
            disabled={datasets.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-semibold text-sm shadow-sm transition-colors"
          >
            <Layers className="w-4 h-4" />
            <span>Merge All</span>
          </button>

          {datasets.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleDownloadExcel}
                disabled={!activeData}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white font-semibold text-sm shadow-sm transition-colors"
                title="Download Excel report with Sales, Purchase, Difference, and RM%"
              >
                <Download className="w-4 h-4" />
                <span>Download Excel (RM%)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                setDatasets([]);
                setActiveCategoryIdx(-1);
                setSelectedOutlet('');
                setSelectedItem('__SUMMARY__');
                setItemSearch('');
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-sm transition-colors"
            >
              <X className="w-4 h-4" />
              <span>Clear</span>
            </button>
            </>
          )}
        </div>
      </div>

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
          {/* File Tabs — Merged first, then each individual file */}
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
                  setSelectedItem(selectedOutlet === '__ALL__' ? '__SUMMARY__' : '__ALL_ITEMS__');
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

            {/* Outlet & Item Selectors */}
            {activeData.outlets.length > 0 && (
              <div className="flex flex-col md:flex-row md:items-center gap-3">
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
                      if (nextOutlet !== '__ALL__' && selectedItem === '__SUMMARY__') {
                        setSelectedItem('__ALL_ITEMS__');
                      } else if (nextOutlet === '__ALL__' && selectedItem === '__ALL_ITEMS__') {
                        setSelectedItem('__SUMMARY__');
                      }
                      setItemSearch('');
                    }}
                    className="w-full sm:w-72 px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="__ALL__">All Outlets ({activeData.outlets.length})</option>
                    {activeData.outlets.map((o) => (
                      <option key={o.outlet} value={o.outlet}>
                        {o.outlet}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 whitespace-nowrap">
                    <Layers className="w-4 h-4 text-indigo-600" />
                    Item:
                  </label>
                  <select
                    value={selectedItem}
                    onChange={(e) => setSelectedItem(e.target.value)}
                    className="w-full sm:w-64 px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {selectedOutlet === '__ALL__' ? (
                      <option value="__SUMMARY__">Outlet Summary (1 row per Outlet)</option>
                    ) : (
                      <option value="__ALL_ITEMS__">All Items ({uniqueItemNames.length})</option>
                    )}
                    {uniqueItemNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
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
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                <p className="text-[11px] font-bold uppercase text-slate-400">Total Sales Qty</p>
                <p className="text-xl font-extrabold text-emerald-700 mt-1">{formatNum(mergedTotals.salesQty)}</p>
              </div>
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 shadow-sm">
                <p className="text-[11px] font-bold uppercase text-emerald-700">Sales Amount (₹)</p>
                <p className="text-xl font-extrabold text-emerald-900 mt-1">
                  ₹{mergedTotals.salesAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                <p className="text-[11px] font-bold uppercase text-slate-400">Total Purchase Qty</p>
                <p className="text-xl font-extrabold text-amber-700 mt-1">{formatNum(mergedTotals.purchQty)}</p>
              </div>
              <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 shadow-sm">
                <p className="text-[11px] font-bold uppercase text-amber-700">Purchase Amount (₹)</p>
                <p className="text-xl font-extrabold text-amber-900 mt-1">
                  ₹{mergedTotals.purchAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                <p className="text-[11px] font-bold uppercase text-slate-400">Total Variance (S−P)</p>
                <p className={`text-xl font-extrabold mt-1 ${mergedTotals.diffQty >= 0 ? 'text-blue-700' : 'text-rose-700'}`}>
                  {mergedTotals.diffQty > 0 ? '+' : ''}{formatNum(mergedTotals.diffQty)}
                </p>
              </div>
              <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 shadow-sm">
                <p className="text-[11px] font-bold uppercase text-indigo-700">Overall RMD %</p>
                <p className="text-xl font-extrabold text-indigo-900 mt-1">{mergedTotals.rmdPct.toFixed(2)}%</p>
              </div>
            </div>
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
                      if (val.trim().length >= 2 && selectedOutlet === '__ALL__' && selectedItem === '__SUMMARY__') {
                        const matchesOutlet = activeData.outlets.some((o) => fuzzyMatch(val, o.outlet));
                        const matchesItem = activeData.outlets.some((o) =>
                          o.items.some((it) => fuzzyMatch(val, it.name, it.size, it.menu_ref))
                        );
                        if (!matchesOutlet && matchesItem) {
                          setSelectedItem('__ALL_ITEMS__');
                        }
                      }
                    }}
                    placeholder="Search recipe, item or outlet (typo-friendly: tiky, tikky, veg tikki, Adajan)..."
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
                  {selectedItem !== '__SUMMARY__' && (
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
                    {selectedItem === '__SUMMARY__'
                      ? `Showing ${filteredOutlets.length} of ${activeData.outlets.length} outlets`
                      : `Showing ${filteredAllOutletItems.length} rows`}
                  </span>
                </div>
              </div>

              {selectedItem !== '__SUMMARY__' && itemTypeFilter === 'all' ? (() => {
                const salesRows = filteredAllOutletItems.filter(({ item }) => item.sales_qty > 0);
                const purchRows = filteredAllOutletItems.filter(({ item }) => item.purchase_packs > 0 || item.purchase_units > 0);
                const totalS = salesRows.reduce((s, r) => s + r.item.sales_qty, 0);
                const totalP = purchRows.reduce((s, r) => s + r.item.purchase_units, 0);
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
                              <th className="py-2.5 px-3">Item Name</th>
                              <th className="py-2.5 px-3">Size</th>
                              <th className="py-2.5 px-3 text-right">Indiv</th>
                              <th className="py-2.5 px-3 text-right">Combo</th>
                              <th className="py-2.5 px-3 text-right">Total Sales</th>
                              <th className="py-2.5 px-3 text-right">Sales Amt (₹)</th>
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
                                <td className="py-2.5 px-3 text-xs text-slate-500">{item.size || '-'}</td>
                                <td className="py-2.5 px-3 text-right text-slate-700">{formatNum(item.individual_sales)}</td>
                                <td className="py-2.5 px-3 text-right text-indigo-700">{formatNum(item.combo_sales)}</td>
                                <td className="py-2.5 px-3 text-right font-bold text-emerald-700">{formatNum(item.sales_qty)}</td>
                                <td className="py-2.5 px-3 text-right font-semibold text-emerald-800">{formatAmt(getItemAmt(item, 'sales'))}</td>
                              </tr>
                            ))}
                            {salesRows.length === 0 && (
                              <tr>
                                <td colSpan={7} className="py-8 text-center text-slate-400">No sales items match filter.</td>
                              </tr>
                            )}
                          </tbody>
                          {salesRows.length > 0 && (
                            <tfoot className="bg-slate-900 text-white text-xs font-bold sticky bottom-0">
                              <tr>
                                <td colSpan={3} className="py-2.5 px-3">Grand Total ({salesRows.length} rows)</td>
                                <td className="py-2.5 px-3 text-right font-mono">{formatNum(salesRows.reduce((s, r) => s + r.item.individual_sales, 0))}</td>
                                <td className="py-2.5 px-3 text-right font-mono text-indigo-300">{formatNum(salesRows.reduce((s, r) => s + r.item.combo_sales, 0))}</td>
                                <td className="py-2.5 px-3 text-right font-mono text-emerald-300">{formatNum(salesRows.reduce((s, r) => s + r.item.sales_qty, 0))}</td>
                                <td className="py-2.5 px-3 text-right font-mono text-emerald-200">{formatAmt(totalSAmt)}</td>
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
                          Total Units: {formatNum(purchRows.reduce((s, r) => s + r.item.purchase_units, 0))}
                        </span>
                      </div>
                      <div className="overflow-x-auto max-h-[600px]">
                        <table className="w-full text-left border-collapse text-sm">
                          <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600 z-10">
                            <tr>
                              <th className="py-2.5 px-3">Outlet</th>
                              <th className="py-2.5 px-3">Item Name</th>
                              <th className="py-2.5 px-3 text-right">Packs</th>
                              <th className="py-2.5 px-3 text-right">Units (Total Qty)</th>
                              <th className="py-2.5 px-3 text-right">Purch Amt (₹)</th>
                              <th className="py-2.5 px-3 text-right">Sales Qty</th>
                              <th className="py-2.5 px-3 text-right">Diff (P − S)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {purchRows.map(({ outlet, item }, idx) => {
                              const outletSalesForMatch =
                                itemSearch.trim() || selectedItem !== '__ALL_ITEMS__'
                                  ? salesRows.filter((r) => r.outlet === outlet).map((r) => r.item)
                                  : activeData.outlets.find((o) => o.outlet === outlet)?.items || [];
                              const matchedSales = getMatchedSalesForPurchaseItem(item, outletSalesForMatch);
                              const diff = item.purchase_units - matchedSales;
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
                                    {item.size && (
                                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px] font-semibold">
                                        {item.size}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-slate-700">{formatNum(item.purchase_packs)}</td>
                                  <td className="py-2.5 px-3 text-right font-bold text-amber-700">{formatNum(item.purchase_units)}</td>
                                  <td className="py-2.5 px-3 text-right font-semibold text-amber-800">{formatAmt(getItemAmt(item, 'purchase'))}</td>
                                  <td className="py-2.5 px-3 text-right font-semibold text-emerald-700">{formatNum(matchedSales)}</td>
                                  <td className={`py-2.5 px-3 text-right font-bold ${diff >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                    {diff > 0 ? `+${formatNum(diff)}` : formatNum(diff)}
                                  </td>
                                </tr>
                              );
                            })}
                            {purchRows.length === 0 && (
                              <tr>
                                <td colSpan={7} className="py-8 text-center text-slate-400">No purchase items match filter.</td>
                              </tr>
                            )}
                          </tbody>
                          {purchRows.length > 0 && (
                            <tfoot className="bg-slate-900 text-white text-xs font-bold sticky bottom-0">
                              <tr>
                                <td colSpan={2} className="py-2.5 px-3">Grand Total ({purchRows.length} rows)</td>
                                <td className="py-2.5 px-3 text-right font-mono">{formatNum(purchRows.reduce((s, r) => s + r.item.purchase_packs, 0))}</td>
                                <td className="py-2.5 px-3 text-right font-mono text-amber-300">{formatNum(totalP)}</td>
                                <td className="py-2.5 px-3 text-right font-mono text-amber-200">{formatAmt(totalPAmt)}</td>
                                <td className="py-2.5 px-3 text-right font-mono text-emerald-300">{formatNum(totalS)}</td>
                                <td className={`py-2.5 px-3 text-right font-mono ${diffQty >= 0 ? 'text-emerald-300' : 'text-red-300'}`}>
                                  {diffQty > 0 ? `+${formatNum(diffQty)}` : formatNum(diffQty)}
                                </td>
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
                      <th
                        rowSpan={2}
                        className="py-3 px-4 align-bottom bg-slate-50 border-r border-slate-200 sticky left-0 z-10 min-w-[230px]"
                      >
                        Outlet Name
                      </th>
                      {selectedItem !== '__SUMMARY__' && (
                        <>
                          <th rowSpan={2} className="py-3 px-4 align-bottom bg-slate-50 border-r border-slate-200">
                            Item Name
                          </th>
                          <th rowSpan={2} className="py-3 px-4 align-bottom bg-slate-50 border-r border-slate-200">
                            Size / Variant
                          </th>
                          <th rowSpan={2} className="py-3 px-4 align-bottom bg-slate-50 border-r border-slate-200">
                            Menu Ref
                          </th>
                        </>
                      )}
                      <th colSpan={4} className="py-2 px-4 text-center bg-blue-50/70 text-blue-800 border-b border-r border-slate-200">
                        Sales
                      </th>
                      <th colSpan={3} className="py-2 px-4 text-center bg-amber-50/70 text-amber-800 border-b border-r border-slate-200">
                        Purchase
                      </th>
                      <th rowSpan={2} className="py-3 px-4 text-right align-bottom bg-slate-50 border-r border-slate-200">
                        Diff (P − S)
                      </th>
                      <th rowSpan={2} className="py-3 px-4 text-right align-bottom bg-slate-50 border-r border-slate-200">
                        RMD %
                      </th>
                      {selectedItem === '__SUMMARY__' && uniqueItemNames.length > 0 && (
                        <th
                          colSpan={uniqueItemNames.length}
                          className="py-2 px-4 text-center bg-slate-100 text-slate-700 border-b border-r border-slate-200"
                        >
                          Item Name (Individual Sales Qty)
                        </th>
                      )}
                    </tr>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Individual</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Combo</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Total Sales Qty</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap border-r border-slate-200">Sales Amt (₹)</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Packs</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Units (Total Qty)</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap border-r border-slate-200">Purch Amt (₹)</th>
                      {selectedItem === '__SUMMARY__' &&
                        uniqueItemNames.map((itemName) => (
                          <th
                            key={itemName}
                            className="py-2.5 px-3 text-right whitespace-nowrap border-r border-slate-200"
                          >
                            {itemName}
                          </th>
                        ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {selectedItem === '__SUMMARY__'
                      ? filteredOutlets.map((o) => {
                          const itemQtyMap = new Map(o.items.map((it) => [it.name, it.individual_sales]));
                          return (
                            <tr
                              key={o.outlet}
                              onClick={() => {
                                setSelectedOutlet(o.outlet);
                                setSelectedItem('__ALL_ITEMS__');
                                setItemSearch('');
                              }}
                              className="hover:bg-blue-50/50 cursor-pointer transition-colors"
                            >
                              <td className="py-3 px-4 font-semibold text-blue-700 hover:underline sticky left-0 bg-white border-r border-slate-100 whitespace-nowrap">
                                {o.outlet}
                              </td>
                              <td className="py-3 px-4 text-right font-medium text-slate-700">
                                {formatNum(o.summary.individual_sales)}
                              </td>
                              <td className="py-3 px-4 text-right font-medium text-indigo-700">
                                {formatNum(o.summary.combo_sales)}
                              </td>
                              <td className="py-3 px-4 text-right font-bold text-emerald-700">
                                {formatNum(o.summary.total_sales_qty)}
                              </td>
                              <td className="py-3 px-4 text-right font-semibold text-emerald-800 border-r border-slate-100">
                                {outletAmountMap.get(o.outlet)?.salesAmt
                                  ? `₹${outletAmountMap.get(o.outlet)!.salesAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                                  : '—'}
                              </td>
                              <td className="py-3 px-4 text-right font-medium text-slate-700">
                                {formatNum(o.summary.purchase_packs)}
                              </td>
                              <td className="py-3 px-4 text-right font-bold text-amber-700">
                                {formatNum(o.summary.purchase_units)}
                              </td>
                              <td className="py-3 px-4 text-right font-semibold text-amber-800 border-r border-slate-100">
                                {outletAmountMap.get(o.outlet)?.purchAmt
                                  ? `₹${outletAmountMap.get(o.outlet)!.purchAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                                  : '—'}
                              </td>
                              {(() => {
                                const diff = o.summary.purchase_units - o.summary.total_sales_qty;
                                return (
                                  <td className={`py-3 px-4 text-right font-bold border-r border-slate-100 ${diff >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                    {diff > 0 ? `+${formatNum(diff)}` : formatNum(diff)}
                                  </td>
                                );
                              })()}
                              <td className="py-3 px-4 text-right font-bold text-slate-900 border-r border-slate-100">
                                {o.summary.rmd_pct.toFixed(2)}%
                              </td>
                              {uniqueItemNames.map((itemName) => {
                                const val = itemQtyMap.get(itemName) ?? 0;
                                return (
                                  <td
                                    key={itemName}
                                    className={`py-3 px-3 text-right border-r border-slate-100 ${
                                      val > 0 ? 'font-medium text-slate-800' : 'text-slate-400'
                                    }`}
                                  >
                                    {formatNum(val)}
                                  </td>
                                );
                              })}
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
                            <td className="py-3 px-4 text-slate-600">
                              {item.size ? (
                                <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-xs font-semibold">
                                  {item.size}
                                </span>
                              ) : (
                                '-'
                              )}
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-500">{item.menu_ref || '-'}</td>
                            <td className="py-3 px-4 text-right font-medium text-slate-700">
                              {formatNum(item.individual_sales)}
                            </td>
                            <td className="py-3 px-4 text-right font-medium text-indigo-700">
                              {formatNum(item.combo_sales)}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-emerald-700">
                              {formatNum(item.sales_qty)}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-emerald-800 border-r border-slate-100">
                              {(() => {
                                const p = parseFloat(String(item.menu_ref || '').replace(/[^0-9.]/g, '')) || 0;
                                return p > 0 && item.sales_qty > 0 ? `₹${(p * item.sales_qty).toLocaleString(undefined, { maximumFractionDigits: 2 })}` : '—';
                              })()}
                            </td>
                            <td className="py-3 px-4 text-right font-medium text-slate-700">
                              {formatNum(item.purchase_packs)}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-amber-700">
                              {formatNum(item.purchase_units)}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-amber-800 border-r border-slate-100">
                              {(() => {
                                const p = parseFloat(String(item.menu_ref || '').replace(/[^0-9.]/g, '')) || 0;
                                return p > 0 && item.purchase_units > 0 ? `₹${(p * item.purchase_units).toLocaleString(undefined, { maximumFractionDigits: 2 })}` : '—';
                              })()}
                            </td>
                            {(() => {
                              const diff = item.purchase_units - item.sales_qty;
                              return (
                                <td className={`py-3 px-4 text-right font-bold border-r border-slate-100 ${diff >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                  {diff > 0 ? `+${formatNum(diff)}` : formatNum(diff)}
                                </td>
                              );
                            })()}
                            <td className="py-3 px-4 text-right font-bold text-slate-900">
                              {item.rmd_pct.toFixed(2)}%
                            </td>
                          </tr>
                        ))}
                  </tbody>
                  {selectedItem === '__SUMMARY__' && filteredOutlets.length > 0 && (
                    <tfoot className="bg-slate-900 text-white font-bold text-xs">
                      <tr>
                        <td
                          className="py-3 px-4 sticky left-0 bg-slate-900 border-r border-slate-700"
                        >
                          Grand Total ({filteredOutlets.length} outlets)
                        </td>
                        <td className="py-3 px-4 text-right font-mono">
                          {formatNum(filteredOutlets.reduce((s, o) => s + o.summary.individual_sales, 0))}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-indigo-300">
                          {formatNum(filteredOutlets.reduce((s, o) => s + o.summary.combo_sales, 0))}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-emerald-300">
                          {formatNum(mergedTotals.salesQty)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-emerald-200 border-r border-slate-700">
                          {mergedTotals.salesAmt > 0 ? `₹${mergedTotals.salesAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono">
                          {formatNum(filteredOutlets.reduce((s, o) => s + o.summary.purchase_packs, 0))}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-amber-300">
                          {formatNum(mergedTotals.purchQty)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-amber-200 border-r border-slate-700">
                          {mergedTotals.purchAmt > 0 ? `₹${mergedTotals.purchAmt.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : '—'}
                        </td>
                        {(() => {
                          const diff = mergedTotals.purchQty - mergedTotals.salesQty;
                          return (
                            <td className={`py-3 px-4 text-right font-mono border-r border-slate-700 ${diff >= 0 ? 'text-emerald-300' : 'text-red-300'}`}>
                              {diff > 0 ? `+${formatNum(diff)}` : formatNum(diff)}
                            </td>
                          );
                        })()}
                        <td className="py-3 px-4 text-right font-mono text-indigo-300 border-r border-slate-700">
                          {mergedTotals.rmdPct.toFixed(2)}%
                        </td>
                        {uniqueItemNames.length > 0 && (
                          <td colSpan={uniqueItemNames.length} className="py-3 px-4 bg-slate-900" />
                        )}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              )}
            </div>
          )}

          {/* Fries Purchase & Sales Reconciliation */}
          {selectedOutlet === '__ALL__' && activeData.outlets.length > 0 && (
            <FriesReconciliationSection outlets={activeData.outlets} />
          )}

          {/* Outlet Summary KPIs */}
          {activeOutletData && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-4">
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                    <span>Individual Sales</span>
                    <Layers className="w-4 h-4 text-blue-500" />
                  </div>
                  <div className="text-2xl font-bold text-slate-900 mt-2">
                    {formatNum(activeOutletData.summary.individual_sales)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                    <span>Combo Sales</span>
                    <Layers className="w-4 h-4 text-indigo-500" />
                  </div>
                  <div className="text-2xl font-bold text-indigo-700 mt-2">
                    {formatNum(activeOutletData.summary.combo_sales)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                    <span>Total Sales Qty</span>
                    <TrendingUp className="w-4 h-4 text-emerald-500" />
                  </div>
                  <div className="text-2xl font-bold text-emerald-700 mt-2">
                    {formatNum(activeOutletData.summary.total_sales_qty)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                    <span>Purchase Packs</span>
                    <Package className="w-4 h-4 text-amber-500" />
                  </div>
                  <div className="text-2xl font-bold text-slate-900 mt-2">
                    {formatNum(activeOutletData.summary.purchase_packs)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                    <span>Total Purchase (Units)</span>
                    <Package className="w-4 h-4 text-orange-500" />
                  </div>
                  <div className="text-2xl font-bold text-orange-700 mt-2">
                    {formatNum(activeOutletData.summary.purchase_units)}
                  </div>
                </div>

                {(() => {
                  const diff = activeOutletData.summary.purchase_units - activeOutletData.summary.total_sales_qty;
                  return (
                    <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                        <span>Diff (Purch − Sales)</span>
                      </div>
                      <div className={`text-2xl font-bold mt-2 ${diff >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                        {diff > 0 ? `+${formatNum(diff)}` : formatNum(diff)}
                      </div>
                    </div>
                  );
                })()}

                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                    <span>RMD %</span>
                    <Percent className="w-4 h-4 text-rose-500" />
                  </div>
                  <div className="text-2xl font-bold text-slate-900 mt-2">
                    {activeOutletData.summary.rmd_pct.toFixed(2)}%
                  </div>
                </div>
              </div>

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

              {/* Search & Filter Controls + Items Table */}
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
                  const salesItems = filteredItems.filter((it) => it.sales_qty > 0);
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
                                <th className="py-2.5 px-3">Item Name</th>
                                <th className="py-2.5 px-3">Size</th>
                                <th className="py-2.5 px-3 text-right">Indiv</th>
                                <th className="py-2.5 px-3 text-right">Combo</th>
                                <th className="py-2.5 px-3 text-right">Total Sales</th>
                                <th className="py-2.5 px-3 text-right">Sales Amt (₹)</th>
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
                                  <td className="py-2.5 px-3 text-xs text-slate-500">{item.size || '-'}</td>
                                  <td className="py-2.5 px-3 text-right text-slate-700">{formatNum(item.individual_sales)}</td>
                                  <td className="py-2.5 px-3 text-right text-indigo-700">{formatNum(item.combo_sales)}</td>
                                  <td className="py-2.5 px-3 text-right font-bold text-emerald-700">{formatNum(item.sales_qty)}</td>
                                  <td className="py-2.5 px-3 text-right font-semibold text-emerald-800">{formatAmt(getItemAmt(item, 'sales'))}</td>
                                </tr>
                              ))}
                              {salesItems.length === 0 && (
                                <tr>
                                  <td colSpan={6} className="py-8 text-center text-slate-400">No sales items for this outlet.</td>
                                </tr>
                              )}
                            </tbody>
                            {salesItems.length > 0 && (
                              <tfoot className="bg-slate-900 text-white text-xs font-bold sticky bottom-0">
                                <tr>
                                  <td colSpan={2} className="py-2.5 px-3">Grand Total ({salesItems.length} items)</td>
                                  <td className="py-2.5 px-3 text-right font-mono">{formatNum(salesItems.reduce((s, r) => s + r.individual_sales, 0))}</td>
                                  <td className="py-2.5 px-3 text-right font-mono text-indigo-300">{formatNum(salesItems.reduce((s, r) => s + r.combo_sales, 0))}</td>
                                  <td className="py-2.5 px-3 text-right font-mono text-emerald-300">{formatNum(salesItems.reduce((s, r) => s + r.sales_qty, 0))}</td>
                                  <td className="py-2.5 px-3 text-right font-mono text-emerald-200">{formatAmt(totalSAmt)}</td>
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
                                <th className="py-2.5 px-3">Item Name</th>
                                <th className="py-2.5 px-3 text-right">Packs</th>
                                <th className="py-2.5 px-3 text-right">Units (Total Qty)</th>
                                <th className="py-2.5 px-3 text-right">Purch Amt (₹)</th>
                                <th className="py-2.5 px-3 text-right">Sales Qty</th>
                                <th className="py-2.5 px-3 text-right">Diff (P − S)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {purchItems.map((item, idx) => {
                                const salesSource =
                                  itemSearch.trim() || selectedItem !== '__ALL_ITEMS__'
                                    ? salesItems
                                    : activeOutletData.items;
                                const matchedSales = getMatchedSalesForPurchaseItem(item, salesSource);
                                const diff = item.purchase_units - matchedSales;
                                return (
                                  <tr key={`op-${item.name}-${idx}`} className="hover:bg-amber-50/40">
                                    <td className="py-2.5 px-3 font-semibold text-slate-900">
                                      <span>{item.name}</span>
                                      {item.size && (
                                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px] font-semibold">
                                          {item.size}
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 text-right text-slate-700">{formatNum(item.purchase_packs)}</td>
                                    <td className="py-2.5 px-3 text-right font-bold text-amber-700">{formatNum(item.purchase_units)}</td>
                                    <td className="py-2.5 px-3 text-right font-semibold text-amber-800">{formatAmt(getItemAmt(item, 'purchase'))}</td>
                                    <td className="py-2.5 px-3 text-right font-semibold text-emerald-700">{formatNum(matchedSales)}</td>
                                    <td className={`py-2.5 px-3 text-right font-bold ${diff >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                      {diff > 0 ? `+${formatNum(diff)}` : formatNum(diff)}
                                    </td>
                                  </tr>
                                );
                              })}
                              {purchItems.length === 0 && (
                                <tr>
                                  <td colSpan={6} className="py-8 text-center text-slate-400">No purchase items for this outlet.</td>
                                </tr>
                              )}
                            </tbody>
                            {purchItems.length > 0 && (
                              <tfoot className="bg-slate-900 text-white text-xs font-bold sticky bottom-0">
                                <tr>
                                  <td className="py-2.5 px-3">Grand Total ({purchItems.length} items)</td>
                                  <td className="py-2.5 px-3 text-right font-mono">{formatNum(purchItems.reduce((s, r) => s + r.purchase_packs, 0))}</td>
                                  <td className="py-2.5 px-3 text-right font-mono text-amber-300">{formatNum(totalP)}</td>
                                  <td className="py-2.5 px-3 text-right font-mono text-amber-200">{formatAmt(totalPAmt)}</td>
                                  <td className="py-2.5 px-3 text-right font-mono text-emerald-300">{formatNum(totalS)}</td>
                                  <td className={`py-2.5 px-3 text-right font-mono ${diffQty >= 0 ? 'text-emerald-300' : 'text-red-300'}`}>
                                    {diffQty > 0 ? `+${formatNum(diffQty)}` : formatNum(diffQty)}
                                  </td>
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
                          Item Name
                        </th>
                        <th rowSpan={2} className="py-3 px-4 align-bottom bg-slate-50 border-r border-slate-200">
                          Size / Variant
                        </th>
                        <th rowSpan={2} className="py-3 px-4 align-bottom bg-slate-50 border-r border-slate-200">
                          Menu Ref
                        </th>
                        <th colSpan={3} className="py-2 px-4 text-center bg-blue-50/70 text-blue-800 border-b border-r border-slate-200">
                          Sales
                        </th>
                        <th colSpan={2} className="py-2 px-4 text-center bg-amber-50/70 text-amber-800 border-b border-r border-slate-200">
                          Purchase
                        </th>
                        <th rowSpan={2} className="py-3 px-4 text-right align-bottom bg-slate-50">
                          RMD %
                        </th>
                      </tr>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        <th className="py-2.5 px-4 text-right">Individual</th>
                        <th className="py-2.5 px-4 text-right">Combo</th>
                        <th className="py-2.5 px-4 text-right border-r border-slate-200">Total Sales Qty</th>
                        <th className="py-2.5 px-4 text-right">Packs</th>
                        <th className="py-2.5 px-4 text-right border-r border-slate-200">Units (Total Qty)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredItems.map((item, idx) => (
                        <tr key={`${item.name}-${idx}`} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-4 font-semibold text-slate-900">{item.name}</td>
                          <td className="py-3 px-4 text-slate-600">
                            {item.size ? (
                              <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-xs font-semibold">
                                {item.size}
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-500">{item.menu_ref || '-'}</td>
                          <td className="py-3 px-4 text-right font-medium text-slate-700">
                            {formatNum(item.individual_sales)}
                          </td>
                          <td className="py-3 px-4 text-right font-medium text-indigo-700">
                            {formatNum(item.combo_sales)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-emerald-700 border-r border-slate-100">
                            {formatNum(item.sales_qty)}
                          </td>
                          <td className="py-3 px-4 text-right font-medium text-slate-700">
                            {formatNum(item.purchase_packs)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-amber-700 border-r border-slate-100">
                            {formatNum(item.purchase_units)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-slate-900">
                            {item.rmd_pct.toFixed(2)}%
                          </td>
                        </tr>
                      ))}
                      {filteredItems.length === 0 && (
                        <tr>
                          <td colSpan={9} className="py-8 text-center text-slate-500">
                            No items match your current filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    {filteredItems.length > 0 && (() => {
                      const totIndiv = filteredItems.reduce((s, r) => s + r.individual_sales, 0);
                      const totCombo = filteredItems.reduce((s, r) => s + r.combo_sales, 0);
                      const totSales = filteredItems.reduce((s, r) => s + r.sales_qty, 0);
                      const totPacks = filteredItems.reduce((s, r) => s + r.purchase_packs, 0);
                      const totUnits = filteredItems.reduce((s, r) => s + r.purchase_units, 0);
                      const totRmd = totSales > 0 ? (totUnits / totSales) * 100 : 0;
                      return (
                        <tfoot className="bg-slate-100 border-t-2 border-slate-300 text-xs font-bold text-slate-900">
                          <tr>
                            <td colSpan={3} className="py-3 px-4 border-r border-slate-200">
                              Grand Total ({filteredItems.length} items)
                            </td>
                            <td className="py-3 px-4 text-right text-slate-700">
                              {formatNum(totIndiv)}
                            </td>
                            <td className="py-3 px-4 text-right text-purple-700">
                              {formatNum(totCombo)}
                            </td>
                            <td className="py-3 px-4 text-right text-emerald-800 border-r border-slate-200">
                              {formatNum(totSales)}
                            </td>
                            <td className="py-3 px-4 text-right text-slate-700">
                              {formatNum(totPacks)}
                            </td>
                            <td className="py-3 px-4 text-right text-amber-800 border-r border-slate-200">
                              {formatNum(totUnits)}
                            </td>
                            <td className="py-3 px-4 text-right text-slate-900">
                              {totRmd.toFixed(2)}%
                            </td>
                          </tr>
                        </tfoot>
                      );
                    })()}
                  </table>
                </div>
                )}
              </div>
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
