import React, { useEffect, useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  RefreshCw,
  Download,
  Search,
  AlertTriangle,
  Store,
  Package,
  Calendar,
  Coffee,
  Scale,
  Tag,
  Check,
} from 'lucide-react';
import {
  CORE_MENU_CATEGORIES,
  CoreMenuCategory,
  getCoreMenuCategories,
  isCoreMenuItem,
} from '../utils/coreMenuFilter';

interface DataRecord {
  sheet: string;
  period: string;
  item: string;
  category: string;
  outlet_raw: string;
  outlet: string;
  purchase_qty: number | null;
  purchase_packs?: number | null;
  purchase_unit: string;
  purchase_amount: number | null;
  sales_qty: number | null;
  sales_unit: string;
  sales_amount: number | null;
  diff_qty: number | null;
  diff_amount: number | null;
  rm_pct: number | null;
}

interface FriesRow {
  sheet: string;
  period: string;
  outlet_raw: string;
  outlet: string;
  packs_purchased: number | null;
  pack_size_kg: number;
  total_kg: number | null;
  total_grams: number | null;
  possible_plates_per_pack: number;
  possible_plates: number | null;
  sales_plates: number | null;
  sales_amount: number | null;
  diff_plates: number | null;
  stock_grams: number | null;
}

interface RawAliasEntry {
  raw: string;
  normalized: string;
}

interface DataXlsxResponse {
  filename: string;
  sheets: string[];
  outlets: string[];
  items: string[];
  periods: string[];
  records: DataRecord[];
  fries_rows: FriesRow[];
  outlet_raw_map: RawAliasEntry[];
  aliases: Record<string, string>;
  error?: string;
}

type ViewTab = 'analysis' | 'fries' | 'coffee' | 'aliases';

const fmtNum = (n: number | null | undefined, suffix = ''): string => {
  if (n === null || n === undefined || Number.isNaN(n)) return 'Data not available';
  const s = Number.isInteger(n)
    ? n.toLocaleString()
    : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return suffix ? `${s} ${suffix}` : s;
};

const fmtCurrency = (n: number | null | undefined): string => {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return `₹${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
};

export const PurchaseSalesAnalysisPage: React.FC = () => {
  const [data, setData] = useState<DataXlsxResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<ViewTab>('analysis');

  // Filters
  const [selectedItem, setSelectedItem] = useState<string>('__ALL__');
  const [selectedOutlet, setSelectedOutlet] = useState<string>('__ALL__');
  const [selectedPeriod, setSelectedPeriod] = useState<string>('__ALL__');
  const [outletSearch, setOutletSearch] = useState<string>('');
  const [itemSearch, setItemSearch] = useState<string>('');
  const [coreMenuOnly, setCoreMenuOnly] = useState<boolean>(true);
  const [coreCategory, setCoreCategory] = useState<string>('__ALL__');

  // Coffee/Chocolate filter
  const [coffeeFilter, setCoffeeFilter] = useState<string>('__COFFEE_ALL__');

  // Outlet Alias Master state
  const [aliasDraft, setAliasDraft] = useState<Record<string, string>>({});
  const [aliasSearch, setAliasSearch] = useState<string>('');
  const [aliasSavedMsg, setAliasSavedMsg] = useState<string>('');
  const [fetchError, setFetchError] = useState<string>('');

  const loadData = (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setFetchError('');
    fetch(`/api/analytics/data-xlsx${force ? '?refresh=true' : ''}`)
      .then(async (res) => {
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
        }
        return res.json();
      })
      .then((json: DataXlsxResponse) => {
        setData(json);
        setAliasDraft(json.aliases || {});
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Network error';
        setFetchError(`Failed to load DATA.xlsx (${msg}). If the server is starting up or deploying on Render, wait a few seconds and click Retry.`);
      })
      .finally(() => {
        setLoading(false);
        setRefreshing(false);
      });
  };

  useEffect(() => {
    loadData(false);
  }, []);

  // Filtered items for dropdown
  const availableItems = useMemo(() => {
    if (!data) return [];
    const q = itemSearch.trim().toLowerCase();
    return data.items.filter((it) => {
      if (coreMenuOnly && !isCoreMenuItem(it)) return false;
      if (coreCategory !== '__ALL__' && !getCoreMenuCategories(it).includes(coreCategory as CoreMenuCategory)) {
        return false;
      }
      return q ? it.toLowerCase().includes(q) : true;
    });
  }, [data, itemSearch, coreMenuOnly, coreCategory]);

  // Filtered records for main Analysis tab
  const filteredRecords = useMemo(() => {
    if (!data) return [];
    const oq = outletSearch.trim().toLowerCase();
    const iq = itemSearch.trim().toLowerCase();
    return data.records.filter((r) => {
      if (coreMenuOnly && !isCoreMenuItem(r.item)) return false;
      if (coreCategory !== '__ALL__' && !getCoreMenuCategories(r.item).includes(coreCategory as CoreMenuCategory)) {
        return false;
      }
      if (selectedItem !== '__ALL__' && r.item !== selectedItem) return false;
      if (selectedOutlet !== '__ALL__' && r.outlet !== selectedOutlet) return false;
      if (selectedPeriod !== '__ALL__' && r.period !== selectedPeriod) return false;
      if (oq && !r.outlet.toLowerCase().includes(oq) && !r.outlet_raw.toLowerCase().includes(oq)) return false;
      if (iq && !r.item.toLowerCase().includes(iq)) return false;
      return true;
    });
  }, [data, selectedItem, selectedOutlet, selectedPeriod, outletSearch, itemSearch, coreMenuOnly, coreCategory]);

  // Distinct periods present in filteredRecords (for period mismatch warning)
  const activePeriodsInView = useMemo(() => {
    const s = new Set<string>();
    for (const r of filteredRecords) s.add(r.period);
    return Array.from(s);
  }, [filteredRecords]);

  // Aggregate by Outlet for All Outlets / Individual Outlet summary table
  const outletAggRows = useMemo(() => {
    const map = new Map<
      string,
      {
        outlet: string;
        purchaseQty: number;
        hasPQty: boolean;
        purchaseAmt: number;
        hasPAmt: boolean;
        salesQty: number;
        hasSQty: boolean;
        salesAmt: number;
        hasSAmt: boolean;
        unit: string;
        sheets: Set<string>;
        periods: Set<string>;
      }
    >();

    for (const r of filteredRecords) {
      const cur = map.get(r.outlet) || {
        outlet: r.outlet,
        purchaseQty: 0,
        hasPQty: false,
        purchaseAmt: 0,
        hasPAmt: false,
        salesQty: 0,
        hasSQty: false,
        salesAmt: 0,
        hasSAmt: false,
        unit: r.purchase_unit || r.sales_unit || '',
        sheets: new Set<string>(),
        periods: new Set<string>(),
      };
      if (r.purchase_qty !== null) {
        cur.purchaseQty += r.purchase_qty;
        cur.hasPQty = true;
      }
      if (r.purchase_amount !== null) {
        cur.purchaseAmt += r.purchase_amount;
        cur.hasPAmt = true;
      }
      if (r.sales_qty !== null) {
        cur.salesQty += r.sales_qty;
        cur.hasSQty = true;
      }
      if (r.sales_amount !== null) {
        cur.salesAmt += r.sales_amount;
        cur.hasSAmt = true;
      }
      cur.sheets.add(r.sheet);
      cur.periods.add(r.period);
      map.set(r.outlet, cur);
    }

    return Array.from(map.values())
      .map((x) => {
        const diffQty = x.hasPQty && x.hasSQty ? x.purchaseQty - x.salesQty : null;
        const rmPct =
          x.hasPAmt && x.hasSAmt && x.salesAmt > 0
            ? (x.purchaseAmt * 100) / x.salesAmt
            : null;
        return {
          ...x,
          diffQty,
          rmPct,
          sheetsList: Array.from(x.sheets).join(', '),
          periodsCount: x.periods.size,
        };
      })
      .sort((a, b) => a.outlet.localeCompare(b.outlet));
  }, [filteredRecords]);

  // Grand Totals (All Outlets RM% = Total Purchase Amount * 100 / Total Sales Amount)
  const totals = useMemo(() => {
    let pQty = 0, sQty = 0, pAmt = 0, sAmt = 0;
    let hasPQty = false, hasSQty = false, hasPAmt = false, hasSAmt = false;
    for (const r of outletAggRows) {
      if (r.hasPQty) { pQty += r.purchaseQty; hasPQty = true; }
      if (r.hasSQty) { sQty += r.salesQty; hasSQty = true; }
      if (r.hasPAmt) { pAmt += r.purchaseAmt; hasPAmt = true; }
      if (r.hasSAmt) { sAmt += r.salesAmt; hasSAmt = true; }
    }
    const diffQty = hasPQty && hasSQty ? pQty - sQty : null;
    const rmPct = hasPAmt && hasSAmt && sAmt > 0 ? (pAmt * 100) / sAmt : null;
    return { pQty, sQty, pAmt, sAmt, diffQty, rmPct, hasPQty, hasSQty, hasPAmt, hasSAmt };
  }, [outletAggRows]);

  // Fries Report filtered rows
  const filteredFriesRows = useMemo(() => {
    if (!data) return [];
    const oq = outletSearch.trim().toLowerCase();
    return data.fries_rows.filter((r) => {
      if (selectedOutlet !== '__ALL__' && r.outlet !== selectedOutlet) return false;
      if (selectedPeriod !== '__ALL__' && r.period !== selectedPeriod) return false;
      if (oq && !r.outlet.toLowerCase().includes(oq)) return false;
      return true;
    });
  }, [data, selectedOutlet, selectedPeriod, outletSearch]);

  // Coffee & Chocolate filtered rows
  const coffeeRecords = useMemo(() => {
    if (!data) return [];
    const oq = outletSearch.trim().toLowerCase();
    return data.records.filter((r) => {
      if (r.sheet !== 'COFFEE %') return false;
      if (coffeeFilter === '__COFFEE_ALL__' && r.category !== 'Coffee') return false;
      if (coffeeFilter === '__CHOC_ALL__' && r.category !== 'Chocolate') return false;
      if (
        coffeeFilter !== '__COFFEE_ALL__' &&
        coffeeFilter !== '__CHOC_ALL__' &&
        r.item !== coffeeFilter
      ) {
        return false;
      }
      if (selectedOutlet !== '__ALL__' && r.outlet !== selectedOutlet) return false;
      if (selectedPeriod !== '__ALL__' && r.period !== selectedPeriod) return false;
      if (oq && !r.outlet.toLowerCase().includes(oq)) return false;
      return true;
    });
  }, [data, coffeeFilter, selectedOutlet, selectedPeriod, outletSearch]);

  const coffeeVariants = useMemo(() => {
    if (!data) return [];
    return Array.from(
      new Set(data.records.filter((r) => r.sheet === 'COFFEE %').map((r) => r.item))
    ).sort();
  }, [data]);

  const handleExport = (reportType: 'records' | 'fries') => {
    const params = new URLSearchParams({
      report_type: reportType,
      item: selectedItem,
      outlet: selectedOutlet,
      period: selectedPeriod,
    });
    window.open(`/api/analytics/data-xlsx/export?${params.toString()}`, '_blank');
  };

  const handleSaveAliases = () => {
    fetch('/api/analytics/data-xlsx/aliases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aliases: aliasDraft }),
    })
      .then((res) => res.json())
      .then(() => {
        setAliasSavedMsg('Aliases saved and DATA.xlsx reloaded.');
        loadData(true);
        setTimeout(() => setAliasSavedMsg(''), 3000);
      });
  };

  if (loading) {
    return (
      <div className="p-8 text-center text-slate-500 text-sm">
        Loading <code className="font-mono">DATA.xlsx</code> sheets and calculations...
      </div>
    );
  }

  if (!data || data.error) {
    return (
      <div className="p-8 max-w-4xl mx-auto">
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-5 text-rose-800 text-sm flex items-center justify-between gap-4">
          <span>{data?.error || fetchError || 'Failed to load DATA.xlsx'}</span>
          <button
            type="button"
            onClick={() => loadData(true)}
            className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-5 space-y-4">
      {/* Compact TallyPrime-style Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-slate-900 text-white">
              DATA.xlsx Live
            </span>
            <span className="text-xs text-slate-500">
              {data.sheets.length} sheets &bull; {data.outlets.length} outlets &bull; {data.items.length} items
            </span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 mt-1 flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-blue-600" />
            <span>Purchase &amp; Sales Analysis</span>
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh DATA.xlsx'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport(activeTab === 'fries' ? 'fries' : 'records')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 bg-white border border-slate-200 rounded-xl p-1.5 shadow-xs">
        {[
          { id: 'analysis', label: 'Purchase, Sales & RM%', icon: FileSpreadsheet },
          { id: 'fries', label: `Fries Report (${data.fries_rows.length})`, icon: Scale },
          { id: 'coffee', label: 'Coffee & Chocolate Report', icon: Coffee },
          { id: 'aliases', label: 'Outlet Alias Master', icon: Tag },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as ViewTab)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                active
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Global Filters Bar */}
      {activeTab !== 'aliases' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {activeTab === 'analysis' && (
            <>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
                  <Tag className="w-3 h-3 text-indigo-600" /> Core Category
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={coreCategory}
                    onChange={(e) => {
                      setCoreCategory(e.target.value);
                      setSelectedItem('__ALL__');
                    }}
                    className="w-full px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="__ALL__">{coreMenuOnly ? 'All 7 Core Categories' : 'All Categories'}</option>
                    {CORE_MENU_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                  <label
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-1.5 rounded-lg cursor-pointer select-none whitespace-nowrap"
                    title="Show only Cold Coffee, Cold Chocolate, Burger, Sandwich, Pizza, French Fries & Garlic Bread (with combos)"
                  >
                    <input
                      type="checkbox"
                      checked={coreMenuOnly}
                      onChange={(e) => {
                        setCoreMenuOnly(e.target.checked);
                        setSelectedItem('__ALL__');
                      }}
                      className="rounded border-blue-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Core 7</span>
                  </label>
                </div>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
                  <Package className="w-3 h-3 text-blue-600" /> Select Food Item
                </label>
                <select
                  value={selectedItem}
                  onChange={(e) => setSelectedItem(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="__ALL__">All Food Items ({availableItems.length})</option>
                  {availableItems.map((it) => (
                    <option key={it} value={it}>{it}</option>
                  ))}
                </select>
              </div>
            </>
          )}

          {activeTab === 'coffee' && (
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
                <Coffee className="w-3 h-3 text-amber-600" /> Coffee / Chocolate Variant
              </label>
              <select
                value={coffeeFilter}
                onChange={(e) => setCoffeeFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="__COFFEE_ALL__">Coffee (Combined Category)</option>
                <option value="__CHOC_ALL__">Chocolate (Combined Category)</option>
                {coffeeVariants.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
              <Store className="w-3 h-3 text-emerald-600" /> Select Outlet
            </label>
            <select
              value={selectedOutlet}
              onChange={(e) => setSelectedOutlet(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="__ALL__">All Outlets ({data.outlets.length})</option>
              {data.outlets.map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
              <Calendar className="w-3 h-3 text-indigo-600" /> Reporting Period
            </label>
            <select
              value={selectedPeriod}
              onChange={(e) => setSelectedPeriod(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="__ALL__">All Periods ({data.periods.length})</option>
              {data.periods.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
              <Search className="w-3 h-3 text-slate-500" /> Search Outlet
            </label>
            <input
              type="text"
              value={outletSearch}
              onChange={(e) => setOutletSearch(e.target.value)}
              placeholder="e.g. Adajan, Gotri, Karjan..."
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {activeTab === 'analysis' && (
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
                <Search className="w-3 h-3 text-slate-500" /> Search Food Item
              </label>
              <input
                type="text"
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                placeholder="e.g. Burger, Fries, Coffee..."
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}
        </div>
      )}

      {/* Period Mismatch Warning */}
      {activeTab === 'analysis' && selectedPeriod === '__ALL__' && activePeriodsInView.length > 1 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-center gap-2.5 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
          <span>
            <strong>Multiple reporting periods active ({activePeriodsInView.length} periods):</strong> Select a specific <em>Reporting Period</em> above to avoid combining data across different date ranges.
          </span>
        </div>
      )}

      {/* TAB 1: Purchase, Sales, Difference, RM% */}
      {activeTab === 'analysis' && (
        <>
          {/* Compact Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Total Purchase Qty</div>
              <div className="text-lg font-bold text-amber-700 mt-0.5 tabular-nums">
                {totals.hasPQty ? fmtNum(totals.pQty) : 'Data not available'}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Total Purchase Amt</div>
              <div className="text-lg font-bold text-amber-800 mt-0.5 tabular-nums">
                {totals.hasPAmt ? fmtCurrency(totals.pAmt) : 'Data not available'}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Total Sales Qty</div>
              <div className="text-lg font-bold text-emerald-700 mt-0.5 tabular-nums">
                {totals.hasSQty ? fmtNum(totals.sQty) : 'Data not available'}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Total Sales Amt</div>
              <div className="text-lg font-bold text-emerald-800 mt-0.5 tabular-nums">
                {totals.hasSAmt ? fmtCurrency(totals.sAmt) : 'Data not available'}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Difference (P − S)</div>
              <div className={`text-lg font-bold mt-0.5 tabular-nums ${
                totals.diffQty === null ? 'text-slate-400' : totals.diffQty >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}>
                {totals.diffQty === null ? 'N/A' : fmtNum(totals.diffQty)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Overall RM%</div>
              <div className="text-lg font-bold text-blue-700 mt-0.5 tabular-nums">
                {totals.rmPct !== null ? `${totals.rmPct.toFixed(2)}%` : 'N/A'}
              </div>
              <div className="text-[10px] text-slate-400">Total Purch × 100 / Total Sales</div>
            </div>
          </div>

          {/* Outlet-wise Report Table */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Outlet-Wise Report &bull; {selectedItem === '__ALL__' ? 'All Items' : selectedItem} ({outletAggRows.length} outlets)
              </span>
              <span className="text-[11px] text-slate-500">Click an outlet row to drill down</span>
            </div>
            <div className="overflow-x-auto max-h-[500px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 font-bold uppercase text-[10px] text-slate-600 z-10">
                  <tr>
                    <th className="py-2.5 px-3">Outlet Name</th>
                    <th className="py-2.5 px-3">Source Sheet(s)</th>
                    <th className="py-2.5 px-3 text-right">Purchase Qty</th>
                    <th className="py-2.5 px-3 text-right">Purchase Amt</th>
                    <th className="py-2.5 px-3 text-right">Sales Qty</th>
                    <th className="py-2.5 px-3 text-right">Sales Amt</th>
                    <th className="py-2.5 px-3 text-right">Diff (P − S)</th>
                    <th className="py-2.5 px-3 text-right">RM %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {outletAggRows.map((row) => (
                    <tr
                      key={row.outlet}
                      onClick={() => setSelectedOutlet(row.outlet)}
                      className="hover:bg-blue-50/40 cursor-pointer"
                    >
                      <td className="py-2 px-3 font-semibold text-blue-700 hover:underline whitespace-nowrap">
                        {row.outlet}
                      </td>
                      <td className="py-2 px-3 text-slate-500">{row.sheetsList}</td>
                      <td className="py-2 px-3 text-right font-mono font-semibold text-amber-700">
                        {row.hasPQty ? fmtNum(row.purchaseQty, row.unit) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-amber-800">
                        {row.hasPAmt ? fmtCurrency(row.purchaseAmt) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold text-emerald-700">
                        {row.hasSQty ? fmtNum(row.salesQty, row.unit) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-emerald-800">
                        {row.hasSAmt ? fmtCurrency(row.salesAmt) : '—'}
                      </td>
                      <td className={`py-2 px-3 text-right font-mono font-bold ${
                        row.diffQty === null ? 'text-slate-400' : row.diffQty >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}>
                        {row.diffQty === null ? '—' : fmtNum(row.diffQty)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">
                        {row.rmPct !== null ? `${row.rmPct.toFixed(2)}%` : 'N/A'}
                      </td>
                    </tr>
                  ))}
                  {outletAggRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-400">
                        Data not available for the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
                {outletAggRows.length > 0 && (
                  <tfoot className="sticky bottom-0 bg-slate-900 text-white font-bold text-xs z-10">
                    <tr>
                      <td colSpan={2} className="py-2.5 px-3">Grand Total ({outletAggRows.length} outlets)</td>
                      <td className="py-2.5 px-3 text-right font-mono text-amber-300">
                        {totals.hasPQty ? fmtNum(totals.pQty) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-amber-200">
                        {totals.hasPAmt ? fmtCurrency(totals.pAmt) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-300">
                        {totals.hasSQty ? fmtNum(totals.sQty) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-200">
                        {totals.hasSAmt ? fmtCurrency(totals.sAmt) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {totals.diffQty !== null ? fmtNum(totals.diffQty) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-blue-300">
                        {totals.rmPct !== null ? `${totals.rmPct.toFixed(2)}%` : 'N/A'}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          {/* Period-by-Period / Item-Wise Detail Breakdown */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-700">
              Detailed Period &amp; Sheet Breakdown ({filteredRecords.length} rows)
            </div>
            <div className="overflow-x-auto max-h-[380px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 font-bold uppercase text-[10px] text-slate-600 z-10">
                  <tr>
                    <th className="py-2 px-3">Sheet</th>
                    <th className="py-2 px-3">Period</th>
                    <th className="py-2 px-3">Item</th>
                    <th className="py-2 px-3">Outlet</th>
                    <th className="py-2 px-3 text-right">Purch Qty</th>
                    <th className="py-2 px-3 text-right">Purch Amt</th>
                    <th className="py-2 px-3 text-right">Sales Qty</th>
                    <th className="py-2 px-3 text-right">Sales Amt</th>
                    <th className="py-2 px-3 text-right">Diff (P − S)</th>
                    <th className="py-2 px-3 text-right">RM%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRecords.slice(0, 300).map((r, i) => (
                    <tr key={`${r.sheet}-${r.period}-${r.outlet}-${r.item}-${i}`} className="hover:bg-slate-50">
                      <td className="py-2 px-3 text-slate-500">{r.sheet}</td>
                      <td className="py-2 px-3 text-slate-600">{r.period}</td>
                      <td className="py-2 px-3 font-semibold text-slate-800">{r.item}</td>
                      <td className="py-2 px-3 font-medium text-blue-700">{r.outlet}</td>
                      <td className="py-2 px-3 text-right font-mono text-amber-700">
                        {r.purchase_qty !== null ? fmtNum(r.purchase_qty) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-amber-800">
                        {fmtCurrency(r.purchase_amount)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-emerald-700">
                        {r.sales_qty !== null ? fmtNum(r.sales_qty) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-emerald-800">
                        {fmtCurrency(r.sales_amount)}
                      </td>
                      <td className={`py-2 px-3 text-right font-mono font-bold ${
                        r.diff_qty === null ? 'text-slate-400' : r.diff_qty >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}>
                        {r.diff_qty !== null ? fmtNum(r.diff_qty) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold">
                        {r.rm_pct !== null ? `${r.rm_pct.toFixed(2)}%` : 'N/A'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* TAB 2: FRIES REPORT */}
      {activeTab === 'fries' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          <div className="px-4 py-3 bg-amber-50/70 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">FRIES REPORT (Sheet: FRIES REPORT)</h2>
              <p className="text-xs text-slate-600">
                1 Pack = 2.5 kg (2,500g) &bull; 25 Possible Plates / Pack (100g actual / plate) &bull; Diff = Possible Plates − Sales Plates
              </p>
            </div>
            <span className="text-xs font-bold text-amber-800">Showing {filteredFriesRows.length} rows</span>
          </div>
          <div className="overflow-x-auto max-h-[560px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 font-bold uppercase text-[10px] text-slate-600 z-10">
                <tr>
                  <th className="py-2.5 px-3">Period</th>
                  <th className="py-2.5 px-3">Outlet</th>
                  <th className="py-2.5 px-3 text-right">Packs</th>
                  <th className="py-2.5 px-3 text-right">Pack Kg</th>
                  <th className="py-2.5 px-3 text-right">Total Kg</th>
                  <th className="py-2.5 px-3 text-right">Possible Plates</th>
                  <th className="py-2.5 px-3 text-right">Fries Sales</th>
                  <th className="py-2.5 px-3 text-right">Diff (Plates)</th>
                  <th className="py-2.5 px-3 text-right">Stock Balance (g)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredFriesRows.map((r, i) => (
                  <tr key={`${r.period}-${r.outlet}-${i}`} className="hover:bg-amber-50/30">
                    <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{r.period}</td>
                    <td className="py-2 px-3 font-semibold text-blue-700 whitespace-nowrap">{r.outlet}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-amber-800">{fmtNum(r.packs_purchased)}</td>
                    <td className="py-2 px-3 text-right font-mono text-slate-600">{r.pack_size_kg} kg</td>
                    <td className="py-2 px-3 text-right font-mono text-slate-800">{r.total_kg !== null ? `${r.total_kg} kg` : '—'}</td>
                    <td className="py-2 px-3 text-right font-mono font-semibold text-indigo-700">{fmtNum(r.possible_plates)}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">{fmtNum(r.sales_plates)}</td>
                    <td className={`py-2 px-3 text-right font-mono font-bold ${
                      r.diff_plates === null ? 'text-slate-400' : r.diff_plates >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}>
                      {r.diff_plates !== null ? fmtNum(r.diff_plates) : '—'}
                    </td>
                    <td className={`py-2 px-3 text-right font-mono font-semibold ${
                      r.stock_grams === null ? 'text-slate-400' : r.stock_grams >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}>
                      {r.stock_grams !== null ? `${fmtNum(r.stock_grams)} g` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: COFFEE & CHOCOLATE REPORT */}
      {activeTab === 'coffee' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Coffee &amp; Chocolate Report (Sheet: COFFEE %)</h2>
              <p className="text-xs text-slate-500">
                Variants are kept separate unless a combined category is selected.
              </p>
            </div>
            <span className="text-xs font-bold text-slate-700">
              Total Glasses: {fmtNum(coffeeRecords.reduce((s, r) => s + (r.sales_qty || 0), 0))}
            </span>
          </div>
          <div className="overflow-x-auto max-h-[560px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 font-bold uppercase text-[10px] text-slate-600 z-10">
                <tr>
                  <th className="py-2.5 px-3">Period</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3">Variant</th>
                  <th className="py-2.5 px-3">Outlet</th>
                  <th className="py-2.5 px-3 text-right">Sales Qty (Glasses)</th>
                  <th className="py-2.5 px-3 text-right">Est. Sales Amt (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {coffeeRecords.map((r, i) => (
                  <tr key={`${r.period}-${r.item}-${r.outlet}-${i}`} className="hover:bg-slate-50">
                    <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{r.period}</td>
                    <td className="py-2 px-3 font-semibold text-slate-700">{r.category}</td>
                    <td className="py-2 px-3 font-bold text-slate-900">{r.item}</td>
                    <td className="py-2 px-3 font-medium text-blue-700">{r.outlet}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">{fmtNum(r.sales_qty)}</td>
                    <td className="py-2 px-3 text-right font-mono text-emerald-800">{fmtCurrency(r.sales_amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: OUTLET ALIAS MASTER */}
      {activeTab === 'aliases' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Outlet Alias Master</h2>
              <p className="text-xs text-slate-500">
                Review how raw Excel outlet names normalize and override any alias mapping manually.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={aliasSearch}
                onChange={(e) => setAliasSearch(e.target.value)}
                placeholder="Search raw or canonical outlet..."
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={handleSaveAliases}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Aliases</span>
              </button>
            </div>
          </div>
          {aliasSavedMsg && (
            <div className="px-4 py-2 bg-emerald-50 text-emerald-800 text-xs font-semibold border-b border-emerald-200">
              {aliasSavedMsg}
            </div>
          )}
          <div className="overflow-x-auto max-h-[540px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 font-bold uppercase text-[10px] text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Raw Excel Outlet Name</th>
                  <th className="py-2.5 px-4">Current Normalized Outlet</th>
                  <th className="py-2.5 px-4">Custom Alias Override</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.outlet_raw_map
                  .filter((e) => {
                    const q = aliasSearch.trim().toLowerCase();
                    return !q || e.raw.toLowerCase().includes(q) || e.normalized.toLowerCase().includes(q);
                  })
                  .map((e) => {
                    const key = e.raw.toLowerCase().trim();
                    return (
                      <tr key={e.raw} className="hover:bg-slate-50">
                        <td className="py-2 px-4 font-mono text-slate-700">{e.raw}</td>
                        <td className="py-2 px-4 font-semibold text-blue-700">{e.normalized}</td>
                        <td className="py-2 px-4">
                          <input
                            type="text"
                            value={aliasDraft[key] ?? ''}
                            onChange={(ev) =>
                              setAliasDraft((prev) => ({ ...prev, [key]: ev.target.value }))
                            }
                            placeholder={e.normalized}
                            className="w-64 px-2.5 py-1 text-xs border border-slate-300 rounded-md"
                          />
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
