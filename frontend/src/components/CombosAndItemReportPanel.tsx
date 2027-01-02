import React, { useEffect, useMemo, useState } from 'react';
import {
  BURGER_FLAVOURS,
  CatalogFoodItem,
  ComboComponentDef,
  ComboOfferDef,
  ComboSaleRecord,
  computeIndividualFoodReport,
  DEFAULT_COMBO_OFFERS,
  DEFAULT_FOOD_ITEMS_CATALOG,
} from '../utils/comboCatalog';
import { useUploadedData } from '../context/UploadedDataContext';
import { clientHeaders } from '../utils/clientId';
import { Layers, Plus, Trash2, Check, Pencil, Package, Utensils, Calendar } from 'lucide-react';

interface Props {
  mode: 'combos' | 'item_reports';
  outlets: string[];
  selectedOutlet: string;
}

const fmtNum = (n: number) =>
  Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 2 });

export const CombosAndItemReportPanel: React.FC<Props> = ({
  mode,
  outlets,
  selectedOutlet,
}) => {
  const { datasets } = useUploadedData();
  const [foodItems, setFoodItems] = useState<CatalogFoodItem[]>(DEFAULT_FOOD_ITEMS_CATALOG);
  const [combos, setCombos] = useState<ComboOfferDef[]>(DEFAULT_COMBO_OFFERS);
  const [comboSales, setComboSales] = useState<ComboSaleRecord[]>([]);

  // Combo Sale Form
  const [saleOutlet, setSaleOutlet] = useState<string>(selectedOutlet !== '__ALL__' ? selectedOutlet : outlets[0] || '');
  const [saleDate, setSaleDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [saleComboId, setSaleComboId] = useState<number>(1);
  const [saleFlavour, setSaleFlavour] = useState<string>('Peri Peri');
  const [saleBeverage, setSaleBeverage] = useState<string>('Bigger Cold Coffee');
  const [saleQty, setSaleQty] = useState<number>(1);
  const [savingSale, setSavingSale] = useState<boolean>(false);

  // Component mapping edit state
  const [editingComboId, setEditingComboId] = useState<number | null>(null);
  const [editComps, setEditComps] = useState<ComboComponentDef[]>([]);

  // Individual Food Item Report filters
  const [reportFoodItem, setReportFoodItem] = useState<string>('Salted French Fries');
  const [reportStartDate, setReportStartDate] = useState<string>('');
  const [reportEndDate, setReportEndDate] = useState<string>('');
  const [openingStock, setOpeningStock] = useState<number>(0);
  const [wastageQty, setWastageQty] = useState<number>(0);

  useEffect(() => {
    if (selectedOutlet !== '__ALL__') {
      setSaleOutlet(selectedOutlet);
    } else if (!saleOutlet && outlets.length > 0) {
      setSaleOutlet(outlets[0]);
    }
  }, [selectedOutlet, outlets, saleOutlet]);

  useEffect(() => {
    fetch('/api/combos/catalog')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json?.food_items?.length) setFoodItems(json.food_items);
        if (json?.combos?.length) setCombos(json.combos);
      })
      .catch(() => {});

    fetch('/api/combos/sales', { headers: clientHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json?.entries) setComboSales(json.entries);
      })
      .catch(() => {});
  }, []);

  const selectedComboDef = useMemo(
    () => combos.find((c) => c.id === saleComboId || c.combo_number === saleComboId) || combos[0],
    [combos, saleComboId]
  );

  const computedComboPrice = useMemo(() => {
    if (!selectedComboDef) return 0;
    const map = selectedComboDef.choice_config?.price_by_flavour || {};
    return map[saleFlavour] ?? selectedComboDef.selling_price;
  }, [selectedComboDef, saleFlavour]);

  const handleRecordComboSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedComboDef || saleQty <= 0) return;
    setSavingSale(true);
    try {
      const res = await fetch('/api/combos/sales', {
        method: 'POST',
        headers: clientHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          outlet_name: saleOutlet || 'Main Outlet',
          sale_date: saleDate,
          combo_id: selectedComboDef.id,
          quantity: saleQty,
          unit_price: computedComboPrice,
          selected_flavour: selectedComboDef.choice_config?.burger_flavours?.length ? saleFlavour : undefined,
          selected_beverage: selectedComboDef.choice_config?.beverages?.length ? saleBeverage : undefined,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.entry) {
          setComboSales((prev) => [json.entry, ...prev]);
        }
      }
    } finally {
      setSavingSale(false);
    }
  };

  const handleDeleteComboSale = async (id: number) => {
    try {
      const res = await fetch(`/api/combos/sales/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setComboSales((prev) => prev.filter((x) => x.id !== id));
      }
    } catch {}
  };

  const handleSaveComponentMapping = async (comboId: number) => {
    try {
      const res = await fetch(`/api/combos/offer/${comboId}/components`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editComps),
      });
      if (res.ok) {
        setCombos((prev) =>
          prev.map((c) => (c.id === comboId ? { ...c, components: editComps } : c))
        );
        setEditingComboId(null);
      }
    } catch {}
  };

  const selectedFoodDef = useMemo(
    () => foodItems.find((f) => f.name === reportFoodItem) || foodItems[0],
    [foodItems, reportFoodItem]
  );

  const report = useMemo(
    () =>
      computeIndividualFoodReport({
        foodItemName: selectedFoodDef?.name || reportFoodItem,
        category: selectedFoodDef?.category || 'French Fries',
        datasets,
        combos,
        comboSales,
        outletFilter: selectedOutlet,
        startDate: reportStartDate || undefined,
        endDate: reportEndDate || undefined,
      }),
    [selectedFoodDef, reportFoodItem, datasets, combos, comboSales, selectedOutlet, reportStartDate, reportEndDate]
  );

  const closingStock = openingStock + report.purchasedQty - report.totalConsumptionQty - wastageQty;

  if (mode === 'combos') {
    return (
      <div className="space-y-5">
        {/* Record Combo Sale Form */}
        <form
          onSubmit={handleRecordComboSale}
          className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-600" />
                <span>Record Combo Sale (Auto-Links to Individual Food Items)</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Selling any combo automatically updates its individual component quantities in Individual Food Item Reports.
              </p>
            </div>
            <span className="text-sm font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-xl">
              Price: ₹{computedComboPrice} × {saleQty} = ₹{fmtNum(computedComboPrice * saleQty)}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Outlet</label>
              <input
                list="combo-outlets-list"
                value={saleOutlet}
                onChange={(e) => setSaleOutlet(e.target.value)}
                placeholder="Select or type outlet"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                required
              />
              <datalist id="combo-outlets-list">
                {outlets.map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Sale Date</label>
              <input
                type="date"
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                required
              />
            </div>

            <div className="lg:col-span-2">
              <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Combo Offer (1–12)</label>
              <select
                value={saleComboId}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  setSaleComboId(id);
                  const found = combos.find((c) => c.id === id || c.combo_number === id);
                  if (found?.choice_config?.burger_flavours?.length) {
                    setSaleFlavour(found.choice_config.burger_flavours[0]);
                  }
                  if (found?.choice_config?.beverages?.length) {
                    setSaleBeverage(found.choice_config.beverages[0]);
                  }
                }}
                className="w-full px-3 py-2 text-sm font-semibold border border-slate-200 rounded-xl bg-white"
              >
                {combos.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} (₹{c.selling_price})
                  </option>
                ))}
              </select>
            </div>

            {selectedComboDef?.choice_config?.burger_flavours?.length ? (
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Burger Flavour</label>
                <select
                  value={saleFlavour}
                  onChange={(e) => setSaleFlavour(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  {selectedComboDef.choice_config.burger_flavours.map((fl) => (
                    <option key={fl} value={fl}>{fl}</option>
                  ))}
                </select>
              </div>
            ) : selectedComboDef?.choice_config?.beverages?.length ? (
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Beverage Choice</label>
                <select
                  value={saleBeverage}
                  onChange={(e) => setSaleBeverage(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  {selectedComboDef.choice_config.beverages.map((bv) => (
                    <option key={bv} value={bv}>{bv}</option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Components</label>
                <div className="px-3 py-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl truncate">
                  {selectedComboDef?.components.length || 0} items mapped
                </div>
              </div>
            )}

            <div className="flex items-end gap-2">
              <div className="w-24">
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Qty</label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={saleQty}
                  onChange={(e) => setSaleQty(Math.max(1, Number(e.target.value)))}
                  className="w-full px-3 py-2 text-sm font-bold border border-slate-200 rounded-xl bg-white"
                />
              </div>
              <button
                type="submit"
                disabled={savingSale}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{savingSale ? 'Saving...' : 'Sell Combo'}</span>
              </button>
            </div>
          </div>

          {selectedComboDef?.choice_config?.burger_flavours?.length && selectedComboDef?.choice_config?.beverages?.length ? (
            <div className="max-w-xs">
              <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Beverage Choice</label>
              <select
                value={saleBeverage}
                onChange={(e) => setSaleBeverage(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
              >
                {selectedComboDef.choice_config.beverages.map((bv) => (
                  <option key={bv} value={bv}>{bv}</option>
                ))}
              </select>
            </div>
          ) : null}
        </form>

        {/* All 12 Combos & Component Mapping Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {combos.map((c) => {
            const isEditing = editingComboId === c.id;
            return (
              <div key={c.id} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                      Combo #{c.combo_number}
                    </span>
                    <h4 className="font-bold text-slate-900 text-sm mt-1">{c.name}</h4>
                    <p className="text-xs text-slate-500 mt-0.5">{c.description}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base font-extrabold text-emerald-700">₹{c.selling_price}</div>
                    {!isEditing ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingComboId(c.id);
                          setEditComps(c.components.map((x) => ({ ...x })));
                        }}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" /> Edit Mapping
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSaveComponentMapping(c.id)}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                      >
                        <Check className="w-3 h-3" /> Save
                      </button>
                    )}
                  </div>
                </div>

                {!isEditing ? (
                  <div className="flex flex-wrap gap-1.5">
                    {c.components.map((cp, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800"
                      >
                        <span className="font-bold text-indigo-700">{cp.quantity} {cp.unit}</span>
                        <span>{cp.food_item_name}</span>
                        {cp.variant_choice && (
                          <span className="text-[10px] text-slate-500">({cp.variant_choice})</span>
                        )}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2 border-t border-slate-100 pt-2">
                    {editComps.map((cp, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <select
                          value={cp.food_item_name}
                          onChange={(e) =>
                            setEditComps((prev) =>
                              prev.map((row, rIdx) => (rIdx === idx ? { ...row, food_item_name: e.target.value } : row))
                            )
                          }
                          className="col-span-6 px-2 py-1 text-xs border border-slate-200 rounded-lg"
                        >
                          {foodItems.map((fi) => (
                            <option key={fi.name} value={fi.name}>{fi.name}</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={0.1}
                          step="any"
                          value={cp.quantity}
                          onChange={(e) =>
                            setEditComps((prev) =>
                              prev.map((row, rIdx) => (rIdx === idx ? { ...row, quantity: Number(e.target.value) } : row))
                            )
                          }
                          className="col-span-3 px-2 py-1 text-xs border border-slate-200 rounded-lg"
                        />
                        <input
                          type="text"
                          value={cp.unit}
                          onChange={(e) =>
                            setEditComps((prev) =>
                              prev.map((row, rIdx) => (rIdx === idx ? { ...row, unit: e.target.value } : row))
                            )
                          }
                          className="col-span-2 px-2 py-1 text-xs border border-slate-200 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => setEditComps((prev) => prev.filter((_, rIdx) => rIdx !== idx))}
                          className="col-span-1 text-rose-600 hover:text-rose-800 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setEditComps((prev) => [
                          ...prev,
                          { food_item_name: foodItems[0]?.name || 'Cheezy Burger', quantity: 1, unit: 'pcs' },
                        ])
                      }
                      className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer"
                    >
                      + Add Component
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Recorded Combo Sales History */}
        {comboSales.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 font-bold text-xs uppercase text-slate-600">
              Recorded Combo Sales ({comboSales.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Outlet</th>
                    <th className="py-2.5 px-4">Combo</th>
                    <th className="py-2.5 px-4">Choices</th>
                    <th className="py-2.5 px-4 text-right">Qty</th>
                    <th className="py-2.5 px-4 text-right">Amount (₹)</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {comboSales.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 text-xs text-slate-600">{s.sale_date}</td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{s.outlet_name}</td>
                      <td className="py-2.5 px-4 text-slate-800">{s.combo_name}</td>
                      <td className="py-2.5 px-4 text-xs text-slate-500">
                        {[s.selected_variants?.flavour, s.selected_variants?.beverage].filter(Boolean).join(' • ') || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-bold text-indigo-700">{fmtNum(s.quantity)}</td>
                      <td className="py-2.5 px-4 text-right font-bold text-emerald-700">₹{fmtNum(s.total_amount)}</td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteComboSale(s.id)}
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // mode === 'item_reports'
  return (
    <div className="space-y-5">
      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap items-end gap-3">
        <div className="min-w-[240px] flex-1">
          <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">
            Select Individual Food Item
          </label>
          <select
            value={reportFoodItem}
            onChange={(e) => setReportFoodItem(e.target.value)}
            className="w-full px-3.5 py-2 text-sm font-semibold border border-slate-200 rounded-xl bg-white"
          >
            {foodItems.map((fi) => (
              <option key={fi.name} value={fi.name}>
                {fi.name} ({fi.category} — ₹{fi.selling_price})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
            <Calendar className="w-3 h-3" /> Start Date
          </label>
          <input
            type="date"
            value={reportStartDate}
            onChange={(e) => setReportStartDate(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
          />
        </div>

        <div>
          <label className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
            <Calendar className="w-3 h-3" /> End Date
          </label>
          <input
            type="date"
            value={reportEndDate}
            onChange={(e) => setReportEndDate(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
          />
        </div>

        <div>
          <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Opening Stock</label>
          <input
            type="number"
            min={0}
            value={openingStock}
            onChange={(e) => setOpeningStock(Number(e.target.value) || 0)}
            className="w-28 px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
          />
        </div>

        <div>
          <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Wastage</label>
          <input
            type="number"
            min={0}
            value={wastageQty}
            onChange={(e) => setWastageQty(Number(e.target.value) || 0)}
            className="w-24 px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
          />
        </div>
      </div>

      {report.foodItemName.toLowerCase() === 'loaded fries' && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 text-xs font-semibold text-amber-900">
          Loaded Fries (₹70) — Individual Menu Item: French Fries + Any 2 Dips of Your Choice. Recorded as an independent product (not a combo).
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase text-slate-500">
            <span>Individual Sold</span>
            <Utensils className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <div className="text-xl font-extrabold text-emerald-700 mt-1">
            {fmtNum(report.individualQty)} {report.unit}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Rev: ₹{fmtNum(report.individualAmount)}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase text-slate-500">
            <span>Via Combos</span>
            <Layers className="w-3.5 h-3.5 text-indigo-500" />
          </div>
          <div className="text-xl font-extrabold text-indigo-700 mt-1">
            {fmtNum(report.comboQty)} {report.unit}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{report.matchingCombos.length} combos linked</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-500">Total Consumption</div>
          <div className="text-xl font-extrabold text-slate-900 mt-1">
            {fmtNum(report.totalConsumptionQty)} {report.unit}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Individual + Combo</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase text-slate-500">
            <span>Purchased Qty</span>
            <Package className="w-3.5 h-3.5 text-amber-500" />
          </div>
          <div className="text-xl font-extrabold text-amber-700 mt-1">{fmtNum(report.purchasedQty)}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Opening: {fmtNum(openingStock)}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-500">Wastage</div>
          <div className="text-xl font-extrabold text-rose-700 mt-1">{fmtNum(wastageQty)}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Recorded loss</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-500">Closing Stock</div>
          <div className={`text-xl font-extrabold mt-1 ${closingStock >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {fmtNum(closingStock)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Open + Purch − Used − Waste</div>
        </div>
      </div>

      {/* Combo-Wise Breakdown Table */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <span className="font-bold text-xs uppercase text-slate-700">
              {report.foodItemName} — Individual &amp; Combo-Wise Sales Breakdown
            </span>
            <span className="text-xs font-semibold text-slate-500">
              Outlet: {selectedOutlet === '__ALL__' ? 'All Outlets' : selectedOutlet}
            </span>
          </div>
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
              <tr>
                <th className="py-2.5 px-4">Source</th>
                <th className="py-2.5 px-4 text-right">Combos / Orders</th>
                <th className="py-2.5 px-4 text-right">Component Consumption</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.breakdown.map((row, idx) => (
                <tr key={idx} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-semibold text-slate-900">{row.source}</td>
                  <td className="py-2.5 px-4 text-right text-slate-600">{fmtNum(row.comboCount)}</td>
                  <td className="py-2.5 px-4 text-right font-bold text-indigo-700">
                    {fmtNum(row.componentQty)} {row.unit}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-900 text-white text-xs font-bold">
              <tr>
                <td colSpan={2} className="py-3 px-4">Total {report.foodItemName} Consumption</td>
                <td className="py-3 px-4 text-right font-mono text-emerald-300">
                  {fmtNum(report.totalConsumptionQty)} {report.unit}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="font-bold text-xs uppercase text-slate-600 border-b border-slate-100 pb-2">
            Combos Including {report.foodItemName} ({report.matchingCombos.length})
          </div>
          {report.matchingCombos.length === 0 ? (
            <p className="text-xs text-slate-500">
              No combos include this item — it is sold only as an individual menu item.
            </p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {report.matchingCombos.map((c) => (
                <div key={c.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <div className="font-bold text-slate-900">{c.name}</div>
                  <div className="text-slate-500 mt-0.5">₹{c.selling_price}</div>
                </div>
              ))}
            </div>
          )}
          <div className="pt-2 border-t border-slate-100">
            <div className="text-[11px] font-bold uppercase text-slate-500 mb-1">Burger Flavours Supported</div>
            <div className="flex flex-wrap gap-1">
              {BURGER_FLAVOURS.map((fl) => (
                <span key={fl} className="px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-semibold text-slate-700">
                  {fl}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
