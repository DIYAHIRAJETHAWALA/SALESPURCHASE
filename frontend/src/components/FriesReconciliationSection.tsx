import React, { useState, useEffect, useMemo } from 'react';
import { Sliders, Package, TrendingUp, Layers, Scale } from 'lucide-react';
import type { OutletData } from '../context/UploadedDataContext';

export interface FriesConfig {
  pack_weight_grams: number;
  individual_loaded_grams: number;
  individual_actual_grams: number;
  combo_grams: number;
}

export interface FriesOutletRow {
  outlet: string;
  purchased_packs: number;
  purchased_grams: number;
  individual_plates: number;
  individual_loaded_grams: number;
  individual_actual_grams: number;
  combo_portions: number;
  combo_grams: number;
  total_consumption_grams: number;
  total_loaded_grams: number;
  remaining_stock_grams: number;
  remaining_stock_packs: number;
  expected_vs_actual_diff_grams: number;
}

interface FriesAnalysisResult {
  config: FriesConfig;
  outlets: FriesOutletRow[];
  totals: Omit<FriesOutletRow, 'outlet'>;
}

const DEFAULT_CONFIG: FriesConfig = {
  pack_weight_grams: 2500,
  individual_loaded_grams: 120,
  individual_actual_grams: 100,
  combo_grams: 120,
};

function fmtGrams(g: number): string {
  const abs = Math.abs(g);
  if (abs >= 1000) {
    return `${g.toLocaleString(undefined, { maximumFractionDigits: 1 })} g (${(g / 1000).toFixed(2)} kg)`;
  }
  return `${g.toLocaleString(undefined, { maximumFractionDigits: 1 })} g`;
}

export const FriesReconciliationSection: React.FC<{ outlets: OutletData[] }> = ({ outlets }) => {
  const [config, setConfig] = useState<FriesConfig>(DEFAULT_CONFIG);
  const [showSettings, setShowSettings] = useState(false);
  const [result, setResult] = useState<FriesAnalysisResult | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!outlets || outlets.length === 0) {
      setResult(null);
      return;
    }
    const rows: FriesOutletRow[] = outlets.map((o) => {
      let purchased_packs = 0;
      let individual_plates = 0;
      let combo_portions = 0;
      for (const it of o.items || []) {
        const up = (it.name || '').toUpperCase();
        if (up.includes('FRIES') || up.includes('FRENCH FRIES')) {
          purchased_packs += it.purchase_packs || 0;
          if (up.startsWith('(CO)') || up.includes('COMBO')) {
            combo_portions += it.combo_sales || it.sales_qty || 0;
          } else {
            individual_plates += it.individual_sales || it.sales_qty || 0;
          }
        }
      }
      const purchased_grams = purchased_packs * config.pack_weight_grams;
      const individual_loaded_grams = individual_plates * config.individual_loaded_grams;
      const individual_actual_grams = individual_plates * config.individual_actual_grams;
      const combo_grams = combo_portions * config.combo_grams;
      const total_consumption_grams = individual_actual_grams + combo_grams;
      const total_loaded_grams = individual_loaded_grams + combo_grams;
      const remaining_stock_grams = purchased_grams - total_consumption_grams;
      const remaining_stock_packs =
        config.pack_weight_grams > 0 ? remaining_stock_grams / config.pack_weight_grams : 0;
      const expected_vs_actual_diff_grams = individual_loaded_grams - individual_actual_grams;
      return {
        outlet: o.outlet,
        purchased_packs,
        purchased_grams,
        individual_plates,
        individual_loaded_grams,
        individual_actual_grams,
        combo_portions,
        combo_grams,
        total_consumption_grams,
        total_loaded_grams,
        remaining_stock_grams,
        remaining_stock_packs,
        expected_vs_actual_diff_grams,
      };
    });
    const totals: Omit<FriesOutletRow, 'outlet'> = rows.reduce(
      (acc, r) => ({
        purchased_packs: acc.purchased_packs + r.purchased_packs,
        purchased_grams: acc.purchased_grams + r.purchased_grams,
        individual_plates: acc.individual_plates + r.individual_plates,
        individual_loaded_grams: acc.individual_loaded_grams + r.individual_loaded_grams,
        individual_actual_grams: acc.individual_actual_grams + r.individual_actual_grams,
        combo_portions: acc.combo_portions + r.combo_portions,
        combo_grams: acc.combo_grams + r.combo_grams,
        total_consumption_grams: acc.total_consumption_grams + r.total_consumption_grams,
        total_loaded_grams: acc.total_loaded_grams + r.total_loaded_grams,
        remaining_stock_grams: acc.remaining_stock_grams + r.remaining_stock_grams,
        remaining_stock_packs: acc.remaining_stock_packs + r.remaining_stock_packs,
        expected_vs_actual_diff_grams: acc.expected_vs_actual_diff_grams + r.expected_vs_actual_diff_grams,
      }),
      {
        purchased_packs: 0,
        purchased_grams: 0,
        individual_plates: 0,
        individual_loaded_grams: 0,
        individual_actual_grams: 0,
        combo_portions: 0,
        combo_grams: 0,
        total_consumption_grams: 0,
        total_loaded_grams: 0,
        remaining_stock_grams: 0,
        remaining_stock_packs: 0,
        expected_vs_actual_diff_grams: 0,
      }
    );
    setResult({ config, outlets: rows, totals });
  }, [outlets, config]);

  const filteredRows = useMemo(() => {
    if (!result) return [];
    const q = search.trim().toLowerCase();
    return result.outlets.filter((r) => {
      const hasActivity =
        r.purchased_packs > 0 || r.individual_plates > 0 || r.combo_portions > 0;
      if (!hasActivity) return false;
      return q ? r.outlet.toLowerCase().includes(q) : true;
    });
  }, [result, search]);

  if (!result || result.outlets.length === 0) return null;

  const { totals } = result;

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
      <div className="p-5 border-b border-slate-100 bg-amber-50/40 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="font-bold text-slate-900 text-base flex items-center gap-2">
              <Scale className="w-4 h-4 text-amber-600" />
              <span>Fries Purchase &amp; Sales Reconciliation</span>
            </h2>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
              1 Pack = {(config.pack_weight_grams / 1000).toFixed(2)} kg &bull; Indiv Actual: {config.individual_actual_grams}g (Loaded: {config.individual_loaded_grams}g) &bull; Combo: {config.combo_grams}g
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Tracks bulk fries packs purchased vs individual plates ({config.individual_actual_grams}g actual / {config.individual_loaded_grams}g loaded) and combo meals ({config.combo_grams}g per portion), without double counting.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter outlet..."
            className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-amber-500 bg-white w-48"
          />
          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
              showSettings
                ? 'bg-amber-600 text-white border-amber-600'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Adjust Grams</span>
          </button>
        </div>
      </div>

      {/* Flexible Gram Configuration */}
      {showSettings && (
        <div className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="font-bold text-slate-600 block">Pack Weight (grams)</span>
            <input
              type="number"
              min={1}
              value={config.pack_weight_grams}
              onChange={(e) =>
                setConfig((c) => ({ ...c, pack_weight_grams: Math.max(1, Number(e.target.value) || 0) }))
              }
              className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-mono font-bold"
            />
          </label>
          <label className="space-y-1">
            <span className="font-bold text-slate-600 block">Individual Loaded (g)</span>
            <input
              type="number"
              min={1}
              value={config.individual_loaded_grams}
              onChange={(e) =>
                setConfig((c) => ({ ...c, individual_loaded_grams: Math.max(1, Number(e.target.value) || 0) }))
              }
              className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-mono font-bold"
            />
          </label>
          <label className="space-y-1">
            <span className="font-bold text-slate-600 block">Individual Actual (g)</span>
            <input
              type="number"
              min={1}
              value={config.individual_actual_grams}
              onChange={(e) =>
                setConfig((c) => ({ ...c, individual_actual_grams: Math.max(1, Number(e.target.value) || 0) }))
              }
              className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-mono font-bold"
            />
          </label>
          <label className="space-y-1">
            <span className="font-bold text-slate-600 block">Combo Serving (g)</span>
            <input
              type="number"
              min={1}
              value={config.combo_grams}
              onChange={(e) =>
                setConfig((c) => ({ ...c, combo_grams: Math.max(1, Number(e.target.value) || 0) }))
              }
              className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-mono font-bold"
            />
          </label>
        </div>
      )}

      {/* Summary KPIs */}
      <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 border-b border-slate-100 bg-white">
        <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
          <p className="text-[10px] font-bold uppercase text-amber-700 flex items-center gap-1">
            <Package className="w-3 h-3" /> Purchased Fries
          </p>
          <p className="text-base font-extrabold text-amber-900 mt-0.5">
            {totals.purchased_packs.toLocaleString()} packs
          </p>
          <p className="text-[11px] text-amber-700 font-medium">{fmtGrams(totals.purchased_grams)}</p>
        </div>

        <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
          <p className="text-[10px] font-bold uppercase text-emerald-700 flex items-center gap-1">
            <TrendingUp className="w-3 h-3" /> Individual Sold
          </p>
          <p className="text-base font-extrabold text-emerald-900 mt-0.5">
            {totals.individual_plates.toLocaleString()} plates
          </p>
          <p className="text-[11px] text-emerald-700 font-medium">
            Actual: {fmtGrams(totals.individual_actual_grams)}
          </p>
        </div>

        <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200">
          <p className="text-[10px] font-bold uppercase text-indigo-700 flex items-center gap-1">
            <Layers className="w-3 h-3" /> Combo Fries Used
          </p>
          <p className="text-base font-extrabold text-indigo-900 mt-0.5">
            {totals.combo_portions.toLocaleString()} portions
          </p>
          <p className="text-[11px] text-indigo-700 font-medium">{fmtGrams(totals.combo_grams)}</p>
        </div>

        <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200">
          <p className="text-[10px] font-bold uppercase text-blue-700">Total Consumption</p>
          <p className="text-base font-extrabold text-blue-900 mt-0.5">
            {fmtGrams(totals.total_consumption_grams)}
          </p>
          <p className="text-[11px] text-blue-700 font-medium">
            Loaded: {fmtGrams(totals.total_loaded_grams)}
          </p>
        </div>

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <p className="text-[10px] font-bold uppercase text-slate-600">Remaining Stock</p>
          <p className={`text-base font-extrabold mt-0.5 ${totals.remaining_stock_grams >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {fmtGrams(totals.remaining_stock_grams)}
          </p>
          <p className="text-[11px] text-slate-500 font-medium">
            {totals.remaining_stock_packs.toFixed(2)} packs
          </p>
        </div>

        <div className="p-3 rounded-xl bg-rose-50/60 border border-rose-200">
          <p className="text-[10px] font-bold uppercase text-rose-700">Loaded − Actual Diff</p>
          <p className="text-base font-extrabold text-rose-900 mt-0.5">
            +{fmtGrams(totals.expected_vs_actual_diff_grams)}
          </p>
          <p className="text-[11px] text-rose-700 font-medium">
            ({config.individual_loaded_grams - config.individual_actual_grams}g / indiv plate)
          </p>
        </div>
      </div>

      {/* Per-Outlet Table */}
      <div className="overflow-x-auto max-h-[460px]">
        <table className="w-full text-left text-xs border-collapse">
          <thead className="sticky top-0 bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200 z-10">
            <tr>
              <th className="py-2.5 px-4">Outlet Name</th>
              <th className="py-2.5 px-4 text-right">Purchased (Packs / kg / g)</th>
              <th className="py-2.5 px-4 text-right">Indiv Sold (Plates)</th>
              <th className="py-2.5 px-4 text-right">Indiv Loaded (g)</th>
              <th className="py-2.5 px-4 text-right">Indiv Actual (g)</th>
              <th className="py-2.5 px-4 text-right">Combo Fries (Portions / g)</th>
              <th className="py-2.5 px-4 text-right">Total Consumption</th>
              <th className="py-2.5 px-4 text-right">Remaining Stock</th>
              <th className="py-2.5 px-4 text-right">Loaded − Actual Diff</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.map((r) => (
              <tr key={r.outlet} className="hover:bg-amber-50/30">
                <td className="py-2.5 px-4 font-semibold text-slate-800">{r.outlet}</td>
                <td className="py-2.5 px-4 text-right font-mono">
                  <span className="font-bold text-amber-800">{r.purchased_packs} pks</span>
                  <span className="text-slate-600 text-[10px] block">
                    {(r.purchased_grams / 1000).toFixed(2)} kg ({r.purchased_grams.toLocaleString()} g)
                  </span>
                </td>
                <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-700">
                  {r.individual_plates.toLocaleString()}
                </td>
                <td className="py-2.5 px-4 text-right font-mono text-slate-600">
                  {r.individual_loaded_grams.toLocaleString()} g
                </td>
                <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-800">
                  {r.individual_actual_grams.toLocaleString()} g
                </td>
                <td className="py-2.5 px-4 text-right font-mono">
                  <span className="font-bold text-indigo-700">{r.combo_portions.toLocaleString()}</span>
                  <span className="text-slate-400 text-[10px] block">{r.combo_grams.toLocaleString()} g</span>
                </td>
                <td className="py-2.5 px-4 text-right font-mono font-bold text-blue-800">
                  {r.total_consumption_grams.toLocaleString()} g
                </td>
                <td className="py-2.5 px-4 text-right font-mono">
                  <span className={`font-bold ${r.remaining_stock_grams >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {r.remaining_stock_grams.toLocaleString()} g
                  </span>
                  <span className="text-slate-400 text-[10px] block">{r.remaining_stock_packs.toFixed(2)} packs</span>
                </td>
                <td className="py-2.5 px-4 text-right font-mono font-semibold text-rose-700">
                  +{r.expected_vs_actual_diff_grams.toLocaleString()} g
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="sticky bottom-0 bg-slate-900 text-white font-bold text-xs z-10">
            <tr>
              <td className="py-3 px-4">Grand Total ({filteredRows.length} outlets)</td>
              <td className="py-3 px-4 text-right font-mono text-amber-300">
                {totals.purchased_packs.toLocaleString()} ({totals.purchased_grams.toLocaleString()} g)
              </td>
              <td className="py-3 px-4 text-right font-mono text-emerald-300">
                {totals.individual_plates.toLocaleString()}
              </td>
              <td className="py-3 px-4 text-right font-mono text-slate-300">
                {totals.individual_loaded_grams.toLocaleString()} g
              </td>
              <td className="py-3 px-4 text-right font-mono text-emerald-200">
                {totals.individual_actual_grams.toLocaleString()} g
              </td>
              <td className="py-3 px-4 text-right font-mono text-indigo-300">
                {totals.combo_portions.toLocaleString()} ({totals.combo_grams.toLocaleString()} g)
              </td>
              <td className="py-3 px-4 text-right font-mono text-blue-300">
                {totals.total_consumption_grams.toLocaleString()} g
              </td>
              <td className="py-3 px-4 text-right font-mono">
                {totals.remaining_stock_grams.toLocaleString()} g ({totals.remaining_stock_packs.toFixed(2)} pks)
              </td>
              <td className="py-3 px-4 text-right font-mono text-rose-300">
                +{totals.expected_vs_actual_diff_grams.toLocaleString()} g
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};
