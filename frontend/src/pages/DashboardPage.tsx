import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Factory,
  Store,
  Zap,
  RefreshCw,
  Package,
  IndianRupee,
  Utensils,
  Percent,
  ArrowRight,
  Search,
  Download,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
} from 'recharts';
import {
  FactoryFranchiseData,
  fetchFactoryFranchiseData,
  syncFactoryFranchiseData,
} from '../api';
import { fuzzyMatch } from '../utils/fuzzySearch';
import { DEFAULT_RECIPE_BOM, findMatchingRecipe } from '../utils/recipeBom';

interface DashboardPageProps {
  onSelectOutlet?: (outletId: number) => void;
  onNavigate: (page: string) => void;
}

const fmtNum = (n: number | null | undefined) =>
  n === null || n === undefined
    ? '—'
    : Number.isInteger(n)
    ? n.toLocaleString()
    : n.toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtCurr = (n: number | null | undefined) =>
  n === null || n === undefined
    ? '₹0'
    : `₹${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
  const [data, setData] = useState<FactoryFranchiseData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  // Global Dashboard Filters
  const [selectedFranchise, setSelectedFranchise] = useState<string>('__ALL__');
  const [selectedOutlet, setSelectedOutlet] = useState<string>('__ALL__');
  const [selectedPeriod, setSelectedPeriod] = useState<string>('__ALL__');
  const [selectedCategory, setSelectedCategory] = useState<string>('__ALL__');
  const [searchText, setSearchText] = useState<string>('');

  useEffect(() => {
    setLoading(true);
    fetchFactoryFranchiseData()
      .then((res) => setData(res))
      .catch((e) => setError(e.message || 'Failed to load dashboard'))
      .finally(() => setLoading(false));
  }, []);

  const handleOneClickSync = async () => {
    setSyncing(true);
    setError('');
    try {
      const res = await syncFactoryFranchiseData(false);
      setData(res);
    } catch (e: any) {
      setError(e.message || 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const availableOutlets = useMemo(() => {
    if (!data) return [];
    if (selectedFranchise === '__ALL__') return data.outlets;
    return Array.from(
      new Set(
        [...data.factory_sales, ...data.franchise_sales]
          .filter((r) => (r.franchise || 'Other / Direct') === selectedFranchise)
          .map((r) => r.outlet)
      )
    ).sort();
  }, [data, selectedFranchise]);

  const allRawMaterialOptions = useMemo(() => {
    const set = new Map<string, string>();
    for (const r of data?.factory_sales || []) {
      const m = (r.raw_material || '').trim();
      if (m && !set.has(m.toLowerCase())) set.set(m.toLowerCase(), m);
    }
    for (const rec of DEFAULT_RECIPE_BOM) {
      for (const ing of rec.ingredients) {
        const m = (ing.name || '').trim();
        if (m && !set.has(m.toLowerCase())) set.set(m.toLowerCase(), m);
      }
    }
    for (const cr of data?.custom_recipes || []) {
      for (const ing of cr.ingredients) {
        const m = (ing.name || '').trim();
        if (m && !set.has(m.toLowerCase())) set.set(m.toLowerCase(), m);
      }
    }
    return Array.from(set.values()).sort((a, b) => a.localeCompare(b));
  }, [data?.factory_sales, data?.custom_recipes]);

  const filteredFactory = useMemo(() => {
    const rows = data?.factory_sales || [];
    return rows.filter((r) => {
      if (selectedFranchise !== '__ALL__' && (r.franchise || 'Other / Direct') !== selectedFranchise) return false;
      if (selectedOutlet !== '__ALL__' && r.outlet !== selectedOutlet) return false;
      if (selectedPeriod !== '__ALL__' && r.period !== selectedPeriod) return false;
      if (selectedCategory !== '__ALL__') {
        const sel = selectedCategory.toLowerCase();
        if (r.raw_material.toLowerCase() !== sel && r.category.toLowerCase() !== sel && !r.raw_material.toLowerCase().includes(sel)) {
          return false;
        }
      }
      if (searchText.trim()) {
        const q = searchText.trim();
        if (
          !fuzzyMatch(q, r.outlet) &&
          !fuzzyMatch(q, r.franchise || '') &&
          !fuzzyMatch(q, r.raw_material) &&
          !fuzzyMatch(q, r.category)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [data, selectedFranchise, selectedOutlet, selectedPeriod, selectedCategory, searchText]);

  const filteredFranchise = useMemo(() => {
    const rows = data?.franchise_sales || [];
    return rows.filter((r) => {
      if (selectedFranchise !== '__ALL__' && (r.franchise || 'Other / Direct') !== selectedFranchise) return false;
      if (selectedOutlet !== '__ALL__' && r.outlet !== selectedOutlet) return false;
      if (selectedPeriod !== '__ALL__' && r.period !== selectedPeriod) return false;
      if (selectedCategory !== '__ALL__') {
        const sel = selectedCategory.toLowerCase();
        const rec = findMatchingRecipe(r.food_item, DEFAULT_RECIPE_BOM);
        const usesMaterial = rec ? rec.ingredients.some((i) => i.name.toLowerCase().includes(sel)) : false;
        if (!usesMaterial && r.category.toLowerCase() !== sel && !r.food_item.toLowerCase().includes(sel)) {
          return false;
        }
      }
      if (searchText.trim()) {
        const q = searchText.trim();
        if (
          !fuzzyMatch(q, r.outlet) &&
          !fuzzyMatch(q, r.food_item) &&
          !fuzzyMatch(q, r.category)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [data, selectedOutlet, selectedPeriod, selectedCategory, searchText]);

  // Combined KPIs (Factory + Franchise)
  const kpis = useMemo(() => {
    const factoryQty = filteredFactory.reduce((s, r) => s + (r.qty || 0), 0);
    const factoryPacks = filteredFactory.reduce((s, r) => s + (r.packs || 0), 0);
    const factoryAmt = filteredFactory.reduce((s, r) => s + (r.amount || 0), 0);
    const franchiseQty = filteredFranchise.reduce((s, r) => s + (r.total_qty || 0), 0);
    const franchiseAmt = filteredFranchise.reduce((s, r) => s + (r.sales_amount || 0), 0);
    const rmPct = franchiseAmt > 0 ? (factoryAmt * 100) / franchiseAmt : 0;
    const netMargin = franchiseAmt - factoryAmt;
    const activeFranchises = new Set([
      ...filteredFactory.map((r) => r.outlet),
      ...filteredFranchise.map((r) => r.outlet),
    ]).size;
    const distinctMaterials = new Set(filteredFactory.map((r) => r.raw_material)).size;

    return {
      factoryQty,
      factoryPacks,
      factoryAmt,
      franchiseQty,
      franchiseAmt,
      rmPct,
      netMargin,
      activeFranchises,
      distinctMaterials,
    };
  }, [filteredFactory, filteredFranchise]);

  // Raw Material Watchlist: Factory Side vs Franchise Side by Category / Material
  const materialWatchlist = useMemo(() => {
    const map = new Map<
      string,
      {
        category: string;
        factoryQty: number;
        factoryPacks: number;
        factoryAmt: number;
        factoryOutlets: Set<string>;
        franchiseQty: number;
        franchiseAmt: number;
        franchiseOutlets: Set<string>;
      }
    >();

    for (const r of filteredFactory) {
      const cat = r.category || 'General';
      const cur = map.get(cat) || {
        category: cat,
        factoryQty: 0,
        factoryPacks: 0,
        factoryAmt: 0,
        factoryOutlets: new Set<string>(),
        franchiseQty: 0,
        franchiseAmt: 0,
        franchiseOutlets: new Set<string>(),
      };
      cur.factoryQty += r.qty || 0;
      cur.factoryPacks += r.packs || 0;
      cur.factoryAmt += r.amount || 0;
      cur.factoryOutlets.add(r.outlet);
      map.set(cat, cur);
    }

    for (const r of filteredFranchise) {
      const cat = r.category || 'General';
      const cur = map.get(cat) || {
        category: cat,
        factoryQty: 0,
        factoryPacks: 0,
        factoryAmt: 0,
        factoryOutlets: new Set<string>(),
        franchiseQty: 0,
        franchiseAmt: 0,
        franchiseOutlets: new Set<string>(),
      };
      cur.franchiseQty += r.total_qty || 0;
      cur.franchiseAmt += r.sales_amount || 0;
      cur.franchiseOutlets.add(r.outlet);
      map.set(cat, cur);
    }

    return Array.from(map.values())
      .map((row) => ({
        ...row,
        rmPct: row.franchiseAmt > 0 ? (row.factoryAmt * 100) / row.franchiseAmt : null,
      }))
      .sort((a, b) => b.franchiseAmt + b.factoryAmt - (a.franchiseAmt + a.factoryAmt));
  }, [filteredFactory, filteredFranchise]);

  // Top Raw Materials Sold by Factory (Chart)
  const topFactoryMaterials = useMemo(() => {
    const map = new Map<string, { name: string; amount: number; qty: number }>();
    for (const r of filteredFactory) {
      const cur = map.get(r.raw_material) || { name: r.raw_material, amount: 0, qty: 0 };
      cur.amount += r.amount || 0;
      cur.qty += r.qty || 0;
      map.set(r.raw_material, cur);
    }
    return Array.from(map.values())
      .sort((a, b) => b.amount - a.amount || b.qty - a.qty)
      .slice(0, 8);
  }, [filteredFactory]);

  // Franchise-by-Franchise Master Comparison (Factory Purchase vs Franchise Sales)
  const franchiseComparison = useMemo(() => {
    const map = new Map<
      string,
      {
        outlet: string;
        factoryQty: number;
        factoryAmt: number;
        franchiseQty: number;
        franchiseAmt: number;
      }
    >();
    for (const r of filteredFactory) {
      const cur = map.get(r.outlet) || {
        outlet: r.outlet,
        factoryQty: 0,
        factoryAmt: 0,
        franchiseQty: 0,
        franchiseAmt: 0,
      };
      cur.factoryQty += r.qty || 0;
      cur.factoryAmt += r.amount || 0;
      map.set(r.outlet, cur);
    }
    for (const r of filteredFranchise) {
      const cur = map.get(r.outlet) || {
        outlet: r.outlet,
        factoryQty: 0,
        factoryAmt: 0,
        franchiseQty: 0,
        franchiseAmt: 0,
      };
      cur.franchiseQty += r.total_qty || 0;
      cur.franchiseAmt += r.sales_amount || 0;
      map.set(r.outlet, cur);
    }
    return Array.from(map.values())
      .map((row) => ({
        ...row,
        margin: row.franchiseAmt - row.factoryAmt,
        rmPct: row.franchiseAmt > 0 ? (row.factoryAmt * 100) / row.franchiseAmt : null,
      }))
      .sort((a, b) => b.franchiseAmt - a.franchiseAmt || b.factoryAmt - a.factoryAmt);
  }, [filteredFactory, filteredFranchise]);

  const topOutletChartData = useMemo(
    () =>
      franchiseComparison.slice(0, 10).map((o) => ({
        outlet: o.outlet.length > 14 ? `${o.outlet.slice(0, 13)}…` : o.outlet,
        'Factory RM Sold (₹)': Math.round(o.factoryAmt),
        'Franchise Food Sales (₹)': Math.round(o.franchiseAmt),
      })),
    [franchiseComparison]
  );

  const hasData = Boolean(
    data && (data.factory_sales.length > 0 || data.franchise_sales.length > 0)
  );

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Hero Control Bar */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-2xl p-6 text-white shadow-lg flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-indigo-300 text-xs font-bold uppercase tracking-wider">
            <LayoutDashboard className="w-4 h-4" />
            <span>Master Control Center — Factory &amp; Franchise</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight mt-1">
            Factory &amp; Franchise Sales &amp; Purchase Dashboard
          </h1>
          <p className="text-slate-300 text-xs sm:text-sm mt-1">
            Live visibility of raw materials sold by Factory to Franchises and food items made &amp; sold by Franchises.
            {data?.last_synced_at && (
              <span className="ml-2 text-emerald-400 font-semibold">
                Synced: {data.last_synced_at}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleOneClickSync}
            disabled={syncing}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-500 to-indigo-500 text-white font-semibold text-sm shadow-lg shadow-blue-500/30 hover:from-blue-600 hover:to-indigo-600 disabled:opacity-60 transition-all cursor-pointer"
          >
            {syncing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
            <span>{syncing ? 'Syncing...' : '1-Click Get Sales & Purchase'}</span>
          </button>

          <button
            onClick={() => onNavigate('factory_page')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold text-sm transition-all cursor-pointer"
          >
            <Factory className="w-4 h-4 text-indigo-300" />
            <span>Factory Page</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => onNavigate('franchise_page')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold text-sm transition-all cursor-pointer"
          >
            <Store className="w-4 h-4 text-emerald-300" />
            <span>Franchise Page</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          {hasData && (
            <a
              href="/api/factory-franchise/export?scope=all"
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm transition-all"
            >
              <Download className="w-4 h-4" />
              <span>Export All</span>
            </a>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-xl text-sm">
          {error}
        </div>
      )}

      {/* Empty State */}
      {!loading && !hasData && (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto">
            <Zap className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-slate-800">
            Click once to load Factory &amp; Franchise Sales &amp; Purchase data
          </h2>
          <p className="text-sm text-slate-500 max-w-lg mx-auto">
            The dashboard will immediately display Factory raw material dispatches, Franchise food sales, RM%, and margins across all outlets.
          </p>
          <button
            onClick={handleOneClickSync}
            disabled={syncing}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700 shadow-md cursor-pointer"
          >
            <Zap className="w-4 h-4" />
            <span>{syncing ? 'Loading...' : '1-Click Get Sales & Purchase'}</span>
          </button>
        </div>
      )}

      {hasData && data && (
        <>
          {/* Global Filters */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Filter Both Factory &amp; Franchise
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search outlet, material, food..."
                  className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <select
                value={selectedFranchise}
                onChange={(e) => {
                  setSelectedFranchise(e.target.value);
                  setSelectedOutlet('__ALL__');
                }}
                className="px-3 py-1.5 text-sm font-semibold border border-indigo-200 rounded-xl bg-indigo-50/60 text-indigo-900"
              >
                <option value="__ALL__">All Franchises ({(data.franchises || []).length})</option>
                {(data.franchises || []).map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </select>

              <select
                value={selectedOutlet}
                onChange={(e) => setSelectedOutlet(e.target.value)}
                className="px-3 py-1.5 text-sm border border-slate-200 rounded-xl bg-white"
              >
                <option value="__ALL__">All Outlets ({availableOutlets.length})</option>
                {availableOutlets.map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </select>

              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="px-3 py-1.5 text-sm border border-slate-200 rounded-xl bg-white max-w-[210px]"
              >
                <option value="__ALL__">All Raw Materials ({allRawMaterialOptions.length})</option>
                {allRawMaterialOptions.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>

              <select
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                className="px-3 py-1.5 text-sm border border-slate-200 rounded-xl bg-white max-w-[220px]"
              >
                <option value="__ALL__">All Periods</option>
                {data.periods.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Two-Sided KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-indigo-200 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-indigo-600 text-xs font-bold uppercase">
                <span>Factory: RM Qty Sold</span>
                <Package className="w-4 h-4" />
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{fmtNum(kpis.factoryQty)}</div>
              <div className="text-xs text-slate-500 mt-0.5">
                Packs: {fmtNum(kpis.factoryPacks)} • {kpis.distinctMaterials} materials
              </div>
            </div>

            <div className="bg-white border border-indigo-200 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-indigo-600 text-xs font-bold uppercase">
                <span>Factory: RM Value (₹)</span>
                <Factory className="w-4 h-4" />
              </div>
              <div className="text-2xl font-bold text-indigo-700 mt-1.5">{fmtCurr(kpis.factoryAmt)}</div>
              <div className="text-xs text-slate-500 mt-0.5">Sold by Factory to Franchises</div>
            </div>

            <div className="bg-white border border-emerald-200 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-emerald-600 text-xs font-bold uppercase">
                <span>Franchise: Food Sold</span>
                <Utensils className="w-4 h-4" />
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{fmtNum(kpis.franchiseQty)}</div>
              <div className="text-xs text-slate-500 mt-0.5">
                Across {kpis.activeFranchises} franchises
              </div>
            </div>

            <div className="bg-white border border-emerald-200 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-emerald-600 text-xs font-bold uppercase">
                <span>Franchise: Sales (₹)</span>
                <IndianRupee className="w-4 h-4" />
              </div>
              <div className="text-2xl font-bold text-emerald-700 mt-1.5">{fmtCurr(kpis.franchiseAmt)}</div>
              <div className="text-xs text-slate-500 mt-0.5">Total food sales revenue</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-blue-600 text-xs font-bold uppercase">
                <span>RM % &amp; Net Margin</span>
                <Percent className="w-4 h-4" />
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{kpis.rmPct.toFixed(1)}%</div>
              <div className={`text-xs font-semibold mt-0.5 ${kpis.netMargin >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                Margin: {fmtCurr(kpis.netMargin)}
              </div>
            </div>
          </div>

          {/* Charts: Factory Side & Factory vs Franchise Comparison */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Top Raw Materials Sold by Factory</h3>
                  <p className="text-xs text-slate-500">Factory dispatch value (₹) by raw material</p>
                </div>
                <button
                  onClick={() => onNavigate('factory_page')}
                  className="text-xs font-semibold text-indigo-600 hover:underline cursor-pointer"
                >
                  Edit in Factory →
                </button>
              </div>
              <div className="h-72 w-full">
                {topFactoryMaterials.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-slate-400 text-sm">
                    No Factory raw material records for this filter.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={topFactoryMaterials} layout="vertical" margin={{ top: 5, right: 20, left: 40, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
                      <XAxis type="number" tickFormatter={(v) => `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`} />
                      <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={120} />
                      <Tooltip formatter={(v: any) => [fmtCurr(Number(v)), 'Factory Sale']} />
                      <Bar dataKey="amount" fill="#4f46e5" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Factory RM Sold vs Franchise Food Sales</h3>
                  <p className="text-xs text-slate-500">Top 10 Franchises side-by-side (₹)</p>
                </div>
                <button
                  onClick={() => onNavigate('franchise_page')}
                  className="text-xs font-semibold text-emerald-600 hover:underline cursor-pointer"
                >
                  Edit in Franchise →
                </button>
              </div>
              <div className="h-72 w-full">
                {topOutletChartData.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-slate-400 text-sm">
                    No outlet comparison data for this filter.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={topOutletChartData} margin={{ top: 5, right: 20, left: 10, bottom: 25 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                      <XAxis dataKey="outlet" tick={{ fontSize: 10 }} angle={-20} textAnchor="end" height={50} />
                      <YAxis tickFormatter={(v) => `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`} />
                      <Tooltip formatter={(v: any) => fmtCurr(Number(v))} />
                      <Legend />
                      <Bar dataKey="Factory RM Sold (₹)" fill="#6366f1" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Franchise Food Sales (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          </div>

          {/* Raw Material Watchlist: Factory Side vs Franchise Side */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  Raw Material &amp; Category Watchlist (Factory Side ↔ Franchise Side)
                </h3>
                <p className="text-xs text-slate-500">
                  Compare what Factory supplied vs what Franchises made &amp; sold per category
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Category / Material Group</th>
                    <th className="px-4 py-3 text-right">Factory Qty Sold</th>
                    <th className="px-4 py-3 text-right">Factory Packs</th>
                    <th className="px-4 py-3 text-right">Factory Amount (₹)</th>
                    <th className="px-4 py-3 text-right">Franchise Food Sold Qty</th>
                    <th className="px-4 py-3 text-right">Franchise Sales (₹)</th>
                    <th className="px-4 py-3 text-right">RM %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {materialWatchlist.map((row) => (
                    <tr key={row.category} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-semibold text-slate-900">{row.category}</td>
                      <td className="px-4 py-3 text-right font-mono">{fmtNum(row.factoryQty)}</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-500">{fmtNum(row.factoryPacks)}</td>
                      <td className="px-4 py-3 text-right font-semibold text-indigo-700">{fmtCurr(row.factoryAmt)}</td>
                      <td className="px-4 py-3 text-right font-mono">{fmtNum(row.franchiseQty)}</td>
                      <td className="px-4 py-3 text-right font-semibold text-emerald-700">{fmtCurr(row.franchiseAmt)}</td>
                      <td className="px-4 py-3 text-right font-semibold">
                        {row.rmPct !== null ? `${row.rmPct.toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Franchise-by-Franchise Master Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  All Franchises — Factory Purchase vs Franchise Sales
                </h3>
                <p className="text-xs text-slate-500">
                  Click any Franchise row to filter the Dashboard to that outlet
                </p>
              </div>
              {selectedOutlet !== '__ALL__' && (
                <button
                  onClick={() => setSelectedOutlet('__ALL__')}
                  className="text-xs font-semibold text-indigo-600 hover:underline cursor-pointer"
                >
                  Show All Franchises
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Franchise (Outlet)</th>
                    <th className="px-4 py-3 text-right">Factory RM Qty</th>
                    <th className="px-4 py-3 text-right">Factory RM Value (₹)</th>
                    <th className="px-4 py-3 text-right">Franchise Food Qty</th>
                    <th className="px-4 py-3 text-right">Franchise Sales (₹)</th>
                    <th className="px-4 py-3 text-right">Gross Margin (₹)</th>
                    <th className="px-4 py-3 text-right">RM %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {franchiseComparison.map((row) => (
                    <tr
                      key={row.outlet}
                      onClick={() => setSelectedOutlet(row.outlet === selectedOutlet ? '__ALL__' : row.outlet)}
                      className={`cursor-pointer transition-colors ${
                        row.outlet === selectedOutlet ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-3 font-semibold text-slate-900">{row.outlet}</td>
                      <td className="px-4 py-3 text-right font-mono">{fmtNum(row.factoryQty)}</td>
                      <td className="px-4 py-3 text-right font-semibold text-indigo-700">{fmtCurr(row.factoryAmt)}</td>
                      <td className="px-4 py-3 text-right font-mono">{fmtNum(row.franchiseQty)}</td>
                      <td className="px-4 py-3 text-right font-semibold text-emerald-700">{fmtCurr(row.franchiseAmt)}</td>
                      <td className={`px-4 py-3 text-right font-semibold ${row.margin >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {fmtCurr(row.margin)}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold">
                        {row.rmPct !== null ? `${row.rmPct.toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
