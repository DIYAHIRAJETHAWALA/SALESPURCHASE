import React, { useEffect, useMemo, useState } from 'react';
import {
  Store,
  Layers,
  Calendar,
  Search,
  Plus,
  Trash2,
  Save,
  Download,
  Upload,
  ChefHat,
  ShoppingCart,
  BarChart3,
  AlertTriangle,
  PackageCheck,
} from 'lucide-react';
import { fuzzyMatch } from '../utils/fuzzySearch';

interface BootstrapData {
  outlets: Array<{ id: number; name: string; code?: string | null }>;
  categories: Array<{ id: number; name: string; description?: string | null }>;
  food_items: Array<{ id: number; category_id: number; name: string }>;
  variants: Array<{ id: number; food_item_id: number; variant_name: string; sale_price?: number | null }>;
  raw_materials: Array<{ id: number; name: string; default_unit: string }>;
  suppliers: Array<{ id: number; name: string }>;
  date_ranges: Array<{ start_date: string; end_date: string; source_file: string }>;
}

interface DashboardResponse {
  summary: {
    total_qty_sold: number;
    total_sales_amount: number;
    total_purchase_amount: number | null;
    total_making_cost: number | null;
    estimated_gross_profit: number | null;
  };
  variant_sales: Array<{
    variant_id: number;
    food_item_id: number;
    food_item_name: string;
    category_name: string;
    variant_name: string;
    qty_sold: number;
    sales_amount: number;
  }>;
  variant_recipes: Array<{
    variant_id: number;
    label: string;
    has_recipe: boolean;
    ingredients: Array<{
      raw_material_id: number;
      raw_material_name: string;
      qty_per_unit: number;
      unit: string;
      total_consumed_display: string;
    }>;
  }>;
  ingredient_comparison: Array<{
    raw_material_id: number;
    raw_material_name: string;
    required_display: string;
    purchased_display: string;
    consumed_display: string;
    wastage_display: string;
    remaining_display: string;
    making_cost: number | null;
  }>;
  outlet_comparison: Array<{
    outlet_id: number;
    outlet_name: string;
    qty_sold: number;
    sales_amount: number;
  }>;
}

interface PurchaseRow {
  id: number;
  outlet_id: number;
  outlet_name: string;
  raw_material_name: string;
  purchase_date: string;
  quantity: number;
  unit: string;
  rate: number | null;
  total_amount: number | null;
  supplier_name: string | null;
}

interface WastageRow {
  id: number;
  outlet_id: number;
  outlet_name: string;
  raw_material_name: string;
  wastage_date: string;
  quantity: number;
  unit: string;
  reason: string | null;
}

type TabId = 'overview' | 'recipes' | 'purchases' | 'comparison' | 'catalog';

const REPORT_TYPES = [
  { id: 'location_sales', label: '1. Location-Wise Sales Report' },
  { id: 'item_sales', label: '2. Individual Item Sales Report' },
  { id: 'variant_sales', label: '3. Item Size-Wise Sales Report' },
  { id: 'purchases', label: '4. Raw Material Purchase Report' },
  { id: 'recipes', label: '5. Individual Recipe Report' },
  { id: 'consumption', label: '6. Ingredient Consumption Report' },
  { id: 'sales_vs_purchase', label: '7. Sales vs Purchase Report' },
  { id: 'making_cost', label: '8. Making Cost Report' },
  { id: 'wastage', label: '9. Wastage Report' },
  { id: 'remaining_stock', label: '10. Remaining Stock Report' },
  { id: 'outlet_profit', label: '11. Outlet-Wise Profit Report' },
];

const fmtCurr = (v: number | null | undefined) =>
  v === null || v === undefined
    ? 'Missing Data'
    : `₹${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

export const OutletManagementPage: React.FC = () => {
  const [boot, setBoot] = useState<BootstrapData | null>(null);
  const [dash, setDash] = useState<DashboardResponse | null>(null);
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [wastage, setWastage] = useState<WastageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>('overview');

  // Filters
  const [outletId, setOutletId] = useState<string>('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [foodItemId, setFoodItemId] = useState<string>('');
  const [variantId, setVariantId] = useState<string>('');
  const [itemSearch, setItemSearch] = useState<string>('');
  const [periodPreset, setPeriodPreset] = useState<'all' | 'daily' | 'weekly' | 'monthly' | 'custom'>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  // Recipe editor state
  const [editVariantId, setEditVariantId] = useState<number | null>(null);
  const [recipeIngs, setRecipeIngs] = useState<Array<{ raw_material_name: string; quantity_required: number; unit: string }>>([]);
  const [recipeMsg, setRecipeMsg] = useState<string>('');

  // Purchase form state
  const [pOutletId, setPOutletId] = useState<string>('');
  const [pMaterial, setPMaterial] = useState<string>('');
  const [pDate, setPDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [pQty, setPQty] = useState<string>('');
  const [pUnit, setPUnit] = useState<string>('Litre');
  const [pRate, setPRate] = useState<string>('');
  const [pSupplier, setPSupplier] = useState<string>('');

  // Wastage form state
  const [wMaterial, setWMaterial] = useState<string>('');
  const [wDate, setWDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [wQty, setWQty] = useState<string>('');
  const [wUnit, setWUnit] = useState<string>('Gram');
  const [wReason, setWReason] = useState<string>('');

  // Catalog management state
  const [newCatName, setNewCatName] = useState<string>('');
  const [newItemCatId, setNewItemCatId] = useState<string>('');
  const [newItemName, setNewItemName] = useState<string>('');
  const [newVariantName, setNewVariantName] = useState<string>('Standard');
  const [newSalePrice, setNewSalePrice] = useState<string>('');
  const [csvMsg, setCsvMsg] = useState<string>('');

  const fetchBootstrap = async () => {
    const res = await fetch('/api/outlet-mgmt/bootstrap');
    if (res.ok) {
      const json: BootstrapData = await res.json();
      setBoot(json);
      if (!pOutletId && json.outlets.length > 0) setPOutletId(String(json.outlets[0].id));
      if (!newItemCatId && json.categories.length > 0) setNewItemCatId(String(json.categories[0].id));
    }
  };

  const fetchDashboard = async () => {
    const params = new URLSearchParams();
    if (outletId) params.set('outlet_id', outletId);
    if (categoryId) params.set('category_id', categoryId);
    if (foodItemId) params.set('food_item_id', foodItemId);
    if (variantId) params.set('variant_id', variantId);
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    const res = await fetch(`/api/outlet-mgmt/dashboard?${params.toString()}`);
    if (res.ok) setDash(await res.json());
  };

  const fetchPurchasesAndWastage = async () => {
    const q = outletId ? `?outlet_id=${outletId}` : '';
    const [pr, wr] = await Promise.all([
      fetch(`/api/outlet-mgmt/purchases${q}`),
      fetch(`/api/outlet-mgmt/wastage${q}`),
    ]);
    if (pr.ok) setPurchases(await pr.json());
    if (wr.ok) setWastage(await wr.json());
  };

  useEffect(() => {
    (async () => {
      setLoading(true);
      await fetchBootstrap();
      await Promise.all([fetchDashboard(), fetchPurchasesAndWastage()]);
      setLoading(false);
    })();
  }, []);

  useEffect(() => {
    if (!boot) return;
    fetchDashboard();
    fetchPurchasesAndWastage();
  }, [outletId, categoryId, foodItemId, variantId, startDate, endDate]);

  const filteredFoodItems = useMemo(() => {
    if (!boot) return [];
    return boot.food_items.filter((f) => {
      if (categoryId && String(f.category_id) !== categoryId) return false;
      if (itemSearch.trim() && !fuzzyMatch(itemSearch, f.name)) return false;
      return true;
    });
  }, [boot, categoryId, itemSearch]);

  const filteredVariants = useMemo(() => {
    if (!boot || !foodItemId) return [];
    return boot.variants.filter((v) => String(v.food_item_id) === foodItemId);
  }, [boot, foodItemId]);

  const handlePresetChange = (preset: 'all' | 'daily' | 'weekly' | 'monthly' | 'custom') => {
    setPeriodPreset(preset);
    const today = new Date();
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
    } else if (preset === 'daily') {
      setStartDate(fmt(today));
      setEndDate(fmt(today));
    } else if (preset === 'weekly') {
      const prev = new Date(today);
      prev.setDate(today.getDate() - 6);
      setStartDate(fmt(prev));
      setEndDate(fmt(today));
    } else if (preset === 'monthly') {
      const first = new Date(today.getFullYear(), today.getMonth(), 1);
      setStartDate(fmt(first));
      setEndDate(fmt(today));
    }
  };

  const loadRecipeForEdit = async (vId: number) => {
    setEditVariantId(vId);
    setRecipeMsg('');
    const res = await fetch(`/api/outlet-mgmt/recipes/${vId}`);
    if (res.ok) {
      const json = await res.json();
      setRecipeIngs(
        (json.ingredients || []).map((i: any) => ({
          raw_material_name: i.raw_material_name,
          quantity_required: i.quantity_required,
          unit: i.unit,
        }))
      );
    }
  };

  const handleSaveRecipe = async () => {
    if (!editVariantId) return;
    const res = await fetch(`/api/outlet-mgmt/recipes/${editVariantId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ingredients: recipeIngs }),
    });
    if (res.ok) {
      setRecipeMsg('Recipe saved! Future consumption calculations will use this updated recipe.');
      fetchDashboard();
      fetchBootstrap();
    }
  };

  const handleAddPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetOut = Number(pOutletId || outletId);
    if (!targetOut || !pMaterial.trim() || !pQty) return;
    const res = await fetch('/api/outlet-mgmt/purchases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        outlet_id: targetOut,
        raw_material_name: pMaterial,
        purchase_date: pDate,
        quantity: parseFloat(pQty),
        unit: pUnit,
        rate: pRate ? parseFloat(pRate) : null,
        supplier_name: pSupplier || null,
      }),
    });
    if (res.ok) {
      setPMaterial('');
      setPQty('');
      setPRate('');
      setPSupplier('');
      fetchDashboard();
      fetchPurchasesAndWastage();
      fetchBootstrap();
    }
  };

  const handleAddWastage = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetOut = Number(pOutletId || outletId);
    if (!targetOut || !wMaterial.trim() || !wQty) return;
    const res = await fetch('/api/outlet-mgmt/wastage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        outlet_id: targetOut,
        raw_material_name: wMaterial,
        wastage_date: wDate,
        quantity: parseFloat(wQty),
        unit: wUnit,
        reason: wReason || null,
      }),
    });
    if (res.ok) {
      setWMaterial('');
      setWQty('');
      setWReason('');
      fetchDashboard();
      fetchPurchasesAndWastage();
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    setCsvMsg('Importing Sales Excel/CSV...');
    const qs = startDate ? `?start_date=${startDate}&end_date=${endDate || startDate}` : '';
    const res = await fetch(`/api/outlet-mgmt/import-sales-csv${qs}`, { method: 'POST', body: fd });
    const json = await res.json();
    if (res.ok) {
      setCsvMsg(`Saved permanently: ${json.records_imported} sales rows across ${json.outlets_mapped} outlets (${json.start_date} to ${json.end_date}).`);
      await fetchBootstrap();
      await fetchDashboard();
    } else {
      setCsvMsg(json.detail || 'Sales import failed');
    }
    e.target.value = '';
  };

  const handlePurchaseExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    setCsvMsg('Importing Purchase Excel/CSV...');
    const qs = startDate ? `?purchase_date=${startDate}` : '';
    const res = await fetch(`/api/outlet-mgmt/import-purchase-excel${qs}`, { method: 'POST', body: fd });
    const json = await res.json();
    if (res.ok) {
      setCsvMsg(`Saved permanently: ${json.records_imported} purchase rows across ${json.outlets_mapped} outlets (${json.purchase_date}).`);
      await fetchBootstrap();
      await fetchDashboard();
      await fetchPurchasesAndWastage();
    } else {
      setCsvMsg(json.detail || 'Purchase import failed');
    }
    e.target.value = '';
  };

  const buildExportUrl = (reportType: string, fmt: 'xlsx' | 'csv') => {
    const params = new URLSearchParams({ report_type: reportType, fmt });
    if (outletId) params.set('outlet_id', outletId);
    if (categoryId) params.set('category_id', categoryId);
    if (foodItemId) params.set('food_item_id', foodItemId);
    if (variantId) params.set('variant_id', variantId);
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    return `/api/outlet-mgmt/export?${params.toString()}`;
  };

  if (loading && !boot) {
    return <div className="p-8 text-center text-slate-500 text-sm">Loading Outlet Item &amp; Recipe Management...</div>;
  }

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-blue-600 text-white">
            Relational Outlet BI
          </span>
          <h1 className="text-xl font-bold text-slate-900 mt-1 flex items-center gap-2">
            <Store className="w-5 h-5 text-blue-600" />
            <span>Outlet Item, Recipe, Purchase &amp; Stock Management</span>
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Select Location &rarr; Category &rarr; Individual Food Item &rarr; Size/Variant for Sales, Recipe, Consumption, Purchase &amp; Stock.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer shadow-xs">
            <Upload className="w-4 h-4" />
            <span>Upload Sales Excel / CSV</span>
            <input type="file" accept=".xlsx,.xlsm,.xls,.csv" onChange={handleCsvUpload} className="hidden" />
          </label>
          <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer shadow-xs">
            <Upload className="w-4 h-4" />
            <span>Upload Purchase Excel / CSV</span>
            <input type="file" accept=".xlsx,.xlsm,.xls,.csv" onChange={handlePurchaseExcelUpload} className="hidden" />
          </label>
        </div>
      </div>

      {csvMsg && (
        <div className="bg-blue-50 border border-blue-200 text-blue-800 px-4 py-2.5 rounded-xl text-xs font-semibold">
          {csvMsg}
        </div>
      )}

      {/* Global Filters Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div>
          <label className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
            <Store className="w-3 h-3 text-blue-600" /> Location / Outlet
          </label>
          <select
            value={outletId}
            onChange={(e) => {
              setOutletId(e.target.value);
              if (e.target.value) setPOutletId(e.target.value);
            }}
            className="w-full px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50"
          >
            <option value="">All Outlets ({boot?.outlets.length || 0})</option>
            {boot?.outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
            <Layers className="w-3 h-3 text-indigo-600" /> Category
          </label>
          <select
            value={categoryId}
            onChange={(e) => {
              setCategoryId(e.target.value);
              setFoodItemId('');
              setVariantId('');
            }}
            className="w-full px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50"
          >
            <option value="">All Categories</option>
            {boot?.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
            <Search className="w-3 h-3 text-slate-500" /> Search Item
          </label>
          <input
            type="text"
            value={itemSearch}
            onChange={(e) => setItemSearch(e.target.value)}
            placeholder="e.g. coffee, tikky, pizza..."
            className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
          />
        </div>

        <div>
          <label className="text-[10px] font-bold uppercase text-slate-500 mb-1 block">Food Item</label>
          <select
            value={foodItemId}
            onChange={(e) => {
              setFoodItemId(e.target.value);
              setVariantId('');
            }}
            className="w-full px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50"
          >
            <option value="">All Food Items ({filteredFoodItems.length})</option>
            {filteredFoodItems.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[10px] font-bold uppercase text-slate-500 mb-1 block">Size / Variant</label>
          <select
            value={variantId}
            onChange={(e) => setVariantId(e.target.value)}
            disabled={!foodItemId}
            className="w-full px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50 disabled:opacity-50"
          >
            <option value="">All Sizes / Variants</option>
            {filteredVariants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.variant_name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1 mb-1">
            <Calendar className="w-3 h-3 text-emerald-600" /> Date Range
          </label>
          <select
            value={periodPreset}
            onChange={(e) => handlePresetChange(e.target.value as any)}
            className="w-full px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50"
          >
            <option value="all">All Dates</option>
            <option value="daily">Daily (Today)</option>
            <option value="weekly">Weekly (Last 7d)</option>
            <option value="monthly">Monthly</option>
            <option value="custom">Custom Range</option>
          </select>
        </div>
      </div>

      {periodPreset === 'custom' && (
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-bold text-slate-600">From:</span>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="border rounded px-2 py-1" />
          <span className="font-bold text-slate-600">To:</span>
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="border rounded px-2 py-1" />
        </div>
      )}

      {/* Summary KPI Cards */}
      {dash && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase text-slate-500">Total Sold Qty</p>
            <p className="text-xl font-extrabold text-slate-900 mt-1">{dash.summary.total_qty_sold.toLocaleString()}</p>
          </div>
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase text-emerald-700">Total Sales Amount</p>
            <p className="text-xl font-extrabold text-emerald-900 mt-1">{fmtCurr(dash.summary.total_sales_amount)}</p>
          </div>
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase text-amber-700">Raw Material Purchased</p>
            <p className="text-xl font-extrabold text-amber-900 mt-1">{fmtCurr(dash.summary.total_purchase_amount)}</p>
          </div>
          <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase text-rose-700">Recipe Making Cost</p>
            <p className="text-xl font-extrabold text-rose-900 mt-1">{fmtCurr(dash.summary.total_making_cost)}</p>
          </div>
          <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase text-indigo-700">Estimated Gross Profit</p>
            <p className="text-xl font-extrabold text-indigo-900 mt-1">{fmtCurr(dash.summary.estimated_gross_profit)}</p>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 bg-white border border-slate-200 rounded-xl p-1.5 shadow-xs">
        {[
          { id: 'overview', label: 'Sales, Making & Stock', icon: PackageCheck },
          { id: 'recipes', label: 'Recipes & Editor', icon: ChefHat },
          { id: 'purchases', label: 'Purchase & Wastage Entry', icon: ShoppingCart },
          { id: 'comparison', label: 'Outlet Comparison', icon: BarChart3 },
          { id: 'catalog', label: 'Categories, Items & 11 Reports', icon: Download },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as TabId)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: Overview (Variant Sales + Ingredient Consumption vs Purchase vs Stock) */}
      {activeTab === 'overview' && dash && (
        <div className="space-y-4">
          {!outletId && dash.outlet_comparison.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-800">
                  All Outlets Summary ({dash.outlet_comparison.length} outlets — click an outlet to filter)
                </h2>
              </div>
              <div className="overflow-x-auto max-h-[300px]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-100 border-b text-[11px] font-bold uppercase text-slate-600">
                    <tr>
                      <th className="py-2 px-4">Location / Outlet</th>
                      <th className="py-2 px-4 text-right">Total Qty Sold</th>
                      <th className="py-2 px-4 text-right">Sales Amount (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dash.outlet_comparison.map((o) => (
                      <tr
                        key={o.outlet_id}
                        onClick={() => {
                          setOutletId(String(o.outlet_id));
                          setPOutletId(String(o.outlet_id));
                        }}
                        className="hover:bg-blue-50/50 cursor-pointer"
                      >
                        <td className="py-2 px-4 font-bold text-blue-700 hover:underline">{o.outlet_name}</td>
                        <td className="py-2 px-4 text-right font-bold">{o.qty_sold.toLocaleString()}</td>
                        <td className="py-2 px-4 text-right font-bold text-emerald-700">{fmtCurr(o.sales_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {(foodItemId || variantId) && dash.variant_recipes.some((vr) => vr.has_recipe) && (
            <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 space-y-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-800">
                Selected Item Recipe &amp; Per-Unit Making
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {dash.variant_recipes.filter((vr) => vr.has_recipe).map((vr) => (
                  <div key={vr.variant_id} className="bg-white border border-indigo-100 rounded-xl p-3">
                    <div className="font-bold text-xs text-slate-900 mb-1.5">{vr.label}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {vr.ingredients.map((ing) => (
                        <span key={ing.raw_material_id} className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 text-[11px] font-semibold">
                          {ing.raw_material_name}: {ing.qty_per_unit} {ing.unit}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-800">
                Individual Item &amp; Variant Sales (Small, Big &amp; Bigger Kept Separate)
              </h2>
              <span className="text-xs font-semibold text-slate-500">{dash.variant_sales.length} variants</span>
            </div>
            <div className="overflow-x-auto max-h-[380px]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Category</th>
                    <th className="py-2.5 px-4">Food Item</th>
                    <th className="py-2.5 px-4">Size / Variant</th>
                    <th className="py-2.5 px-4 text-right">Quantity Sold</th>
                    <th className="py-2.5 px-4 text-right">Sales Amount (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dash.variant_sales.map((v) => (
                    <tr key={v.variant_id} className="hover:bg-blue-50/40">
                      <td className="py-2 px-4 text-slate-600">{v.category_name}</td>
                      <td className="py-2 px-4 font-bold text-slate-900">{v.food_item_name}</td>
                      <td className="py-2 px-4">
                        <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-bold">{v.variant_name}</span>
                      </td>
                      <td className="py-2 px-4 text-right font-bold text-slate-900">{v.qty_sold.toLocaleString()}</td>
                      <td className="py-2 px-4 text-right font-bold text-emerald-700">{fmtCurr(v.sales_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-800">
                Sales vs Purchase vs Making Consumption &amp; Remaining Stock
              </h2>
              <span className="text-[11px] text-amber-700 font-semibold flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" /> Missing purchase entries display "Missing Data" (never faked)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Raw Material</th>
                    <th className="py-2.5 px-4 text-right">Required (Making)</th>
                    <th className="py-2.5 px-4 text-right">Purchased</th>
                    <th className="py-2.5 px-4 text-right">Consumed</th>
                    <th className="py-2.5 px-4 text-right">Wastage</th>
                    <th className="py-2.5 px-4 text-right">Remaining Stock</th>
                    <th className="py-2.5 px-4 text-right">Making Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dash.ingredient_comparison.map((c) => (
                    <tr key={c.raw_material_id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-bold text-slate-900">{c.raw_material_name}</td>
                      <td className="py-2.5 px-4 text-right font-semibold text-blue-700">{c.required_display}</td>
                      <td className={`py-2.5 px-4 text-right font-semibold ${c.purchased_display === 'Missing Data' ? 'text-amber-600' : 'text-slate-800'}`}>
                        {c.purchased_display}
                      </td>
                      <td className="py-2.5 px-4 text-right font-semibold text-slate-700">{c.consumed_display}</td>
                      <td className="py-2.5 px-4 text-right text-rose-600">{c.wastage_display}</td>
                      <td className={`py-2.5 px-4 text-right font-bold ${c.remaining_display === 'Missing Data' ? 'text-amber-600' : 'text-emerald-700'}`}>
                        {c.remaining_display}
                      </td>
                      <td className="py-2.5 px-4 text-right font-semibold text-slate-800">{fmtCurr(c.making_cost)}</td>
                    </tr>
                  ))}
                  {dash.ingredient_comparison.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        Select a food item or category with an active recipe to view ingredient consumption.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Recipes & Editor */}
      {activeTab === 'recipes' && dash && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Active Recipes (Click Edit to Modify)</h2>
            <div className="space-y-2 max-h-[550px] overflow-y-auto">
              {dash.variant_recipes.map((vr) => (
                <div key={vr.variant_id} className="border border-slate-200 rounded-xl p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-bold text-xs text-slate-900">{vr.label}</span>
                    <button
                      type="button"
                      onClick={() => loadRecipeForEdit(vr.variant_id)}
                      className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold"
                    >
                      Edit Recipe
                    </button>
                  </div>
                  {vr.ingredients.length > 0 ? (
                    <div className="grid grid-cols-3 gap-1 text-[11px] text-slate-600">
                      {vr.ingredients.map((ing) => (
                        <div key={ing.raw_material_id} className="bg-slate-50 px-2 py-1 rounded">
                          <span className="font-semibold text-slate-800">{ing.raw_material_name}</span>: {ing.qty_per_unit} {ing.unit}
                          <div className="text-[10px] text-blue-700">Used: {ing.total_consumed_display}</div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-amber-600">Missing Recipe — click Edit Recipe to add ingredients.</p>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
            <h2 className="text-sm font-bold text-slate-900">
              {editVariantId ? 'Edit Recipe Ingredients' : 'Select a Recipe on the Left to Edit'}
            </h2>
            {recipeMsg && <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs px-3 py-2 rounded-lg">{recipeMsg}</div>}
            {editVariantId && (
              <>
                <div className="space-y-2">
                  {recipeIngs.map((ing, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        list="rm-datalist"
                        value={ing.raw_material_name}
                        onChange={(e) => {
                          const next = [...recipeIngs];
                          next[idx].raw_material_name = e.target.value;
                          setRecipeIngs(next);
                        }}
                        placeholder="Ingredient name"
                        className="flex-1 px-2.5 py-1.5 text-xs border rounded-lg"
                      />
                      <input
                        type="number"
                        step="0.01"
                        value={ing.quantity_required}
                        onChange={(e) => {
                          const next = [...recipeIngs];
                          next[idx].quantity_required = parseFloat(e.target.value) || 0;
                          setRecipeIngs(next);
                        }}
                        className="w-24 px-2.5 py-1.5 text-xs border rounded-lg"
                      />
                      <select
                        value={ing.unit}
                        onChange={(e) => {
                          const next = [...recipeIngs];
                          next[idx].unit = e.target.value;
                          setRecipeIngs(next);
                        }}
                        className="px-2 py-1.5 text-xs border rounded-lg"
                      >
                        <option value="Gram">Gram</option>
                        <option value="KG">KG</option>
                        <option value="ML">ML</option>
                        <option value="Litre">Litre</option>
                        <option value="Piece">Piece</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => setRecipeIngs(recipeIngs.filter((_, i) => i !== idx))}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setRecipeIngs([...recipeIngs, { raw_material_name: '', quantity_required: 1, unit: 'Gram' }])}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Ingredient
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveRecipe}
                    className="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                  >
                    <Save className="w-3.5 h-3.5" /> Save Recipe
                  </button>
                </div>
              </>
            )}
            <datalist id="rm-datalist">
              {boot?.raw_materials.map((rm) => (
                <option key={rm.id} value={rm.name} />
              ))}
            </datalist>
          </div>
        </div>
      )}

      {/* TAB 3: Purchases & Wastage */}
      {activeTab === 'purchases' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form onSubmit={handleAddPurchase} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Record Raw Material Purchase</h2>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <select value={pOutletId} onChange={(e) => setPOutletId(e.target.value)} className="px-2.5 py-2 border rounded-lg col-span-2">
                {boot?.outlets.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
              <input type="text" list="rm-datalist" value={pMaterial} onChange={(e) => setPMaterial(e.target.value)} placeholder="Raw Material (e.g. COFFEE, MILK, BROWN BUN)" className="px-2.5 py-2 border rounded-lg" required />
              <input type="date" value={pDate} onChange={(e) => setPDate(e.target.value)} className="px-2.5 py-2 border rounded-lg" required />
              <input type="number" step="0.01" value={pQty} onChange={(e) => setPQty(e.target.value)} placeholder="Purchased Qty" className="px-2.5 py-2 border rounded-lg" required />
              <select value={pUnit} onChange={(e) => setPUnit(e.target.value)} className="px-2.5 py-2 border rounded-lg">
                <option value="Litre">Litre</option>
                <option value="ML">ML</option>
                <option value="KG">KG</option>
                <option value="Gram">Gram</option>
                <option value="Piece">Piece</option>
              </select>
              <input type="number" step="0.01" value={pRate} onChange={(e) => setPRate(e.target.value)} placeholder="Rate per Unit (₹)" className="px-2.5 py-2 border rounded-lg" />
              <input type="text" value={pSupplier} onChange={(e) => setPSupplier(e.target.value)} placeholder="Supplier Name" className="px-2.5 py-2 border rounded-lg" />
            </div>
            <button type="submit" className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold">
              Save Purchase
            </button>

            <div className="pt-2 max-h-64 overflow-y-auto border-t">
              <table className="w-full text-xs text-left">
                <thead className="text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-1.5">Outlet</th>
                    <th>Material</th>
                    <th className="text-right">Qty</th>
                    <th className="text-right">Amount</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {purchases.map((p) => (
                    <tr key={p.id}>
                      <td className="py-1.5">{p.outlet_name}</td>
                      <td className="font-semibold">{p.raw_material_name}</td>
                      <td className="text-right">{p.quantity} {p.unit}</td>
                      <td className="text-right">{fmtCurr(p.total_amount)}</td>
                      <td className="text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(`/api/outlet-mgmt/purchases/${p.id}`, { method: 'DELETE' });
                            fetchDashboard();
                            fetchPurchasesAndWastage();
                          }}
                          className="text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </form>

          <form onSubmit={handleAddWastage} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Record Raw Material Wastage</h2>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <input type="text" list="rm-datalist" value={wMaterial} onChange={(e) => setWMaterial(e.target.value)} placeholder="Raw Material" className="px-2.5 py-2 border rounded-lg" required />
              <input type="date" value={wDate} onChange={(e) => setWDate(e.target.value)} className="px-2.5 py-2 border rounded-lg" required />
              <input type="number" step="0.01" value={wQty} onChange={(e) => setWQty(e.target.value)} placeholder="Wastage Qty" className="px-2.5 py-2 border rounded-lg" required />
              <select value={wUnit} onChange={(e) => setWUnit(e.target.value)} className="px-2.5 py-2 border rounded-lg">
                <option value="Gram">Gram</option>
                <option value="KG">KG</option>
                <option value="ML">ML</option>
                <option value="Litre">Litre</option>
                <option value="Piece">Piece</option>
              </select>
              <input type="text" value={wReason} onChange={(e) => setWReason(e.target.value)} placeholder="Reason (optional)" className="px-2.5 py-2 border rounded-lg col-span-2" />
            </div>
            <button type="submit" className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold">
              Save Wastage
            </button>

            <div className="pt-2 max-h-64 overflow-y-auto border-t">
              <table className="w-full text-xs text-left">
                <thead className="text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-1.5">Outlet</th>
                    <th>Material</th>
                    <th className="text-right">Qty</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {wastage.map((w) => (
                    <tr key={w.id}>
                      <td className="py-1.5">{w.outlet_name}</td>
                      <td className="font-semibold">{w.raw_material_name}</td>
                      <td className="text-right">{w.quantity} {w.unit}</td>
                      <td>{w.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </form>
        </div>
      )}

      {/* TAB 4: Outlet Comparison */}
      {activeTab === 'comparison' && dash && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
            <h2 className="text-sm font-bold text-slate-800">Location-Wise Comparison for Selected Item / Category</h2>
          </div>
          <div className="overflow-x-auto max-h-[550px]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-slate-100 border-b text-[11px] font-bold uppercase text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Location / Outlet</th>
                  <th className="py-2.5 px-4 text-right">Qty Sold</th>
                  <th className="py-2.5 px-4 text-right">Sales Amount (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dash.outlet_comparison.map((o) => (
                  <tr
                    key={o.outlet_id}
                    onClick={() => {
                      setOutletId(String(o.outlet_id));
                      setActiveTab('overview');
                    }}
                    className="hover:bg-blue-50/50 cursor-pointer"
                  >
                    <td className="py-2.5 px-4 font-bold text-blue-700 hover:underline">{o.outlet_name}</td>
                    <td className="py-2.5 px-4 text-right font-bold">{o.qty_sold.toLocaleString()}</td>
                    <td className="py-2.5 px-4 text-right font-bold text-emerald-700">{fmtCurr(o.sales_amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: Categories, Items & 11 Downloadable Reports */}
      {activeTab === 'catalog' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-4">
            <h2 className="text-sm font-bold text-slate-900">Manage Categories &amp; Food Items</h2>
            <div className="flex gap-2">
              <input type="text" value={newCatName} onChange={(e) => setNewCatName(e.target.value)} placeholder="New Category Name" className="flex-1 px-2.5 py-2 text-xs border rounded-lg" />
              <button
                type="button"
                onClick={async () => {
                  if (!newCatName.trim()) return;
                  await fetch('/api/outlet-mgmt/categories', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: newCatName }),
                  });
                  setNewCatName('');
                  fetchBootstrap();
                }}
                className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold"
              >
                Add Category
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t text-xs">
              <select value={newItemCatId} onChange={(e) => setNewItemCatId(e.target.value)} className="px-2.5 py-2 border rounded-lg">
                {boot?.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <input type="text" value={newItemName} onChange={(e) => setNewItemName(e.target.value)} placeholder="Food Item Name" className="px-2.5 py-2 border rounded-lg" />
              <input type="text" value={newVariantName} onChange={(e) => setNewVariantName(e.target.value)} placeholder="Variant (Small / Big / Standard)" className="px-2.5 py-2 border rounded-lg" />
              <input type="number" value={newSalePrice} onChange={(e) => setNewSalePrice(e.target.value)} placeholder="Sale Price (₹)" className="px-2.5 py-2 border rounded-lg" />
              <button
                type="button"
                onClick={async () => {
                  if (!newItemName.trim() || !newItemCatId) return;
                  await fetch('/api/outlet-mgmt/items', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      category_id: Number(newItemCatId),
                      name: newItemName,
                      variant_name: newVariantName || 'Standard',
                      sale_price: newSalePrice ? parseFloat(newSalePrice) : null,
                    }),
                  });
                  setNewItemName('');
                  setNewSalePrice('');
                  fetchBootstrap();
                  fetchDashboard();
                }}
                className="col-span-2 py-2 rounded-lg bg-blue-600 text-white font-bold"
              >
                Add Food Item &amp; Variant
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-2">
            <h2 className="text-sm font-bold text-slate-900 mb-2">Download Reports (Excel &amp; CSV)</h2>
            <div className="divide-y max-h-[420px] overflow-y-auto">
              {REPORT_TYPES.map((rep) => (
                <div key={rep.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800">{rep.label}</span>
                  <div className="flex gap-1.5">
                    <a
                      href={buildExportUrl(rep.id, 'xlsx')}
                      className="px-2.5 py-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold"
                    >
                      Excel
                    </a>
                    <a
                      href={buildExportUrl(rep.id, 'csv')}
                      className="px-2.5 py-1 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold"
                    >
                      CSV
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
