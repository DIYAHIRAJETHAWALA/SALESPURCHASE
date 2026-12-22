import React, { useState, useMemo, useRef, useEffect } from 'react';
import { parseExcelFileClientSide } from '../utils/clientExcelParser';
import {
  Search, Store, Upload, X, FileSpreadsheet, ChevronRight,
  TrendingUp, Package, Percent, AlertCircle, Loader2, ArrowRight, Database, Utensils, Plus, Check
} from 'lucide-react';
import { useUploadedData, UploadResult, ItemRow } from '../context/UploadedDataContext';
import { fetchOutletsList } from '../api';
import { fuzzyOutletScore, isTotalRowLabel, normalizeOutletStr } from '../utils/outletFuzzy';
import { BUILT_IN_OUTLETS } from '../data/builtInOutlets';

interface OutletSearchPageProps {
  onSelectOutlet?: (outletId: number) => void;
}

interface OutletItemDetail {
  name: string;
  category: string;
  size: string;
  individual_sales: number;
  combo_sales: number;
  sales_qty: number;
  purchase_packs: number;
  purchase_units: number;
  rmd_pct: number;
}

interface OutletRow {
  outlet: string;
  dbId?: number;
  code?: string | null;
  city?: string | null;
  aliases?: string[];
  source: 'excel' | 'database';
  individual_sales: number;
  combo_sales: number;
  total_sales_qty: number;
  purchase_packs: number;
  purchase_units: number;
  rmd_pct: number;
  items: OutletItemDetail[];
  rawMetrics?: Array<{ label: string; value: string }>;
}

export const OutletSearchPage: React.FC<OutletSearchPageProps> = ({ onSelectOutlet }) => {
  const { datasets, setDatasets } = useUploadedData();
  const [dbOutlets, setDbOutlets] = useState<OutletRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [itemFilter, setItemFilter] = useState('');
  const [selectedOutlet, setSelectedOutlet] = useState<OutletRow | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Add New Outlet (via Master Franchise) state
  const [showAddOutlet, setShowAddOutlet] = useState(false);
  const [newOutletName, setNewOutletName] = useState('');
  const [newMasterFranchise, setNewMasterFranchise] = useState('Master Franchise');
  const [newOutletCode, setNewOutletCode] = useState('');
  const [newOutletCity, setNewOutletCity] = useState('');

  // Add / Update Combo & Items state
  const [showComboModal, setShowComboModal] = useState(false);
  const [comboOutlet, setComboOutlet] = useState('');
  const [comboKind, setComboKind] = useState<'combo' | 'item'>('combo');
  const [comboName, setComboName] = useState('');
  const [comboSize, setComboSize] = useState('');
  const [comboSalesQty, setComboSalesQty] = useState('');
  const [comboPurchQty, setComboPurchQty] = useState('');
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  useEffect(() => {
    // ── Step 1: Seed built-in outlets immediately (no network needed) ──
    const builtIn: OutletRow[] = BUILT_IN_OUTLETS.map((o) => ({
      outlet: o.outlet,
      code: o.code,
      city: o.city,
      aliases: o.aliases,
      source: 'database' as const,
      individual_sales: 0,
      combo_sales: 0,
      total_sales_qty: 0,
      purchase_packs: 0,
      purchase_units: 0,
      rmd_pct: 0,
      items: [],
    }));
    setDbOutlets(builtIn);

    // ── Step 2: Try to enrich from API (richer aliases, codes, cities) ──
    let cancelled = false;
    fetchOutletsList()
      .then((list) => {
        if (cancelled || !Array.isArray(list) || list.length === 0) return;
        const mapped: OutletRow[] = list.map((o) => ({
          outlet: o.official_name,
          dbId: o.id,
          code: o.code,
          city: o.city,
          aliases: (o.aliases || []).map((a: any) => a.raw_alias),
          source: 'database' as const,
          individual_sales: 0,
          combo_sales: 0,
          total_sales_qty: 0,
          purchase_packs: 0,
          purchase_units: 0,
          rmd_pct: 0,
          items: [],
        }));
        setDbOutlets(mapped);
      })
      .catch(() => {
        // Built-in outlets already set above — search still works
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Merge all outlets AND their food items across ALL uploaded Excel/CSV files + DB outlets
  const allOutlets = useMemo<OutletRow[]>(() => {
    const byKey = new Map<string, OutletRow>();

    for (const ds of datasets) {
      const catLabel = ds.category || ds.filename;

      // 1. Structured outlets
      for (const o of ds.outlets || []) {
        const key = normalizeOutletStr(o.outlet);
        if (!key || isTotalRowLabel(o.outlet)) continue;

        const mappedItems: OutletItemDetail[] = (o.items || []).map((it: ItemRow) => ({
          name: it.name,
          category: catLabel,
          size: it.size || '',
          individual_sales: it.individual_sales ?? 0,
          combo_sales: it.combo_sales ?? 0,
          sales_qty: it.sales_qty ?? 0,
          purchase_packs: it.purchase_packs ?? 0,
          purchase_units: it.purchase_units ?? 0,
          rmd_pct: it.rmd_pct ?? 0,
        }));

        const existing = byKey.get(key);
        if (existing) {
          existing.individual_sales += o.summary?.individual_sales ?? 0;
          existing.combo_sales += o.summary?.combo_sales ?? 0;
          existing.total_sales_qty += o.summary?.total_sales_qty ?? 0;
          existing.purchase_packs += o.summary?.purchase_packs ?? 0;
          existing.purchase_units += o.summary?.purchase_units ?? 0;
          existing.rmd_pct =
            existing.purchase_units > 0
              ? Math.round((existing.total_sales_qty / existing.purchase_units) * 10000) / 100
              : existing.rmd_pct;
          existing.items.push(...mappedItems);
        } else {
          byKey.set(key, {
            outlet: o.outlet,
            source: 'excel',
            individual_sales: o.summary?.individual_sales ?? 0,
            combo_sales: o.summary?.combo_sales ?? 0,
            total_sales_qty: o.summary?.total_sales_qty ?? 0,
            purchase_packs: o.summary?.purchase_packs ?? 0,
            purchase_units: o.summary?.purchase_units ?? 0,
            rmd_pct: o.summary?.rmd_pct ?? 0,
            items: mappedItems,
          });
        }
      }

      // 2. Generic / raw_sheets fallback (matrix or summary spreadsheets)
      if ((!ds.outlets || ds.outlets.length === 0) && ds.raw_sheets && ds.raw_sheets.length > 0) {
        for (const sheet of ds.raw_sheets) {
          const headers = sheet.headers || [];
          const rows = sheet.rows || [];
          if (headers.length === 0 || rows.length === 0) continue;

          let outletColIdx = headers.findIndex((h) => {
            const low = String(h || '').toLowerCase();
            return (
              low.includes('outlet') ||
              low.includes('location') ||
              low.includes('branch') ||
              low.includes('store') ||
              low.includes('franchise')
            );
          });
          // Fallback: pick first column that contains non-numeric text values
          if (outletColIdx === -1) {
            outletColIdx = headers.findIndex((_, cIdx) =>
              rows.slice(0, 10).some((r) => {
                const v = String(r[cIdx] ?? '').trim();
                return v.length > 2 && !/^[\d.,\-%₹$]+$/.test(v);
              })
            );
          }
          if (outletColIdx === -1) outletColIdx = 0;

          for (const row of rows) {
            const rawName = String(row[outletColIdx] ?? '').trim();
            if (!rawName || isTotalRowLabel(rawName)) continue;
            if (/^[\d.,\-%₹$]+$/.test(rawName)) continue;

            const key = normalizeOutletStr(rawName);
            if (!key) continue;

            const rawMetrics: Array<{ label: string; value: string }> = [];
            const rowItems: OutletItemDetail[] = [];
            let rowSum = 0;
            headers.forEach((h, cIdx) => {
              if (cIdx === outletColIdx) return;
              const val = String(row[cIdx] ?? '').trim();
              const label = h || `Col ${cIdx + 1}`;
              if (h || val) {
                rawMetrics.push({ label, value: val || '0' });
                const num = parseFloat(val.replace(/[₹$,%]/g, '').replace(/,/g, ''));
                if (!isNaN(num)) {
                  rowSum += num;
                  rowItems.push({
                    name: label,
                    category: sheet.sheet_name || catLabel,
                    size: '',
                    individual_sales: num,
                    combo_sales: 0,
                    sales_qty: num,
                    purchase_packs: 0,
                    purchase_units: 0,
                    rmd_pct: 0,
                  });
                }
              }
            });

            const existing = byKey.get(key);
            if (existing) {
              existing.total_sales_qty += rowSum;
              existing.items.push(...rowItems);
              if (!existing.rawMetrics) existing.rawMetrics = [];
              existing.rawMetrics.push(...rawMetrics);
            } else {
              byKey.set(key, {
                outlet: rawName,
                source: 'excel',
                individual_sales: rowSum,
                combo_sales: 0,
                total_sales_qty: rowSum,
                purchase_packs: 0,
                purchase_units: 0,
                rmd_pct: 0,
                items: rowItems,
                rawMetrics,
              });
            }
          }
        }
      }
    }

    // 3. Merge DB outlets
    for (const dbo of dbOutlets) {
      const key = normalizeOutletStr(dbo.outlet);
      if (!key) continue;
      const existing = byKey.get(key);
      if (existing) {
        existing.dbId = dbo.dbId;
        existing.code = dbo.code;
        existing.city = dbo.city;
        existing.aliases = dbo.aliases;
      } else {
        byKey.set(key, dbo);
      }
    }

    return Array.from(byKey.values());
  }, [datasets, dbOutlets]);

  // Keep selectedOutlet synced when datasets change
  const activeOutlet = useMemo(() => {
    if (!selectedOutlet) return null;
    const key = normalizeOutletStr(selectedOutlet.outlet);
    return allOutlets.find((o) => normalizeOutletStr(o.outlet) === key) || selectedOutlet;
  }, [selectedOutlet, allOutlets]);

  // Fuzzy search results across outlet name, code, city, and aliases
  const searchResults = useMemo<Array<OutletRow & { score: number }>>(() => {
    const q = query.trim();
    if (!q) return allOutlets.map((o) => ({ ...o, score: 100 }));
    return allOutlets
      .map((o) => {
        let best = fuzzyOutletScore(q, o.outlet);
        if (o.code) best = Math.max(best, fuzzyOutletScore(q, o.code));
        if (o.city) best = Math.max(best, fuzzyOutletScore(q, o.city));
        if (o.aliases) {
          for (const a of o.aliases) {
            best = Math.max(best, fuzzyOutletScore(q, a));
          }
        }
        return { ...o, score: best };
      })
      .filter((o) => o.score >= 50)
      .sort((a, b) => b.score - a.score);
  }, [query, allOutlets]);

  const filteredItems = useMemo(() => {
    if (!activeOutlet) return [];
    const f = itemFilter.trim().toLowerCase();
    if (!f) return activeOutlet.items;
    return activeOutlet.items.filter(
      (it) =>
        it.name.toLowerCase().includes(f) ||
        it.category.toLowerCase().includes(f) ||
        it.size.toLowerCase().includes(f)
    );
  }, [activeOutlet, itemFilter]);

  const handleFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      const uploaded: UploadResult[] = [];
      for (const file of Array.from(files)) {
        const data = await parseExcelFileClientSide(file, { periodLabel: file.name });
        uploaded.push(data);
      }
      setDatasets((prev) => {
        const existing = new Map(prev.map((d) => [d.filename, d]));
        for (const u of uploaded) existing.set(u.filename, u);
        return [...existing.values()];
      });
      setSelectedOutlet(null);
    } catch (e: any) {
      setError(e.message || 'Upload error');
    } finally {
      setLoading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    handleFileUpload(e.dataTransfer.files);
  };

  const totalOutlets = allOutlets.length;
  const fileNames = datasets.map((d) => d.filename);
  const emptyFiles = datasets
    .filter(
      (d) =>
        (!d.outlets || d.outlets.length === 0) &&
        (!d.raw_sheets || d.raw_sheets.every((s) => !s.rows || s.rows.length === 0))
    )
    .map((d) => d.filename);

  const handleSelectRow = (o: OutletRow) => {
    setItemFilter('');
    if (o.source === 'database' && o.dbId && onSelectOutlet && o.items.length === 0 && !o.rawMetrics) {
      onSelectOutlet(o.dbId);
    } else {
      setSelectedOutlet(o);
    }
  };

  const handleCreateOutlet = (e: React.FormEvent) => {
    e.preventDefault();
    const rawName = newOutletName.trim();
    if (!rawName) return;
    const mfLabel = newMasterFranchise.trim();
    const fullName =
      mfLabel && !rawName.toLowerCase().includes(mfLabel.toLowerCase()) && mfLabel !== 'Direct'
        ? `${rawName} (${mfLabel})`
        : rawName;

    const newOutletData = {
      outlet: fullName,
      summary: {
        individual_sales: 0,
        combo_sales: 0,
        total_sales_qty: 0,
        purchase_packs: 0,
        purchase_units: 0,
        rmd_pct: 0,
        size_breakdown: {},
      },
      items: [] as ItemRow[],
    };

    setDatasets((prev) => {
      const manualKey = 'Manual_Outlets_&_Combos.xlsx';
      const existingIdx = prev.findIndex((d) => d.filename === manualKey);
      if (existingIdx >= 0) {
        const copy = [...prev];
        const ds = { ...copy[existingIdx], outlets: [...copy[existingIdx].outlets] };
        if (!ds.outlets.some((o) => normalizeOutletStr(o.outlet) === normalizeOutletStr(fullName))) {
          ds.outlets.push(newOutletData);
        }
        copy[existingIdx] = ds;
        return copy;
      }
      const manualDs: UploadResult = {
        mode: 'manual',
        report_type: 'sales',
        category: 'Manual Outlets & Combos',
        filename: manualKey,
        period_label: 'Manual Additions',
        start_date: '',
        end_date: '',
        week_label: '',
        month_label: '',
        size_headers: [],
        outlets: [newOutletData],
        raw_sheets: [],
      };
      return [...prev, manualDs];
    });

    setDbOutlets((prev) => {
      if (prev.some((o) => normalizeOutletStr(o.outlet) === normalizeOutletStr(fullName))) return prev;
      return [
        {
          outlet: fullName,
          code: newOutletCode.trim() || null,
          city: newOutletCity.trim() || null,
          aliases: [rawName],
          source: 'database',
          individual_sales: 0,
          combo_sales: 0,
          total_sales_qty: 0,
          purchase_packs: 0,
          purchase_units: 0,
          rmd_pct: 0,
          items: [],
        },
        ...prev,
      ];
    });

    setNewOutletName('');
    setNewOutletCode('');
    setNewOutletCity('');
    setShowAddOutlet(false);
    setQuery(rawName);
    setActionNotice(`Added new outlet "${fullName}"`);
    setTimeout(() => setActionNotice(null), 4000);
  };

  const handleSaveComboOrItem = (e: React.FormEvent) => {
    e.preventDefault();
    const targetOutlet = comboOutlet.trim();
    const rawItemName = comboName.trim();
    if (!targetOutlet || !rawItemName) return;

    const finalName =
      comboKind === 'combo' && !rawItemName.toLowerCase().startsWith('(co)') && !rawItemName.toLowerCase().includes('combo')
        ? `(CO) ${rawItemName}`
        : rawItemName;
    const sQty = parseFloat(comboSalesQty) || 0;
    const pQty = parseFloat(comboPurchQty) || 0;
    const isCombo = comboKind === 'combo' || finalName.toLowerCase().startsWith('(co)') || finalName.toLowerCase().includes('combo');

    setDatasets((prev) => {
      const manualKey = 'Manual_Outlets_&_Combos.xlsx';
      const next = prev.map((d) => ({ ...d, outlets: d.outlets.map((o) => ({ ...o, items: [...o.items], summary: { ...o.summary } })) }));
      let manualDs = next.find((d) => d.filename === manualKey);
      if (!manualDs) {
        manualDs = {
          mode: 'manual',
          report_type: 'sales',
          category: 'Manual Outlets & Combos',
          filename: manualKey,
          period_label: 'Manual Additions',
          start_date: '',
          end_date: '',
          week_label: '',
          month_label: '',
          size_headers: [],
          outlets: [],
          raw_sheets: [],
        };
        next.push(manualDs);
      }

      const normTarget = normalizeOutletStr(targetOutlet);
      let outletEntry = manualDs.outlets.find((o) => normalizeOutletStr(o.outlet) === normTarget);
      if (!outletEntry) {
        outletEntry = {
          outlet: targetOutlet,
          summary: {
            individual_sales: 0,
            combo_sales: 0,
            total_sales_qty: 0,
            purchase_packs: 0,
            purchase_units: 0,
            rmd_pct: 0,
            size_breakdown: {},
          },
          items: [],
        };
        manualDs.outlets.push(outletEntry);
      }

      const existingItem = outletEntry.items.find((it) => it.name.toLowerCase().trim() === finalName.toLowerCase().trim());
      if (existingItem) {
        existingItem.size = comboSize.trim() || existingItem.size;
        existingItem.individual_sales = isCombo ? 0 : sQty;
        existingItem.combo_sales = isCombo ? sQty : 0;
        existingItem.sales_qty = sQty;
        existingItem.purchase_packs = pQty;
        existingItem.purchase_units = pQty;
        existingItem.rmd_pct = pQty > 0 ? Math.round((sQty / pQty) * 10000) / 100 : 0;
      } else {
        outletEntry.items.push({
          name: finalName,
          size: comboSize.trim(),
          menu_ref: '',
          individual_sales: isCombo ? 0 : sQty,
          combo_sales: isCombo ? sQty : 0,
          sales_qty: sQty,
          purchase_packs: pQty,
          purchase_units: pQty,
          rmd_pct: pQty > 0 ? Math.round((sQty / pQty) * 10000) / 100 : 0,
          size_breakdown: {},
        });
      }

      const totIndiv = outletEntry.items.reduce((s, i) => s + i.individual_sales, 0);
      const totCombo = outletEntry.items.reduce((s, i) => s + i.combo_sales, 0);
      const totSales = outletEntry.items.reduce((s, i) => s + i.sales_qty, 0);
      const totPacks = outletEntry.items.reduce((s, i) => s + i.purchase_packs, 0);
      const totUnits = outletEntry.items.reduce((s, i) => s + i.purchase_units, 0);
      outletEntry.summary = {
        ...outletEntry.summary,
        individual_sales: totIndiv,
        combo_sales: totCombo,
        total_sales_qty: totSales,
        purchase_packs: totPacks,
        purchase_units: totUnits,
        rmd_pct: totUnits > 0 ? Math.round((totSales / totUnits) * 10000) / 100 : 0,
      };

      return next;
    });

    setComboName('');
    setComboSize('');
    setComboSalesQty('');
    setComboPurchQty('');
    setShowComboModal(false);
    setActionNotice(`Updated "${finalName}" for ${targetOutlet}`);
    setTimeout(() => setActionNotice(null), 4000);
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="text-center space-y-2 pt-2">
        <div className="w-14 h-14 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center mx-auto shadow-sm">
          <Search className="w-7 h-7" />
        </div>
        <h1 className="text-2xl font-extrabold text-slate-900">Outlet Search</h1>
        <p className="text-slate-500 text-sm max-w-lg mx-auto">
          Search any outlet (e.g. LP Savani, lp savani, Adajan, Nanpura) to view its full sales, purchase, and all food items.
        </p>
      </div>

      {/* ALWAYS-VISIBLE Search Bar */}
      <div className="space-y-3">
        <div className="relative flex items-center bg-white rounded-xl border border-slate-300 hover:border-blue-400 focus-within:border-blue-500 focus-within:ring-4 focus-within:ring-blue-500/10 shadow-sm transition-all">
          <div className="pl-4 text-blue-600 pointer-events-none">
            <Search className="w-5 h-5" />
          </div>
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedOutlet(null);
            }}
            autoFocus
            placeholder="Search outlet name (e.g. LP S, lp savani, Adajan, Nanpura)..."
            className="w-full bg-transparent border-none outline-none text-slate-800 placeholder-slate-400 font-medium py-3.5 px-3 text-sm"
          />
          {query && (
            <button
              onClick={() => {
                setQuery('');
                setSelectedOutlet(null);
              }}
              className="mr-3 text-xs text-slate-400 hover:text-slate-600 px-2 py-1 rounded bg-slate-100"
            >
              Clear
            </button>
          )}
        </div>

        {/* Result count & Quick Add Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-medium px-1">
          <span>
            {totalOutlets === 0
              ? 'No outlets loaded yet — upload an Excel/CSV below'
              : query
              ? `${searchResults.length} outlet${searchResults.length !== 1 ? 's' : ''} matched for "${query}"`
              : `${totalOutlets} outlets ready — click any outlet or type to filter`}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowAddOutlet((v) => !v);
                setShowComboModal(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs shadow-sm transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add New Outlet (Master Franchise)
            </button>
            <button
              type="button"
              onClick={() => {
                setComboOutlet(activeOutlet?.outlet || allOutlets[0]?.outlet || '');
                setShowComboModal((v) => !v);
                setShowAddOutlet(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs shadow-sm transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add / Update Combo
            </button>
          </div>
        </div>

        {actionNotice && (
          <div className="flex items-center gap-2 p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-semibold">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{actionNotice}</span>
          </div>
        )}

        {/* Add New Outlet (Master Franchise) Panel */}
        {showAddOutlet && (
          <form
            onSubmit={handleCreateOutlet}
            className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 space-y-3 shadow-sm"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Store className="w-4 h-4 text-blue-600" />
                Add New Outlet via Master Franchise
              </h3>
              <button type="button" onClick={() => setShowAddOutlet(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Master Franchise</label>
                <input
                  type="text"
                  list="mf-options"
                  value={newMasterFranchise}
                  onChange={(e) => setNewMasterFranchise(e.target.value)}
                  placeholder="Master Franchise"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-blue-500"
                />
                <datalist id="mf-options">
                  <option value="Master Franchise" />
                  <option value="Surat Master Franchise" />
                  <option value="Vadodara Master Franchise" />
                  <option value="Ahmedabad Master Franchise" />
                  <option value="Bharuch Master Franchise" />
                  <option value="Direct" />
                </datalist>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Outlet Name *</label>
                <input
                  type="text"
                  required
                  value={newOutletName}
                  onChange={(e) => setNewOutletName(e.target.value)}
                  placeholder="e.g. (VESU) - ABC ENTERPRISE"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Outlet Code</label>
                <input
                  type="text"
                  value={newOutletCode}
                  onChange={(e) => setNewOutletCode(e.target.value)}
                  placeholder="e.g. OUT-075"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">City / Area</label>
                <input
                  type="text"
                  value={newOutletCity}
                  onChange={(e) => setNewOutletCity(e.target.value)}
                  placeholder="e.g. Surat"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-blue-500"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddOutlet(false)}
                className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700"
              >
                Save Outlet
              </button>
            </div>
          </form>
        )}

        {/* Add / Update Combo & Items Panel */}
        {showComboModal && (
          <form
            onSubmit={handleSaveComboOrItem}
            className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 space-y-3 shadow-sm"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Utensils className="w-4 h-4 text-indigo-600" />
                Add / Update Combo or Food Item
              </h3>
              <button type="button" onClick={() => setShowComboModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Outlet *</label>
                <input
                  type="text"
                  required
                  list="outlet-select-options"
                  value={comboOutlet}
                  onChange={(e) => setComboOutlet(e.target.value)}
                  placeholder="Select or type outlet name..."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-500"
                />
                <datalist id="outlet-select-options">
                  {allOutlets.map((o) => (
                    <option key={o.outlet} value={o.outlet} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Type</label>
                <select
                  value={comboKind}
                  onChange={(e) => setComboKind(e.target.value as 'combo' | 'item')}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-500"
                >
                  <option value="combo">Combo</option>
                  <option value="item">Food Item / Raw Material</option>
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Combo / Item Name *</label>
                <input
                  type="text"
                  required
                  list="combo-name-options"
                  value={comboName}
                  onChange={(e) => setComboName(e.target.value)}
                  placeholder="e.g. (CO) Cheesy Burger+French Fries 80"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-500"
                />
                <datalist id="combo-name-options">
                  <option value="(CO) Cheesy Burger+French Fries 80" />
                  <option value="(CO) Tangy Burger+French Fries+Big Cold Coffee" />
                  <option value="(CO) Cheesy Burger+Big Cold Coffee 75" />
                  <option value="(CO) Cheesy Burger (1+1) 90" />
                  <option value="(CO) Pizza Margherita+French Fries+Bigger Cold Chocolate" />
                </datalist>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Unit / Weight (e.g. 20g, 1)</label>
                <input
                  type="text"
                  value={comboSize}
                  onChange={(e) => setComboSize(e.target.value)}
                  placeholder="e.g. 120g or 1"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Sales Qty</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={comboSalesQty}
                  onChange={(e) => setComboSalesQty(e.target.value)}
                  placeholder="0"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Purchase Qty</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={comboPurchQty}
                  onChange={(e) => setComboPurchQty(e.target.value)}
                  placeholder="0"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-500"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowComboModal(false)}
                className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
              >
                Save / Update
              </button>
            </div>
          </form>
        )}

        {/* Outlet Options List */}
        {totalOutlets > 0 && (
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            {searchResults.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-400">
                <Store className="w-8 h-8 text-slate-200 mx-auto mb-2" />
                <p className="font-medium">No outlets matched "{query}"</p>
                <p className="text-xs mt-1">Try fewer letters or a different part of the name</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                {searchResults.slice(0, 50).map((o, idx) => (
                  <button
                    key={o.outlet + idx}
                    onClick={() => handleSelectRow(o)}
                    className={`w-full text-left p-3.5 flex items-center justify-between hover:bg-blue-50/60 transition-colors ${
                      activeOutlet?.outlet === o.outlet ? 'bg-blue-50 border-l-2 border-blue-500' : ''
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                        <Store className="w-4 h-4" />
                      </div>
                      <div>
                        <span className="font-semibold text-slate-800 text-sm block">{o.outlet}</span>
                        <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
                          {o.source === 'database' ? (
                            <>
                              <Database className="w-3 h-3" /> Saved Outlet
                            </>
                          ) : (
                            <>
                              <FileSpreadsheet className="w-3 h-3" /> {o.items.length} food items
                            </>
                          )}
                          {o.city ? ` • ${o.city}` : ''}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {query && (
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                            o.score >= 85 ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
                          }`}
                        >
                          {o.score}% match
                        </span>
                      )}
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Upload Zone */}
      <div
        onDrop={handleDrop}
        onDragOver={(e) => e.preventDefault()}
        className="border-2 border-dashed border-blue-300 hover:border-blue-500 rounded-xl p-5 text-center bg-blue-50/40 cursor-pointer transition-all"
        onClick={() => fileRef.current?.click()}
      >
        <input
          ref={fileRef}
          type="file"
          multiple
          accept=".xlsx,.xlsm,.xls,.csv"
          className="hidden"
          onChange={(e) => handleFileUpload(e.target.files)}
        />
        {loading ? (
          <div className="flex flex-col items-center space-y-2 text-blue-600">
            <Loader2 className="w-7 h-7 animate-spin" />
            <span className="text-sm font-medium">Parsing file…</span>
          </div>
        ) : (
          <>
            <Upload className="w-7 h-7 text-blue-400 mx-auto mb-1.5" />
            <p className="text-sm font-semibold text-blue-700">
              Drop Excel / CSV here, or click to upload
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Upload one or multiple reports (e.g. Burgers, Beverages, All Outlets) — food items merge per outlet
            </p>
          </>
        )}
      </div>

      {/* Loaded files chips */}
      {fileNames.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {fileNames.map((fn) => (
            <span
              key={fn}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-medium border border-emerald-200"
            >
              <FileSpreadsheet className="w-3 h-3" />
              {fn}
              <button
                className="ml-1 hover:text-red-600"
                onClick={(e) => {
                  e.stopPropagation();
                  setDatasets((prev) => prev.filter((d) => d.filename !== fn));
                }}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {emptyFiles.length > 0 && (
        <div className="flex items-center gap-2 p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
          <span>
            <strong>{emptyFiles.join(', ')}</strong> has 0 data rows inside (only column headers). Upload a report with outlet rows (e.g. Burgers/Beverages Outlet Report or Sales/Purchase Excel).
          </span>
        </div>
      )}

      {/* Example patterns when no outlets are loaded */}
      {totalOutlets === 0 && !loading && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-center shadow-sm">
          <p className="text-xs font-semibold text-slate-600 mb-3">
            Smart Fuzzy Search Examples (works after uploading any Excel or when DB has outlets):
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-left max-w-md mx-auto">
            {[
              ['"LP S"', 'L P SAVANI- TASTIFY'],
              ['"lp savani"', 'L P SAVANI- TASTIFY'],
              ['"adjan"', 'ADAJAN -VAIBHAV LAXMI'],
              ['"NANPURA"', 'NANPURA-TASTIFY'],
            ].map(([q, r]) => (
              <div
                key={q}
                className="p-2 bg-slate-50 rounded-lg border border-slate-100 flex items-center justify-between gap-1"
              >
                <span className="text-slate-500 font-mono">{q}</span>
                <span className="text-emerald-600 font-semibold flex items-center gap-0.5">
                  <ArrowRight className="w-3 h-3" />
                  {r}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Detail panel for selected outlet WITH ALL FOOD ITEMS */}
      {activeOutlet && (
        <div className="bg-white rounded-xl border border-blue-200 shadow-md p-5 space-y-5">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center">
                <Store className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-bold text-slate-900">{activeOutlet.outlet}</h2>
                <p className="text-xs text-slate-400">
                  Outlet Analytics Summary • {activeOutlet.items.length} Food Items
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setComboOutlet(activeOutlet.outlet);
                  setShowComboModal(true);
                  setShowAddOutlet(false);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
              >
                <Plus className="w-3.5 h-3.5" />
                Update Combo / Item
              </button>
              {activeOutlet.dbId && onSelectOutlet && (
                <button
                  onClick={() => onSelectOutlet(activeOutlet.dbId!)}
                  className="px-3 py-1.5 text-xs font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                >
                  Open Full Analytics
                </button>
              )}
              <button
                onClick={() => setSelectedOutlet(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <StatCard icon={<TrendingUp className="w-4 h-4" />} label="Individual Sales" value={activeOutlet.individual_sales} color="blue" />
            <StatCard icon={<TrendingUp className="w-4 h-4" />} label="Combo Sales" value={activeOutlet.combo_sales} color="indigo" />
            <StatCard icon={<TrendingUp className="w-4 h-4" />} label="Total Sales Qty" value={activeOutlet.total_sales_qty} color="emerald" />
            <StatCard icon={<Package className="w-4 h-4" />} label="Purchase Packs" value={activeOutlet.purchase_packs} color="amber" />
            <StatCard icon={<Package className="w-4 h-4" />} label="Purchase Units" value={activeOutlet.purchase_units} color="orange" />
            <StatCard icon={<Percent className="w-4 h-4" />} label="RMD %" value={`${activeOutlet.rmd_pct.toFixed(2)}%`} color="rose" />
          </div>

          {/* Food Items Table */}
          {activeOutlet.items.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                  <Utensils className="w-4 h-4 text-blue-600" />
                  Food Items for {activeOutlet.outlet} ({filteredItems.length})
                </h3>
                <input
                  type="text"
                  value={itemFilter}
                  onChange={(e) => setItemFilter(e.target.value)}
                  placeholder="Filter food items..."
                  className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg outline-none focus:bg-white focus:border-blue-500 w-full sm:w-56"
                />
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200 max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 text-slate-700 font-semibold sticky top-0">
                    <tr>
                      <th className="py-2.5 px-3">Food Item</th>
                      <th className="py-2.5 px-3">Category / Sheet</th>
                      <th className="py-2.5 px-3 text-right">Indiv Sales</th>
                      <th className="py-2.5 px-3 text-right">Combo Sales</th>
                      <th className="py-2.5 px-3 text-right">Total Sales</th>
                      <th className="py-2.5 px-3 text-right">Purch Packs</th>
                      <th className="py-2.5 px-3 text-right">Purch Units</th>
                      <th className="py-2.5 px-3 text-right">RMD %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredItems.map((it, idx) => (
                      <tr key={`${it.name}-${idx}`} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-semibold text-slate-800">
                          {it.name}
                          {it.size && (
                            <span className="ml-1.5 text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                              {it.size}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-slate-500">{it.category}</td>
                        <td className="py-2 px-3 text-right text-slate-700">{it.individual_sales.toLocaleString()}</td>
                        <td className="py-2 px-3 text-right text-purple-600">{it.combo_sales.toLocaleString()}</td>
                        <td className="py-2 px-3 text-right font-bold text-emerald-700">{it.sales_qty.toLocaleString()}</td>
                        <td className="py-2 px-3 text-right text-slate-700">{it.purchase_packs.toLocaleString()}</td>
                        <td className="py-2 px-3 text-right font-semibold text-amber-700">{it.purchase_units.toLocaleString()}</td>
                        <td className="py-2 px-3 text-right font-bold text-slate-900">{it.rmd_pct.toFixed(2)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

function StatCard({
  icon, label, value, color,
}: {
  icon: React.ReactNode;
  label: string;
  value: number | string;
  color: 'blue' | 'indigo' | 'emerald' | 'amber' | 'orange' | 'rose';
}) {
  const colorMap = {
    blue:    'bg-blue-50 text-blue-700 border-blue-100',
    indigo:  'bg-indigo-50 text-indigo-700 border-indigo-100',
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-100',
    amber:   'bg-amber-50 text-amber-700 border-amber-100',
    orange:  'bg-orange-50 text-orange-700 border-orange-100',
    rose:    'bg-rose-50 text-rose-700 border-rose-100',
  };
  return (
    <div className={`rounded-lg border p-3 ${colorMap[color]}`}>
      <div className="flex items-center gap-1.5 text-xs font-medium opacity-80 mb-1">
        {icon} {label}
      </div>
      <div className="text-lg font-bold">{typeof value === 'number' ? value.toLocaleString() : value}</div>
    </div>
  );
}
