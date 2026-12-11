import React, { useMemo, useState } from 'react';
import { Scale, Search, Store, Package, TrendingUp, Percent } from 'lucide-react';
import { useUploadedData, OutletData, ItemRow } from '../context/UploadedDataContext';
import { FriesReconciliationSection } from '../components/FriesReconciliationSection';
import { CORE_FOOD_CATEGORIES, FoodCategory, getFoodCategory } from '../utils/coreFoodFilter';
import { isTotalRowLabel, normalizeOutletStr, resolveCanonicalOutlet } from '../utils/outletFuzzy';
import { fuzzyMatch } from '../utils/fuzzySearch';

const CATEGORY_ORDER: FoodCategory[] = [
  'French Fries',
  'Burger',
  'Pizza',
  'Sandwich',
  'Garlic Bread',
  'Cold Coffee',
  'Cold Chocolate',
];

const fmtNum = (n: number) =>
  Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtAmt = (n: number) =>
  n > 0 ? `₹${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : '—';

export const CategoryReconciliationPage: React.FC = () => {
  const { datasets } = useUploadedData();
  const [selectedCategory, setSelectedCategory] = useState<FoodCategory>('French Fries');
  const [outletSearch, setOutletSearch] = useState<string>('');
  const [selectedOutlet, setSelectedOutlet] = useState<string>('__ALL__');

  // Merge all uploaded datasets by canonical outlet + item name
  const mergedOutlets = useMemo<OutletData[]>(() => {
    if (datasets.length === 0) return [];
    const outletMap = new Map<string, OutletData>();
    for (const ds of datasets) {
      for (const o of ds.outlets || []) {
        if (!o.outlet || isTotalRowLabel(o.outlet)) continue;
        const canonical = resolveCanonicalOutlet(o.outlet);
        const key = normalizeOutletStr(canonical);
        if (!key) continue;
        if (outletMap.has(key)) {
          const existing = outletMap.get(key)!;
          const itemMap = new Map<string, ItemRow>();
          for (const it of existing.items) {
            itemMap.set(it.name.toLowerCase().trim(), { ...it });
          }
          for (const it of o.items || []) {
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
            } else {
              itemMap.set(ik, { ...it });
            }
          }
          existing.items = Array.from(itemMap.values());
          existing.summary.individual_sales += o.summary?.individual_sales || 0;
          existing.summary.combo_sales += o.summary?.combo_sales || 0;
          existing.summary.total_sales_qty += o.summary?.total_sales_qty || 0;
          existing.summary.purchase_packs += o.summary?.purchase_packs || 0;
          existing.summary.purchase_units += o.summary?.purchase_units || 0;
        } else {
          outletMap.set(key, {
            outlet: canonical,
            items: (o.items || []).map((it) => ({ ...it })),
            summary: { ...o.summary },
          });
        }
      }
    }
    return Array.from(outletMap.values());
  }, [datasets]);

  const categoryRows = useMemo(() => {
    if (selectedCategory === 'French Fries') return [];
    const rows = mergedOutlets.map((o) => {
      const items = o.items.filter((it) => getFoodCategory(it.name) === selectedCategory);
      const indivSales = items.reduce((s, r) => s + (r.individual_sales || 0), 0);
      const comboSales = items.reduce((s, r) => s + (r.combo_sales || 0), 0);
      const salesQty = items.reduce((s, r) => s + (r.sales_qty || 0), 0);
      const salesAmt = items.reduce((s, r) => s + (r.sales_amount || 0), 0);
      const purchPacks = items.reduce((s, r) => s + (r.purchase_packs || 0), 0);
      const purchUnits = items.reduce((s, r) => s + (r.purchase_units || 0), 0);
      const purchAmt = items.reduce((s, r) => s + (r.purchase_amount || 0), 0);
      const diffQty = purchUnits - salesQty;
      const rmPct = salesAmt > 0 ? (purchAmt * 100) / salesAmt : null;
      return {
        outlet: o.outlet,
        items,
        indivSales,
        comboSales,
        salesQty,
        salesAmt,
        purchPacks,
        purchUnits,
        purchAmt,
        diffQty,
        rmPct,
      };
    });

    return rows.filter((r) => {
      if (selectedOutlet !== '__ALL__' && r.outlet !== selectedOutlet) return false;
      if (outletSearch.trim() && !fuzzyMatch(outletSearch, r.outlet)) return false;
      return r.salesQty > 0 || r.purchUnits > 0 || r.purchPacks > 0;
    });
  }, [mergedOutlets, selectedCategory, selectedOutlet, outletSearch]);

  const totals = useMemo(() => {
    const indivSales = categoryRows.reduce((s, r) => s + r.indivSales, 0);
    const comboSales = categoryRows.reduce((s, r) => s + r.comboSales, 0);
    const salesQty = categoryRows.reduce((s, r) => s + r.salesQty, 0);
    const salesAmt = categoryRows.reduce((s, r) => s + r.salesAmt, 0);
    const purchPacks = categoryRows.reduce((s, r) => s + r.purchPacks, 0);
    const purchUnits = categoryRows.reduce((s, r) => s + r.purchUnits, 0);
    const purchAmt = categoryRows.reduce((s, r) => s + r.purchAmt, 0);
    const diffQty = purchUnits - salesQty;
    const rmPct = salesAmt > 0 ? (purchAmt * 100) / salesAmt : null;
    return { indivSales, comboSales, salesQty, salesAmt, purchPacks, purchUnits, purchAmt, diffQty, rmPct };
  }, [categoryRows]);

  const availableCategories = CORE_FOOD_CATEGORIES.length > 0 ? CATEGORY_ORDER : CATEGORY_ORDER;

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <Scale className="w-6 h-6 text-amber-600" />
            <span>Category Reconciliation Dashboard</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Outlet-wise Purchase vs Sales, Difference, Stock &amp; RM % for French Fries, Burger, Pizza, Sandwich, Garlic Bread, Cold Coffee, and Cold Chocolate.
          </p>
        </div>

        {mergedOutlets.length > 0 && selectedCategory !== 'French Fries' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={outletSearch}
                onChange={(e) => setOutletSearch(e.target.value)}
                placeholder="Filter outlet..."
                className="pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <Store className="w-4 h-4 text-blue-600" />
              <select
                value={selectedOutlet}
                onChange={(e) => setSelectedOutlet(e.target.value)}
                className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-xl bg-slate-50"
              >
                <option value="__ALL__">All Outlets ({mergedOutlets.length})</option>
                {mergedOutlets.map((o) => (
                  <option key={o.outlet} value={o.outlet}>
                    {o.outlet}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Category Tabs */}
      <div className="bg-white border border-slate-200 rounded-2xl p-2 shadow-xs flex flex-wrap gap-2">
        {availableCategories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setSelectedCategory(cat)}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              selectedCategory === cat
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {mergedOutlets.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
          Upload your Sales CSV and Purchase Excel on the <strong>Excel Upload &amp; Viewer</strong> page first to view category reconciliation here.
        </div>
      ) : selectedCategory === 'French Fries' ? (
        <FriesReconciliationSection outlets={mergedOutlets} />
      ) : (
        <div className="space-y-4">
          {/* Category KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 shadow-xs">
              <div className="text-[11px] font-bold uppercase text-amber-700 flex items-center gap-1">
                <Package className="w-3.5 h-3.5" /> Purchased Qty
              </div>
              <div className="text-xl font-extrabold text-amber-900 mt-1">{fmtNum(totals.purchUnits)}</div>
              <div className="text-[11px] text-amber-700 mt-0.5">{fmtNum(totals.purchPacks)} packs • {fmtAmt(totals.purchAmt)}</div>
            </div>
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 shadow-xs">
              <div className="text-[11px] font-bold uppercase text-emerald-700 flex items-center gap-1">
                <TrendingUp className="w-3.5 h-3.5" /> Total Sales Qty
              </div>
              <div className="text-xl font-extrabold text-emerald-900 mt-1">{fmtNum(totals.salesQty)}</div>
              <div className="text-[11px] text-emerald-700 mt-0.5">{fmtAmt(totals.salesAmt)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <div className="text-[11px] font-bold uppercase text-slate-500">Indiv Sold</div>
              <div className="text-xl font-extrabold text-slate-900 mt-1">{fmtNum(totals.indivSales)}</div>
            </div>
            <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 shadow-xs">
              <div className="text-[11px] font-bold uppercase text-indigo-700">Combo Sold</div>
              <div className="text-xl font-extrabold text-indigo-900 mt-1">{fmtNum(totals.comboSales)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <div className="text-[11px] font-bold uppercase text-slate-500">Diff (P − S)</div>
              <div className={`text-xl font-extrabold mt-1 ${totals.diffQty >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {totals.diffQty > 0 ? `+${fmtNum(totals.diffQty)}` : fmtNum(totals.diffQty)}
              </div>
            </div>
            <div className="bg-blue-50/80 border border-blue-200 rounded-2xl p-4 shadow-xs">
              <div className="text-[11px] font-bold uppercase text-blue-700 flex items-center gap-1">
                <Percent className="w-3.5 h-3.5" /> RM %
              </div>
              <div className="text-xl font-extrabold text-blue-900 mt-1">
                {totals.rmPct !== null ? `${totals.rmPct.toFixed(2)}%` : 'N/A'}
              </div>
            </div>
          </div>

          {/* Outlet-wise Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto max-h-[600px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-700 z-10">
                  <tr>
                    <th className="py-3 px-4">Outlet Name</th>
                    <th className="py-3 px-4 text-right">Purch Packs</th>
                    <th className="py-3 px-4 text-right">Purch Qty</th>
                    <th className="py-3 px-4 text-right">Purch Amt (₹)</th>
                    <th className="py-3 px-4 text-right">Indiv Sold</th>
                    <th className="py-3 px-4 text-right">Combo Sold</th>
                    <th className="py-3 px-4 text-right">Total Sales</th>
                    <th className="py-3 px-4 text-right">Sales Amt (₹)</th>
                    <th className="py-3 px-4 text-right">Diff (P − S)</th>
                    <th className="py-3 px-4 text-right">RM %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {categoryRows.map((r) => (
                    <tr key={r.outlet} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-semibold text-blue-700 whitespace-nowrap">{r.outlet}</td>
                      <td className="py-2.5 px-4 text-right text-slate-700">{fmtNum(r.purchPacks)}</td>
                      <td className="py-2.5 px-4 text-right font-bold text-amber-700">{fmtNum(r.purchUnits)}</td>
                      <td className="py-2.5 px-4 text-right font-semibold text-amber-800">{fmtAmt(r.purchAmt)}</td>
                      <td className="py-2.5 px-4 text-right text-slate-700">{fmtNum(r.indivSales)}</td>
                      <td className="py-2.5 px-4 text-right text-indigo-700">{fmtNum(r.comboSales)}</td>
                      <td className="py-2.5 px-4 text-right font-bold text-emerald-700">{fmtNum(r.salesQty)}</td>
                      <td className="py-2.5 px-4 text-right font-semibold text-emerald-800">{fmtAmt(r.salesAmt)}</td>
                      <td className={`py-2.5 px-4 text-right font-bold ${r.diffQty >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                        {r.diffQty > 0 ? `+${fmtNum(r.diffQty)}` : fmtNum(r.diffQty)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-bold text-blue-800">
                        {r.rmPct !== null ? `${r.rmPct.toFixed(2)}%` : 'N/A'}
                      </td>
                    </tr>
                  ))}
                  {categoryRows.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-slate-400">
                        No {selectedCategory} records found in the uploaded files.
                      </td>
                    </tr>
                  )}
                </tbody>
                {categoryRows.length > 0 && (
                  <tfoot className="bg-slate-900 text-white font-bold text-xs sticky bottom-0">
                    <tr>
                      <td className="py-3 px-4">Grand Total ({categoryRows.length} outlets)</td>
                      <td className="py-3 px-4 text-right font-mono">{fmtNum(totals.purchPacks)}</td>
                      <td className="py-3 px-4 text-right font-mono text-amber-300">{fmtNum(totals.purchUnits)}</td>
                      <td className="py-3 px-4 text-right font-mono text-amber-200">{fmtAmt(totals.purchAmt)}</td>
                      <td className="py-3 px-4 text-right font-mono">{fmtNum(totals.indivSales)}</td>
                      <td className="py-3 px-4 text-right font-mono text-indigo-300">{fmtNum(totals.comboSales)}</td>
                      <td className="py-3 px-4 text-right font-mono text-emerald-300">{fmtNum(totals.salesQty)}</td>
                      <td className="py-3 px-4 text-right font-mono text-emerald-200">{fmtAmt(totals.salesAmt)}</td>
                      <td className={`py-3 px-4 text-right font-mono ${totals.diffQty >= 0 ? 'text-emerald-300' : 'text-red-300'}`}>
                        {totals.diffQty > 0 ? `+${fmtNum(totals.diffQty)}` : fmtNum(totals.diffQty)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-blue-300">
                        {totals.rmPct !== null ? `${totals.rmPct.toFixed(2)}%` : 'N/A'}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
