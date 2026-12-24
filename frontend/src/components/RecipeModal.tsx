import React, { useMemo, useState } from 'react';
import { X, Store, Plus, Check, Package } from 'lucide-react';
import type { RecipeBomItem } from '../utils/recipeBom';
import { useUploadedData, UploadResult } from '../context/UploadedDataContext';
import { normalizeOutletStr } from '../utils/outletFuzzy';

interface RecipeModalProps {
  recipe: RecipeBomItem | null;
  clickedItemName?: string;
  outlets?: string[];
  qtySold?: number;
  totalMaking?: number;
  totalSale?: number;
  totalProfit?: number;
  marginPct?: number;
  onClose: () => void;
}

function formatIngredientQty(ingName: string, recipe: RecipeBomItem, effectiveQty: number): { main: string; sub?: string } {
  const ing = ingName.toUpperCase().trim();
  const rName = (recipe.name || '').toUpperCase();
  const rSize = (recipe.size || '').toUpperCase();
  const fmt = (n: number, d = 1) =>
    Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: d });

  // Beverages size-wise (Small 250ml, Big/Medium 300ml, Bigger/Large 350ml) with 1cr = 32 pouch = 500ml
  if (ing.includes('POUCH') || ing.includes('MILK') || ing.includes('CHOCOLATE')) {
    let mlPerUnit = 250;
    if (rSize.includes('350') || rSize.includes('BIGGER') || rSize.includes('LARGE') || rName.includes('35') || rName.includes('45')) {
      mlPerUnit = 350;
    } else if (rSize.includes('300') || rSize.includes('BIG') || rSize.includes('MEDIUM') || rName.includes('30') || rName.includes('29')) {
      mlPerUnit = 300;
    }
    const totalMl = effectiveQty * mlPerUnit;
    const pouches = totalMl / 500;
    const crates = pouches / 32;
    return {
      main: `${fmt(pouches)} pouch (${fmt(totalMl / 1000)} L)`,
      sub: `${fmt(crates, 2)} cr • ${mlPerUnit}ml/unit`,
    };
  }
  if (ing.includes('GLASS') || ing.includes('CUP')) {
    const perPkt = ing.includes('REGULER') || ing.includes('COFFEE CUP') ? 240 : 100;
    return { main: `${fmt(effectiveQty)} pcs`, sub: `${fmt(effectiveQty / perPkt, 2)} pkt (${perPkt}pcs)` };
  }
  if (ing.includes('FRIES')) {
    const totalKg = (effectiveQty * 100) / 1000; // 100g stock consumption per plate
    return { main: `${fmt(totalKg, 2)} kg`, sub: `${fmt(totalKg / 2.5, 2)} pkt (2.5kg)` };
  }
  if (ing.includes('GARLIC')) {
    return { main: `${fmt(effectiveQty)} pcs`, sub: `${fmt(effectiveQty / 15, 2)} pkt (15pcs)` };
  }
  if (ing.includes('BUN')) {
    return { main: `${fmt(effectiveQty)} pcs`, sub: `${fmt(effectiveQty / 6, 2)} pkt (6pcs)` };
  }
  if (ing.includes('BREAD')) {
    return { main: `${fmt(effectiveQty)} pcs`, sub: `${fmt(effectiveQty / 4, 2)} pkt (4pcs)` };
  }
  if (ing.includes('BASE') || (ing.includes('PIZZA') && !ing.includes('DISH') && !ing.includes('BOX') && !ing.includes('MASALA') && !ing.includes('PUREE'))) {
    return { main: `${fmt(effectiveQty)} pcs`, sub: `${fmt(effectiveQty / 4, 2)} pkt (4pcs)` };
  }
  if (ing.includes('JAIN') && ing.includes('TIKKI')) {
    return { main: `${fmt(effectiveQty)} pcs`, sub: `${fmt(effectiveQty / 24, 2)} pkt (24pcs)` };
  }
  if (ing.includes('TIKKI')) {
    return { main: `${fmt(effectiveQty)} pcs`, sub: `${fmt(effectiveQty / 240, 2)} cr (240pcs)` };
  }
  if (ing.includes('PATTY')) {
    return { main: `${fmt(effectiveQty)} pcs`, sub: `${fmt(effectiveQty / 20, 2)} pkt (20pcs)` };
  }
  if (ing.includes('DIP')) {
    return { main: `${fmt(effectiveQty)} pcs`, sub: `${fmt(effectiveQty / 50, 2)} pkt (50pcs)` };
  }
  if (ing.includes('DISH')) {
    return { main: `${fmt(effectiveQty)} pcs`, sub: `${fmt(effectiveQty / 500, 2)} pkt (500pcs)` };
  }
  if (ing.includes('BOX')) {
    return { main: `${fmt(effectiveQty)} pcs`, sub: `${fmt(effectiveQty / 300, 2)} pkt (300pcs)` };
  }
  if (ing.includes('MOZZARELLA')) {
    return { main: `${fmt(effectiveQty)}x`, sub: '1pkt=2kg' };
  }
  if (ing.includes('MAYO') || ing.includes('CHATNI')) {
    return { main: `${fmt(effectiveQty)}x`, sub: '1=1kg' };
  }
  return { main: `${fmt(effectiveQty)}x` };
}

export const RecipeModal: React.FC<RecipeModalProps> = ({
  recipe,
  clickedItemName,
  outlets = [],
  qtySold = 0,
  totalMaking,
  totalSale,
  totalProfit,
  marginPct,
  onClose,
}) => {
  const { datasets, setDatasets } = useUploadedData();
  const [selectedFranchise, setSelectedFranchise] = useState<string>('');
  const [showPurchForm, setShowPurchForm] = useState<boolean>(false);
  const [purchOutlet, setPurchOutlet] = useState<string>('');
  const [purchMaterial, setPurchMaterial] = useState<string>('');
  const [purchQty, setPurchQty] = useState<string>('');
  const [purchSize, setPurchSize] = useState<string>('');
  const [purchAmt, setPurchAmt] = useState<string>('');
  const [purchNotice, setPurchNotice] = useState<string | null>(null);

  const franchisePurchaseMap = useMemo(() => {
    const map = new Map<string, { packs: number; units: number; amount: number; size: string }>();
    const targetNorm = selectedFranchise ? normalizeOutletStr(selectedFranchise) : '';
    for (const ds of datasets) {
      for (const o of ds.outlets || []) {
        if (targetNorm && normalizeOutletStr(o.outlet) !== targetNorm) continue;
        for (const it of o.items || []) {
          const packs = it.purchase_packs || 0;
          const units = it.purchase_units || 0;
          const amount = it.purchase_amount || 0;
          if (packs <= 0 && units <= 0 && amount <= 0) continue;
          const k = it.name.trim().toUpperCase();
          const cur = map.get(k) || { packs: 0, units: 0, amount: 0, size: it.size || '' };
          cur.packs += packs;
          cur.units += units;
          cur.amount += amount;
          if (!cur.size && it.size) cur.size = it.size;
          map.set(k, cur);
        }
      }
    }
    return map;
  }, [datasets, selectedFranchise]);

  const findFranchisePurchase = (ingName: string) => {
    const base = ingName.replace(/\([^)]*\)/g, '').trim().toUpperCase();
    if (!base) return null;
    if (franchisePurchaseMap.has(base)) return franchisePurchaseMap.get(base)!;
    for (const [k, v] of franchisePurchaseMap.entries()) {
      if (k.includes(base) || base.includes(k)) return v;
    }
    return null;
  };

  const handleSaveFranchisePurchase = (e: React.FormEvent) => {
    e.preventDefault();
    const targetOutlet = purchOutlet.trim();
    const rawMat = purchMaterial.trim();
    if (!targetOutlet || !rawMat) return;
    const qty = parseFloat(purchQty) || 0;
    const amt = parseFloat(purchAmt) || 0;

    setDatasets((prev) => {
      const manualKey = 'Manual_Franchise_Purchases.xlsx';
      const next = prev.map((d) => ({
        ...d,
        outlets: d.outlets.map((o) => ({ ...o, items: [...o.items], summary: { ...o.summary } })),
      }));
      let ds = next.find((d) => d.filename === manualKey);
      if (!ds) {
        ds = {
          mode: 'manual_purchase',
          report_type: 'purchase',
          category: 'Franchise Raw Material Purchase',
          filename: manualKey,
          period_label: 'Manual Franchise Purchase',
          start_date: '',
          end_date: '',
          week_label: '',
          month_label: '',
          size_headers: [],
          outlets: [],
          raw_sheets: [],
        } as UploadResult;
        next.push(ds);
      }

      const normO = normalizeOutletStr(targetOutlet);
      let outletEntry = ds.outlets.find((o) => normalizeOutletStr(o.outlet) === normO);
      if (!outletEntry) {
        outletEntry = {
          outlet: targetOutlet,
          summary: {
            individual_sales: 0,
            combo_sales: 0,
            total_sales_qty: 0,
            purchase_packs: 0,
            purchase_units: 0,
            purchase_amount: 0,
            rmd_pct: 0,
            size_breakdown: {},
          },
          items: [],
        };
        ds.outlets.push(outletEntry);
      }

      const existing = outletEntry.items.find(
        (it) => it.name.toLowerCase().trim() === rawMat.toLowerCase().trim()
      );
      if (existing) {
        existing.size = purchSize.trim() || existing.size;
        existing.purchase_packs = qty;
        existing.purchase_units = qty;
        existing.purchase_amount = amt;
      } else {
        outletEntry.items.push({
          name: rawMat,
          size: purchSize.trim(),
          menu_ref: '',
          individual_sales: 0,
          combo_sales: 0,
          sales_qty: 0,
          purchase_packs: qty,
          purchase_units: qty,
          sales_amount: 0,
          purchase_amount: amt,
          rmd_pct: 0,
          size_breakdown: {},
        });
      }

      outletEntry.summary.purchase_packs = outletEntry.items.reduce((s, i) => s + i.purchase_packs, 0);
      outletEntry.summary.purchase_units = outletEntry.items.reduce((s, i) => s + i.purchase_units, 0);
      outletEntry.summary.purchase_amount = outletEntry.items.reduce((s, i) => s + (i.purchase_amount || 0), 0);
      return next;
    });

    setSelectedFranchise(targetOutlet);
    setPurchQty('');
    setPurchAmt('');
    setShowPurchForm(false);
    setPurchNotice(`Saved ${rawMat} purchase (${qty}) for ${targetOutlet}`);
    setTimeout(() => setPurchNotice(null), 4000);
  };

  if (!recipe && !clickedItemName) return null;
  const effectiveQty = qtySold > 0 ? qtySold : 1;
  const displayMaking = totalMaking !== undefined ? totalMaking : recipe?.making_cost || 0;
  const displaySale = totalSale !== undefined ? totalSale : recipe?.sale_price || 0;
  const displayProfit = totalProfit !== undefined ? totalProfit : recipe?.profit || 0;
  const displayMargin = marginPct !== undefined ? marginPct : recipe?.margin_pct || 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-slate-900 px-6 py-4 text-white flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider bg-blue-600/30 text-blue-300 border border-blue-400/30">
                {recipe ? recipe.category : 'Recipe'}
              </span>
                {recipe && (
                <span className="px-2.5 py-0.5 rounded text-[10px] font-bold bg-slate-700 text-slate-200">
                  {recipe.is_combo ? 'Combo Recipe' : 'Standard Recipe'}
                </span>
              )}
              {recipe && (
                <span className="px-2.5 py-0.5 rounded text-[10px] font-bold bg-emerald-600/30 text-emerald-200 border border-emerald-400/30">
                  Qty: {effectiveQty.toLocaleString()} {effectiveQty === 1 ? 'unit' : 'units'}
                </span>
              )}
            </div>
            <h3 className="text-xl font-black tracking-tight mt-1.5 uppercase">
              {recipe ? recipe.name : clickedItemName}
            </h3>
            {recipe && (
              <p className="text-xs text-slate-300 mt-0.5">
                {recipe.size} &bull; {recipe.cheese}
              </p>
            )}
            {recipe && clickedItemName && recipe.name.toLowerCase() !== clickedItemName.toLowerCase() && (
              <p className="text-[11px] text-blue-300 mt-0.5">
                Matched from: <span className="font-bold text-white">{clickedItemName}</span>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/10 text-white/80 hover:text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {recipe ? (
          <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
            <div>
              <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-2.5">
                Recipe Ingredients &amp; Cost Breakdown
              </h4>
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4">Ingredient / Material</th>
                      <th className="py-2.5 px-4 text-center">Qty</th>
                      <th className="py-2.5 px-4 text-center">Franchise Purchased</th>
                      <th className="py-2.5 px-4 text-right">Unit Price (₹)</th>
                      <th className="py-2.5 px-4 text-right">Total Cost (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recipe.ingredients.map((ing, i) => {
                      const qInfo = formatIngredientQty(ing.name, recipe, effectiveQty);
                      const fp = findFranchisePurchase(ing.name);
                      return (
                        <tr key={i} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-semibold text-slate-800">{ing.name}</td>
                          <td className="py-2.5 px-4 text-center font-bold text-blue-700 tabular-nums">
                            <div>{qInfo.main}</div>
                            {qInfo.sub && <div className="text-[10px] font-medium text-slate-500">{qInfo.sub}</div>}
                          </td>
                          <td className="py-2.5 px-4 text-center font-bold tabular-nums">
                            {fp ? (
                              <div>
                                <span className="text-amber-700">{fp.units.toLocaleString()} units</span>
                                {fp.size && <div className="text-[10px] font-medium text-slate-500">{fp.packs} pks • {fp.size}</div>}
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-semibold text-slate-700 tabular-nums font-mono">
                            ₹{ing.cost.toFixed(2)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-bold text-slate-900 tabular-nums font-mono">
                            ₹{(ing.cost * effectiveQty).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-rose-50 border border-rose-100 rounded-xl p-3 text-center">
                <p className="text-[10px] font-extrabold uppercase text-rose-600">Making</p>
                <p className="text-base font-black text-rose-700 tabular-nums mt-0.5">
                  ₹{displayMaking.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-center">
                <p className="text-[10px] font-extrabold uppercase text-slate-500">Sale</p>
                <p className="text-base font-black text-slate-900 tabular-nums mt-0.5">
                  ₹{displaySale.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-3 text-center">
                <p className="text-[10px] font-extrabold uppercase text-emerald-600">Profit</p>
                <p className="text-base font-black text-emerald-700 tabular-nums mt-0.5">
                  ₹{displayProfit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-amber-50 border border-amber-100 rounded-xl p-3 text-center">
                <p className="text-[10px] font-extrabold uppercase text-amber-700">R.M %</p>
                <p className="text-base font-black text-amber-800 tabular-nums mt-0.5">
                  {(displaySale > 0 ? (displayMaking / displaySale) * 100 : recipe.rm_pct).toFixed(1)}%
                </p>
              </div>
              <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 text-center">
                <p className="text-[10px] font-extrabold uppercase text-blue-600">Margin %</p>
                <p className="text-base font-black text-blue-700 tabular-nums mt-0.5">
                  {displayMargin.toFixed(1)}%
                </p>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Store className="w-3.5 h-3.5 text-blue-600" />
                  <span>
                    Franchise Outlets ({outlets.length})
                    {selectedFranchise && (
                      <span className="ml-1.5 text-blue-700">• Viewing: {selectedFranchise}</span>
                    )}
                  </span>
                </h4>
                <div className="flex items-center gap-2">
                  {selectedFranchise && (
                    <button
                      type="button"
                      onClick={() => setSelectedFranchise('')}
                      className="px-2 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md"
                    >
                      All Franchises
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPurchOutlet(selectedFranchise || outlets[0] || '');
                      setPurchMaterial(recipe.ingredients[0]?.name || '');
                      setShowPurchForm((v) => !v);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg shadow-xs"
                  >
                    <Plus className="w-3 h-3" />
                    Add / Update Franchise Purchase
                  </button>
                </div>
              </div>

              {purchNotice && (
                <div className="mb-2 flex items-center gap-1.5 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-xs font-semibold">
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>{purchNotice}</span>
                </div>
              )}

              {showPurchForm && (
                <form
                  onSubmit={handleSaveFranchisePurchase}
                  className="mb-3 p-3.5 bg-amber-50/80 border border-amber-200 rounded-xl space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-amber-700" />
                      Raw Material Purchase by Franchise
                    </span>
                    <button type="button" onClick={() => setShowPurchForm(false)} className="text-slate-400 hover:text-slate-600">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-600 mb-0.5">Franchise / Outlet *</label>
                      <input
                        type="text"
                        required
                        list="modal-franchise-list"
                        value={purchOutlet}
                        onChange={(e) => setPurchOutlet(e.target.value)}
                        placeholder="Select or type franchise..."
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-amber-500"
                      />
                      <datalist id="modal-franchise-list">
                        {outlets.map((o, idx) => (
                          <option key={idx} value={o} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-600 mb-0.5">Raw Material *</label>
                      <input
                        type="text"
                        required
                        list="modal-material-list"
                        value={purchMaterial}
                        onChange={(e) => setPurchMaterial(e.target.value)}
                        placeholder="e.g. BREAD, BUTTER, VEG TIKKI"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-amber-500"
                      />
                      <datalist id="modal-material-list">
                        {recipe.ingredients.map((ing, idx) => (
                          <option key={idx} value={ing.name} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-600 mb-0.5">Purchase Qty / Units *</label>
                      <input
                        type="number"
                        required
                        min="0"
                        step="any"
                        value={purchQty}
                        onChange={(e) => setPurchQty(e.target.value)}
                        placeholder="e.g. 10"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-amber-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-600 mb-0.5">Unit / Pack (e.g. 1kg, 4pcs)</label>
                      <input
                        type="text"
                        value={purchSize}
                        onChange={(e) => setPurchSize(e.target.value)}
                        placeholder="e.g. 1pkt = 4pcs or 1kg"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-amber-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-600 mb-0.5">Purchase Amt (₹)</label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={purchAmt}
                        onChange={(e) => setPurchAmt(e.target.value)}
                        placeholder="Optional ₹"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="flex items-end justify-end">
                      <button
                        type="submit"
                        className="px-4 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
                      >
                        Save Purchase
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {outlets.length > 0 && (
                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  {outlets.map((name, i) => {
                    const isSelected = selectedFranchise === name;
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setSelectedFranchise(isSelected ? '' : name)}
                        className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold transition ${
                          isSelected
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-blue-400 hover:text-blue-700'
                        }`}
                      >
                        {name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="p-6 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-700">
              No recipe found for &ldquo;{clickedItemName}&rdquo;.
            </p>
            <p className="text-xs text-slate-500">
              Upload your recipe costing Excel/CSV using &ldquo;Upload Excel / CSV&rdquo; above to load its ingredients.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
