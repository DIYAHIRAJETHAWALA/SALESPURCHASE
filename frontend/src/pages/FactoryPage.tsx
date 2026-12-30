import React, { useEffect, useMemo, useState } from 'react';
import {
  Factory,
  Zap,
  RefreshCw,
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  Download,
  Search,
  Store,
  Package,
  IndianRupee,
  Layers,
  ChefHat,
  Info,
} from 'lucide-react';
import {
  CustomRecipe,
  CustomRecipeIngredient,
  FactoryFranchiseData,
  FactorySaleRecord,
  fetchFactoryFranchiseData,
  syncFactoryFranchiseData,
  addFactorySale,
  updateFactorySale,
  deleteFactorySale,
  saveCustomRecipe,
  deleteCustomRecipe,
} from '../api';
import { fuzzyMatch } from '../utils/fuzzySearch';
import { DEFAULT_RECIPE_BOM, findMatchingRecipe, RecipeBomItem } from '../utils/recipeBom';
import { RecipeModal } from '../components/RecipeModal';
import { getClientId, clientHeaders } from '../utils/clientId';
import { useUploadedData } from '../context/UploadedDataContext';
import { buildFactoryFranchiseFromDatasets, compactDatasetsForSync } from '../utils/clientFactoryFranchise';

type FactoryTab = 'by_mf' | 'by_franchise' | 'by_material' | 'recipes' | 'entries';

const UNIT_OPTIONS = ['g', 'kg', 'ml', 'L', 'pack', 'piece'] as const;
const RECIPE_CATEGORY_OPTIONS = [
  'Burgers',
  'Sandwiches',
  'French Fries',
  'Beverages',
  'Pizzas',
  'Garlic Bread',
];

const emptyRecipeForm = () => ({
  name: '',
  category: 'Burgers',
  size: 'Standard',
  cheese: 'No Cheese',
  sale_price: 50,
  ingredients: [
    { name: 'Bun / Bread', qty_per_unit: 1, unit: 'piece', cost: 6 },
    { name: 'Patty / Tikki', qty_per_unit: 1, unit: 'piece', cost: 6 },
  ] as CustomRecipeIngredient[],
});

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

const emptyForm = (): Omit<FactorySaleRecord, 'id' | 'source'> => ({
  period: 'Manual Entry',
  outlet: '',
  raw_material: '',
  category: 'Raw Material',
  qty: 0,
  packs: null,
  unit: 'Units',
  amount: 0,
});

export const FactoryPage: React.FC = () => {
  const { datasets } = useUploadedData();
  const [data, setData] = useState<FactoryFranchiseData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [activeTab, setActiveTab] = useState<FactoryTab>('by_mf');
  const [selectedKpiInfo, setSelectedKpiInfo] = useState<
    'rm_qty' | 'dispatch_val' | 'franchises' | 'materials' | null
  >(null);

  // Filters
  const [selectedFranchise, setSelectedFranchise] = useState<string>('__ALL__');
  const [selectedOutlet, setSelectedOutlet] = useState<string>('__ALL__');
  const [selectedPeriod, setSelectedPeriod] = useState<string>('__ALL__');
  const [selectedCategory, setSelectedCategory] = useState<string>('__ALL__');
  const [searchText, setSearchText] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const pageSize = 100;

  // Add / Edit state
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [addForm, setAddForm] = useState(emptyForm());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState(emptyForm());
  const [saving, setSaving] = useState<boolean>(false);

  // Food Items & Recipes state
  const [dbRecipeBom, setDbRecipeBom] = useState<RecipeBomItem[]>([]);
  const [recipeCategory, setRecipeCategory] = useState<string>('All');
  const [showAddRecipeForm, setShowAddRecipeForm] = useState<boolean>(false);
  const [recipeForm, setRecipeForm] = useState(emptyRecipeForm());
  const [modalRecipe, setModalRecipe] = useState<{
    recipe: RecipeBomItem | null;
    clickedItemName: string;
    qtySold: number;
    outletName?: string;
  } | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      fetchFactoryFranchiseData(),
      fetch('/api/analytics/recipe-bom')
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
    ])
      .then(async ([res, bomJson]) => {
        if (bomJson && Array.isArray(bomJson.recipes) && bomJson.recipes.length > 0) {
          setDbRecipeBom(bomJson.recipes);
        }
        if (res.factory_sales.length === 0 && datasets.length > 0) {
          // Immediately show data built from SP Difference uploads, and sync backend in background
          setData(buildFactoryFranchiseFromDatasets(datasets, res));
          try {
            await fetch('/api/saved', {
              method: 'PUT',
              headers: clientHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({ datasets: compactDatasetsForSync(datasets) }),
            });
            const synced = await syncFactoryFranchiseData(false);
            if (synced.factory_sales.length > 0) setData(synced);
          } catch {}
          return;
        }
        setData(res);
      })
      .catch((e) => setError(e.message || 'Failed to load data'))
      .finally(() => setLoading(false));
  }, [datasets]);

  const handleOneClickSync = async () => {
    setSyncing(true);
    setError('');
    try {
      const res = await syncFactoryFranchiseData(false);
      setData(res);
      setPage(1);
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
        data.factory_sales
          .filter((r) => (r.franchise || 'Other / Direct') === selectedFranchise)
          .map((r) => r.outlet)
      )
    ).sort();
  }, [data, selectedFranchise]);

  const filteredRecords = useMemo(() => {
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
          !fuzzyMatch(q, r.category) &&
          !fuzzyMatch(q, r.period)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [data, selectedFranchise, selectedOutlet, selectedPeriod, selectedCategory, searchText]);

  const kpis = useMemo(() => {
    const totalQty = filteredRecords.reduce((s, r) => s + (r.qty || 0), 0);
    const totalPacks = filteredRecords.reduce((s, r) => s + (r.packs || 0), 0);
    const totalAmt = filteredRecords.reduce((s, r) => s + (r.amount || 0), 0);
    const uniqueOutlets = new Set(filteredRecords.map((r) => r.outlet)).size;
    const uniqueMaterials = new Set(filteredRecords.map((r) => r.raw_material)).size;
    return { totalQty, totalPacks, totalAmt, uniqueOutlets, uniqueMaterials };
  }, [filteredRecords]);

  // Group by Master Franchise (MF)
  const byMasterFranchise = useMemo(() => {
    const map = new Map<
      string,
      {
        franchise: string;
        totalQty: number;
        totalPacks: number;
        totalAmount: number;
        outlets: Set<string>;
        materials: Set<string>;
      }
    >();
    for (const r of filteredRecords) {
      const mf = r.franchise || 'Other / Direct';
      const cur = map.get(mf) || {
        franchise: mf,
        totalQty: 0,
        totalPacks: 0,
        totalAmount: 0,
        outlets: new Set<string>(),
        materials: new Set<string>(),
      };
      cur.totalQty += r.qty || 0;
      cur.totalPacks += r.packs || 0;
      cur.totalAmount += r.amount || 0;
      cur.outlets.add(r.outlet);
      cur.materials.add(r.raw_material);
      map.set(mf, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount || b.totalQty - a.totalQty);
  }, [filteredRecords]);

  // Group by Outlet
  const byFranchise = useMemo(() => {
    const map = new Map<
      string,
      {
        outlet: string;
        totalQty: number;
        totalPacks: number;
        totalAmount: number;
        entryCount: number;
        materials: Set<string>;
      }
    >();
    for (const r of filteredRecords) {
      const cur = map.get(r.outlet) || {
        outlet: r.outlet,
        totalQty: 0,
        totalPacks: 0,
        totalAmount: 0,
        entryCount: 0,
        materials: new Set<string>(),
      };
      cur.totalQty += r.qty || 0;
      cur.totalPacks += r.packs || 0;
      cur.totalAmount += r.amount || 0;
      cur.entryCount += 1;
      cur.materials.add(r.raw_material);
      map.set(r.outlet, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount || b.totalQty - a.totalQty);
  }, [filteredRecords]);

  // Food Items & Recipes (merged for Factory page)
  const allRecipes = useMemo<(RecipeBomItem & { id?: string; is_custom?: boolean; customIngredients?: CustomRecipeIngredient[] })[]>(() => {
    const customList = (data?.custom_recipes || []).map((cr: CustomRecipe) => ({
      id: cr.id,
      name: cr.name,
      category: cr.category,
      size: cr.size,
      cheese: cr.cheese,
      ingredients: cr.ingredients.map((i) => ({ name: i.name, cost: i.cost })),
      customIngredients: cr.ingredients,
      making_cost: cr.making_cost,
      sale_price: cr.sale_price,
      profit: cr.profit,
      rm_pct: cr.rm_pct,
      margin_pct: cr.margin_pct,
      classification: cr.classification,
      is_custom: true,
    }));
    const baseBom = dbRecipeBom.length > 0 ? dbRecipeBom : DEFAULT_RECIPE_BOM;
    const customNames = new Set(customList.map((c) => c.name.toLowerCase()));
    return [...customList, ...baseBom.filter((b) => !customNames.has(b.name.toLowerCase()))];
  }, [data?.custom_recipes, dbRecipeBom]);

  const allRawMaterialOptions = useMemo(() => {
    const set = new Map<string, string>();
    for (const r of data?.factory_sales || []) {
      const m = (r.raw_material || '').trim();
      if (m && !set.has(m.toLowerCase())) set.set(m.toLowerCase(), m);
    }
    for (const rec of allRecipes) {
      const ings = rec.customIngredients || rec.ingredients;
      for (const ing of ings) {
        const m = (ing.name || '').trim();
        if (m && !set.has(m.toLowerCase())) set.set(m.toLowerCase(), m);
      }
    }
    return Array.from(set.values()).sort((a, b) => a.localeCompare(b));
  }, [data?.factory_sales, allRecipes]);

  // Group by Raw Material (Factory sales + EVERY raw material from all recipes)
  const byMaterial = useMemo(() => {
    const map = new Map<
      string,
      {
        raw_material: string;
        category: string;
        unit: string;
        totalQty: number;
        totalPacks: number;
        totalAmount: number;
        outlets: Set<string>;
        usedInItems: Set<string>;
      }
    >();
    for (const r of filteredRecords) {
      const key = r.raw_material.trim().toLowerCase();
      const cur = map.get(key) || {
        raw_material: r.raw_material.trim(),
        category: r.category,
        unit: r.unit,
        totalQty: 0,
        totalPacks: 0,
        totalAmount: 0,
        outlets: new Set<string>(),
        usedInItems: new Set<string>(),
      };
      cur.totalQty += r.qty || 0;
      cur.totalPacks += r.packs || 0;
      cur.totalAmount += r.amount || 0;
      cur.outlets.add(r.outlet);
      map.set(key, cur);
    }
    // Include every raw material name from all food recipes
    for (const rec of allRecipes) {
      const ingList = rec.customIngredients || rec.ingredients;
      for (const ing of ingList) {
        const name = ing.name.trim();
        if (!name) continue;
        const key = name.toLowerCase();
        if (selectedCategory !== '__ALL__' && key !== selectedCategory.toLowerCase() && !key.includes(selectedCategory.toLowerCase())) continue;
        if (searchText.trim() && !fuzzyMatch(searchText.trim(), name, rec.category)) continue;
        const cur = map.get(key) || {
          raw_material: name,
          category: rec.category,
          unit: (ing as any).unit || 'Units',
          totalQty: 0,
          totalPacks: 0,
          totalAmount: 0,
          outlets: new Set<string>(),
          usedInItems: new Set<string>(),
        };
        cur.usedInItems.add(rec.name);
        map.set(key, cur);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount || b.totalQty - a.totalQty || a.raw_material.localeCompare(b.raw_material));
  }, [filteredRecords, allRecipes, searchText, selectedCategory]);

  const recipeCategories = useMemo(() => ['All', ...Array.from(new Set(allRecipes.map((r) => r.category)))], [allRecipes]);

  const filteredFranchiseSales = useMemo(() => {
    const rows = data?.franchise_sales || [];
    return rows.filter((r) => {
      if (selectedFranchise !== '__ALL__' && (r.franchise || 'Other / Direct') !== selectedFranchise) return false;
      if (selectedOutlet !== '__ALL__' && r.outlet !== selectedOutlet) return false;
      if (selectedPeriod !== '__ALL__' && r.period !== selectedPeriod) return false;
      return true;
    });
  }, [data, selectedFranchise, selectedOutlet, selectedPeriod]);

  const recipeTableRows = useMemo(() => {
    return allRecipes
      .filter((rec) => {
        if (recipeCategory !== 'All' && rec.category.toLowerCase() !== recipeCategory.toLowerCase()) return false;
        if (searchText.trim() && !fuzzyMatch(searchText.trim(), rec.name, rec.category)) return false;
        return true;
      })
      .map((rec) => {
        const matchedSales = filteredFranchiseSales.filter((s) => {
          const m = findMatchingRecipe(s.food_item, [rec]);
          return m !== null || s.food_item.toLowerCase().trim() === rec.name.toLowerCase().trim();
        });
        const qtySold = matchedSales.reduce((sum, s) => sum + (s.total_qty || 0), 0);
        const outletsMaking = Array.from(new Set(matchedSales.map((s) => s.outlet)));
        const effQty = qtySold > 0 ? qtySold : 1;
        const totalMaking = rec.making_cost * effQty;
        const totalSale = matchedSales.reduce((sum, s) => sum + (s.sales_amount || 0), 0) || rec.sale_price * effQty;
        const totalProfit = totalSale - totalMaking;
        const marginPct = totalSale > 0 ? (totalProfit * 100) / totalSale : rec.margin_pct;
        return { recipe: rec, qtySold, hasSales: qtySold > 0, outletsMaking, totalMaking, totalSale, totalProfit, marginPct };
      });
  }, [allRecipes, filteredFranchiseSales, recipeCategory, searchText]);

  const handleAddRecipeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recipeForm.name.trim()) {
      setError('Please enter a Food Item / Recipe name.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await saveCustomRecipe(recipeForm);
      setData(res.data);
      setRecipeForm(emptyRecipeForm());
      setShowAddRecipeForm(false);
    } catch (e: any) {
      setError(e.message || 'Failed to save recipe');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRecipe = async (id: string) => {
    setSaving(true);
    setError('');
    try {
      const res = await deleteCustomRecipe(id);
      setData(res.data);
    } catch (e: any) {
      setError(e.message || 'Failed to delete recipe');
    } finally {
      setSaving(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const pagedRecords = filteredRecords.slice((page - 1) * pageSize, page * pageSize);

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addForm.outlet.trim() || !addForm.raw_material.trim()) {
      setError('Please enter both Franchise (Outlet) and Raw Material name.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await addFactorySale(addForm);
      setData(res.data);
      setAddForm(emptyForm());
      setShowAddForm(false);
    } catch (e: any) {
      setError(e.message || 'Failed to add record');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (r: FactorySaleRecord) => {
    setEditingId(r.id);
    setEditForm({
      period: r.period,
      outlet: r.outlet,
      raw_material: r.raw_material,
      category: r.category,
      qty: r.qty,
      packs: r.packs,
      unit: r.unit,
      amount: r.amount,
    });
  };

  const saveEdit = async (id: string) => {
    setSaving(true);
    setError('');
    try {
      const res = await updateFactorySale(id, editForm);
      setData(res.data);
      setEditingId(null);
    } catch (e: any) {
      setError(e.message || 'Failed to save changes');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setSaving(true);
    setError('');
    try {
      const res = await deleteFactorySale(id);
      setData(res.data);
    } catch (e: any) {
      setError(e.message || 'Failed to delete record');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Header + 1-Click Sync */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <Factory className="w-6 h-6 text-indigo-600" />
            <span>Factory — Raw Material Sales to Franchise</span>
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => {
              setActiveTab('recipes');
              setShowAddRecipeForm(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-amber-600 text-white font-semibold text-sm hover:bg-amber-700 transition-all cursor-pointer"
          >
            <ChefHat className="w-4 h-4" />
            <span>Add Recipe</span>
          </button>

          {data?.factory_sales && data.factory_sales.length > 0 && (
            <a
              href={`/api/factory-franchise/export?scope=factory&client_id=${encodeURIComponent(getClientId())}`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-semibold text-sm hover:bg-slate-200 transition-all"
            >
              <Download className="w-4 h-4" />
              <span>Export Excel</span>
            </a>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-xl text-sm flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError('')} className="text-rose-500 hover:text-rose-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Empty State */}
      {!loading && (!data || data.factory_sales.length === 0) && (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto">
            <Zap className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-slate-800">
            No Factory Sales data uploaded yet
          </h2>
          <p className="text-sm text-slate-500 max-w-lg mx-auto">
            Upload your Sales &amp; Purchase Excel files in the SP Difference page to automatically populate raw material sales and food item data.
          </p>
        </div>
      )}

      {/* Main Content */}
      {data && data.factory_sales.length > 0 && (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={() => setSelectedKpiInfo((v) => (v === 'rm_qty' ? null : 'rm_qty'))}
              className={`text-left bg-white border rounded-2xl p-4 shadow-xs transition-all cursor-pointer hover:shadow-md ${
                selectedKpiInfo === 'rm_qty' ? 'border-indigo-600 ring-2 ring-indigo-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>Raw Material Qty Sold</span>
                <span className="flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-slate-400" />
                  <Package className="w-4 h-4 text-indigo-500" />
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{fmtNum(kpis.totalQty)}</div>
              <div className="text-xs text-slate-500 mt-0.5">
                Packs: <span className="font-semibold text-slate-700">{fmtNum(kpis.totalPacks)}</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setSelectedKpiInfo((v) => (v === 'dispatch_val' ? null : 'dispatch_val'))}
              className={`text-left bg-white border rounded-2xl p-4 shadow-xs transition-all cursor-pointer hover:shadow-md ${
                selectedKpiInfo === 'dispatch_val' ? 'border-emerald-600 ring-2 ring-emerald-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>Factory Dispatch Value</span>
                <span className="flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-slate-400" />
                  <IndianRupee className="w-4 h-4 text-emerald-500" />
                </span>
              </div>
              <div className="text-2xl font-bold text-emerald-700 mt-1.5">{fmtCurr(kpis.totalAmt)}</div>
              <div className="text-xs text-slate-500 mt-0.5">Total billed to franchises</div>
            </button>

            <button
              type="button"
              onClick={() => setSelectedKpiInfo((v) => (v === 'franchises' ? null : 'franchises'))}
              className={`text-left bg-white border rounded-2xl p-4 shadow-xs transition-all cursor-pointer hover:shadow-md ${
                selectedKpiInfo === 'franchises' ? 'border-blue-600 ring-2 ring-blue-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>Franchises Supplied</span>
                <span className="flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-slate-400" />
                  <Store className="w-4 h-4 text-blue-500" />
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{kpis.uniqueOutlets}</div>
              <div className="text-xs text-slate-500 mt-0.5">Active outlets receiving stock</div>
            </button>

            <button
              type="button"
              onClick={() => setSelectedKpiInfo((v) => (v === 'materials' ? null : 'materials'))}
              className={`text-left bg-white border rounded-2xl p-4 shadow-xs transition-all cursor-pointer hover:shadow-md ${
                selectedKpiInfo === 'materials' ? 'border-amber-600 ring-2 ring-amber-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>Raw Materials</span>
                <span className="flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-slate-400" />
                  <Layers className="w-4 h-4 text-amber-500" />
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{kpis.uniqueMaterials}</div>
              <div className="text-xs text-slate-500 mt-0.5">{filteredRecords.length} dispatch entries</div>
            </button>
          </div>

          {/* Side-View Description Drawer */}
          {selectedKpiInfo && (() => {
            const infoMap = {
              rm_qty: {
                title: 'Raw Material Qty Sold',
                value: fmtNum(kpis.totalQty),
                sub: `Packs: ${fmtNum(kpis.totalPacks)}`,
                accent: 'text-indigo-700',
                purpose: 'Shows total raw material units/pieces/weight dispatched by the Factory to the selected Franchise outlets.',
                source: 'Calculated from the Purchase / Factory Dispatch Excel records uploaded in SP Difference plus any manual entries added on this page.',
                formula: `Sum of Qty across ${filteredRecords.length} dispatch entries = ${fmtNum(kpis.totalQty)} (Packs: ${fmtNum(kpis.totalPacks)})`,
              },
              dispatch_val: {
                title: 'Factory Dispatch Value',
                value: fmtCurr(kpis.totalAmt),
                sub: 'Total billed to franchises',
                accent: 'text-emerald-700',
                purpose: 'Shows the total rupee value of raw materials billed/dispatched by the Factory to Franchise outlets.',
                source: 'Sum of the Amount (₹) column (Qty × Rate) across all matching Factory dispatch rows.',
                formula: `Sum of Amount (₹) across ${filteredRecords.length} dispatch entries = ${fmtCurr(kpis.totalAmt)}`,
              },
              franchises: {
                title: 'Franchises Supplied',
                value: String(kpis.uniqueOutlets),
                sub: 'Active outlets receiving stock',
                accent: 'text-blue-700',
                purpose: 'Shows how many distinct Franchise outlets received raw material stock in the current view/filter.',
                source: 'Unique outlet names extracted from Factory dispatch records (grouped under their Master Franchise).',
                formula: `Distinct outlets in ${filteredRecords.length} dispatch entries = ${kpis.uniqueOutlets}`,
              },
              materials: {
                title: 'Raw Materials',
                value: String(kpis.uniqueMaterials),
                sub: `${filteredRecords.length} dispatch entries`,
                accent: 'text-amber-700',
                purpose: 'Shows the number of distinct raw material items (e.g. Burger Bun, Veg Tikki, Fries, Mayo, Coffee) supplied by the Factory.',
                source: 'Unique raw material names from the uploaded Purchase / Dispatch Excel sheets and manual entries.',
                formula: `Distinct raw materials across ${filteredRecords.length} entries = ${kpis.uniqueMaterials}`,
              },
            }[selectedKpiInfo];

            return (
              <div className="fixed inset-y-0 right-0 z-50 w-full max-w-sm bg-white border-l border-slate-200 shadow-2xl p-5 flex flex-col justify-between overflow-y-auto">
                <div className="space-y-4">
                  <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Factory Metric Details</p>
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
                    <p className="text-xs text-slate-500 mt-1">{infoMap.sub}</p>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                    <p className="text-[11px] font-bold uppercase text-slate-500 mb-1">Calculation</p>
                    <p className="text-xs font-mono text-slate-800 break-words">{infoMap.formula}</p>
                  </div>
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

          {/* Filters + Tabs */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
                <button
                  onClick={() => setActiveTab('by_mf')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'by_mf' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  By Franchise ({byMasterFranchise.length})
                </button>
                <button
                  onClick={() => setActiveTab('by_franchise')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'by_franchise' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  By Outlet ({byFranchise.length})
                </button>
                <button
                  onClick={() => setActiveTab('by_material')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'by_material' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  By Raw Material ({byMaterial.length})
                </button>
                <button
                  onClick={() => setActiveTab('recipes')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'recipes' ? 'bg-white text-amber-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Food Items &amp; Recipes ({recipeTableRows.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchText}
                    onChange={(e) => {
                      setSearchText(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search franchise or material..."
                    className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <select
                  value={selectedFranchise}
                  onChange={(e) => {
                    setSelectedFranchise(e.target.value);
                    setSelectedOutlet('__ALL__');
                    setPage(1);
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
                  onChange={(e) => {
                    setSelectedOutlet(e.target.value);
                    setPage(1);
                  }}
                  className="px-3 py-1.5 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="__ALL__">All Outlets ({availableOutlets.length})</option>
                  {availableOutlets.map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>

                <select
                  value={selectedCategory}
                  onChange={(e) => {
                    setSelectedCategory(e.target.value);
                    setPage(1);
                  }}
                  className="px-3 py-1.5 text-sm border border-slate-200 rounded-xl bg-white max-w-[210px]"
                >
                  <option value="__ALL__">All Raw Materials ({allRawMaterialOptions.length})</option>
                  {allRawMaterialOptions.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>

                <select
                  value={selectedPeriod}
                  onChange={(e) => {
                    setSelectedPeriod(e.target.value);
                    setPage(1);
                  }}
                  className="px-3 py-1.5 text-sm border border-slate-200 rounded-xl bg-white max-w-[220px]"
                >
                  <option value="__ALL__">All Periods</option>
                  {data.periods.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Add Form */}
          {showAddForm && (
            <form onSubmit={handleAddSubmit} className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-emerald-900">Add New Factory Raw Material Sale</h3>
                <button type="button" onClick={() => setShowAddForm(false)} className="text-slate-500 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Franchise (Outlet) *"
                  list="factory-outlets-list"
                  value={addForm.outlet}
                  onChange={(e) => setAddForm({ ...addForm, outlet: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="text"
                  required
                  placeholder="Raw Material *"
                  list="factory-materials-list"
                  value={addForm.raw_material}
                  onChange={(e) => setAddForm({ ...addForm, raw_material: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="text"
                  placeholder="Category (e.g. French Fries)"
                  value={addForm.category}
                  onChange={(e) => setAddForm({ ...addForm, category: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="text"
                  placeholder="Period / Date"
                  value={addForm.period}
                  onChange={(e) => setAddForm({ ...addForm, period: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Quantity"
                  value={addForm.qty}
                  onChange={(e) => setAddForm({ ...addForm, qty: Number(e.target.value) })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Packs (optional)"
                  value={addForm.packs ?? ''}
                  onChange={(e) => setAddForm({ ...addForm, packs: e.target.value === '' ? null : Number(e.target.value) })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="text"
                  placeholder="Unit (KG, Packs, Units)"
                  value={addForm.unit}
                  onChange={(e) => setAddForm({ ...addForm, unit: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Amount (₹)"
                  value={addForm.amount}
                  onChange={(e) => setAddForm({ ...addForm, amount: Number(e.target.value) })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
              </div>
              <datalist id="factory-outlets-list">
                {data.outlets.map((o) => <option key={o} value={o} />)}
              </datalist>
              <datalist id="factory-materials-list">
                {data.raw_materials.map((m) => <option key={m} value={m} />)}
              </datalist>
              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Factory Sale'}
                </button>
              </div>
            </form>
          )}

          {/* Tab 0: By Master Franchise (MF) */}
          {activeTab === 'by_mf' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Master Franchise (MF)</th>
                      <th className="px-4 py-3 text-right">Outlets Supplied</th>
                      <th className="px-4 py-3 text-right">Raw Material Qty</th>
                      <th className="px-4 py-3 text-right">Packs</th>
                      <th className="px-4 py-3 text-right">Factory Sale Amount (₹)</th>
                      <th className="px-4 py-3 text-right">Distinct Materials</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {byMasterFranchise.map((row) => (
                      <tr
                        key={row.franchise}
                        onClick={() => {
                          setSelectedFranchise(row.franchise);
                          setSelectedOutlet('__ALL__');
                          setActiveTab('by_franchise');
                        }}
                        className="hover:bg-indigo-50/40 cursor-pointer"
                      >
                        <td className="px-4 py-3 font-bold text-indigo-900">{row.franchise}</td>
                        <td className="px-4 py-3 text-right font-semibold">{row.outlets.size}</td>
                        <td className="px-4 py-3 text-right font-mono">{fmtNum(row.totalQty)}</td>
                        <td className="px-4 py-3 text-right font-mono">{fmtNum(row.totalPacks)}</td>
                        <td className="px-4 py-3 text-right font-semibold text-emerald-700">{fmtCurr(row.totalAmount)}</td>
                        <td className="px-4 py-3 text-right">{row.materials.size}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 1: By Outlet */}
          {activeTab === 'by_franchise' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Franchise (Outlet)</th>
                      <th className="px-4 py-3 text-right">Raw Material Qty</th>
                      <th className="px-4 py-3 text-right">Packs</th>
                      <th className="px-4 py-3 text-right">Factory Sale Amount (₹)</th>
                      <th className="px-4 py-3 text-right">Distinct Materials</th>
                      <th className="px-4 py-3 text-right">Entries</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {byFranchise.map((row) => (
                      <tr
                        key={row.outlet}
                        onClick={() => {
                          setSelectedOutlet(row.outlet);
                          setActiveTab('by_material');
                        }}
                        className="hover:bg-indigo-50/40 cursor-pointer"
                      >
                        <td className="px-4 py-3 font-semibold text-slate-900">{row.outlet}</td>
                        <td className="px-4 py-3 text-right font-mono">{fmtNum(row.totalQty)}</td>
                        <td className="px-4 py-3 text-right font-mono">{fmtNum(row.totalPacks)}</td>
                        <td className="px-4 py-3 text-right font-semibold text-emerald-700">{fmtCurr(row.totalAmount)}</td>
                        <td className="px-4 py-3 text-right">{row.materials.size}</td>
                        <td className="px-4 py-3 text-right text-slate-500">{row.entryCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Add Recipe Form */}
          {showAddRecipeForm && (
            <form onSubmit={handleAddRecipeSubmit} className="bg-amber-50/80 border border-amber-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-amber-900 flex items-center gap-2">
                  <ChefHat className="w-4 h-4" />
                  <span>Add Custom Food Recipe (with g / kg / ml / L / pack / piece)</span>
                </h3>
                <button type="button" onClick={() => setShowAddRecipeForm(false)} className="text-slate-500 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Food Item / Recipe Name *"
                  value={recipeForm.name}
                  onChange={(e) => setRecipeForm({ ...recipeForm, name: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <select
                  value={recipeForm.category}
                  onChange={(e) => setRecipeForm({ ...recipeForm, category: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  {RECIPE_CATEGORY_OPTIONS.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Size / Variant"
                  value={recipeForm.size}
                  onChange={(e) => setRecipeForm({ ...recipeForm, size: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="Sale Price (₹)"
                  value={recipeForm.sale_price}
                  onChange={(e) => setRecipeForm({ ...recipeForm, sale_price: Number(e.target.value) })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-amber-900">Raw Materials Needed Per 1 Unit</span>
                  <button
                    type="button"
                    onClick={() =>
                      setRecipeForm({
                        ...recipeForm,
                        ingredients: [...recipeForm.ingredients, { name: '', qty_per_unit: 1, unit: 'g', cost: 0 }],
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Raw Material</span>
                  </button>
                </div>
                {recipeForm.ingredients.map((ing, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      required
                      placeholder="Raw Material"
                      value={ing.name}
                      onChange={(e) => {
                        const next = [...recipeForm.ingredients];
                        next[idx] = { ...next[idx], name: e.target.value };
                        setRecipeForm({ ...recipeForm, ingredients: next });
                      }}
                      className="col-span-5 px-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white"
                    />
                    <input
                      type="number"
                      step="any"
                      placeholder="Qty"
                      value={ing.qty_per_unit}
                      onChange={(e) => {
                        const next = [...recipeForm.ingredients];
                        next[idx] = { ...next[idx], qty_per_unit: Number(e.target.value) };
                        setRecipeForm({ ...recipeForm, ingredients: next });
                      }}
                      className="col-span-2 px-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white text-right"
                    />
                    <select
                      value={ing.unit}
                      onChange={(e) => {
                        const next = [...recipeForm.ingredients];
                        next[idx] = { ...next[idx], unit: e.target.value };
                        setRecipeForm({ ...recipeForm, ingredients: next });
                      }}
                      className="col-span-2 px-2 py-1.5 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      {UNIT_OPTIONS.map((u) => (
                        <option key={u} value={u}>{u}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="any"
                      placeholder="Cost (₹)"
                      value={ing.cost}
                      onChange={(e) => {
                        const next = [...recipeForm.ingredients];
                        next[idx] = { ...next[idx], cost: Number(e.target.value) };
                        setRecipeForm({ ...recipeForm, ingredients: next });
                      }}
                      className="col-span-2 px-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white text-right"
                    />
                    <button
                      type="button"
                      onClick={() => setRecipeForm({ ...recipeForm, ingredients: recipeForm.ingredients.filter((_, i) => i !== idx) })}
                      className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-100 rounded-lg justify-self-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Saving Recipe...' : 'Save Recipe'}
                </button>
              </div>
            </form>
          )}

          {/* Tab 2: By Raw Material */}
          {activeTab === 'by_material' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Raw Material</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3">Used In Food Items</th>
                      <th className="px-4 py-3">Unit</th>
                      <th className="px-4 py-3 text-right">Total Qty Sold</th>
                      <th className="px-4 py-3 text-right">Total Packs</th>
                      <th className="px-4 py-3 text-right">Total Amount (₹)</th>
                      <th className="px-4 py-3 text-right">Outlets Supplied</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {byMaterial.map((row) => (
                      <tr key={`${row.raw_material}_${row.category}`} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-semibold text-slate-900">{row.raw_material}</td>
                        <td className="px-4 py-3 text-slate-600">{row.category}</td>
                        <td className="px-4 py-3 text-xs text-slate-500 max-w-[220px]">
                          {row.usedInItems.size > 0
                            ? `${Array.from(row.usedInItems).slice(0, 2).join(', ')}${row.usedInItems.size > 2 ? ` +${row.usedInItems.size - 2}` : ''}`
                            : 'Factory Dispatch'}
                        </td>
                        <td className="px-4 py-3 text-slate-500">{row.unit}</td>
                        <td className="px-4 py-3 text-right font-mono">{fmtNum(row.totalQty)}</td>
                        <td className="px-4 py-3 text-right font-mono">{fmtNum(row.totalPacks)}</td>
                        <td className="px-4 py-3 text-right font-semibold text-emerald-700">{fmtCurr(row.totalAmount)}</td>
                        <td className="px-4 py-3 text-right">{row.outlets.size}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => {
                              setAddForm({ ...emptyForm(), raw_material: row.raw_material, category: row.category, unit: row.unit });
                              setActiveTab('entries');
                              setShowAddForm(true);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-xs font-semibold cursor-pointer"
                          >
                            + Add Sale
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 2.5: Food Items & Recipes */}
          {activeTab === 'recipes' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto">
                {recipeCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setRecipeCategory(cat)}
                    className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                      recipeCategory === cat
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <div className="overflow-x-auto max-h-[650px]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200 z-10">
                    <tr>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Food / Beverage Item (Click for Recipe)</th>
                      <th className="py-3 px-4">Raw Material Recipe (Per 1 Unit)</th>
                      <th className="py-3 px-4">Outlets Making It</th>
                      <th className="py-3 px-4 text-right">Qty Making / Sold</th>
                      <th className="py-3 px-4 text-right">Making (₹)</th>
                      <th className="py-3 px-4 text-right">Sale (₹)</th>
                      <th className="py-3 px-4 text-right">Profit (₹)</th>
                      <th className="py-3 px-4 text-center">Margin %</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recipeTableRows.map((row, idx) => (
                      <tr
                        key={`${row.recipe.category}-${row.recipe.name}-${idx}`}
                        onClick={() =>
                          setModalRecipe({
                            recipe: row.recipe,
                            clickedItemName: row.recipe.name,
                            qtySold: row.hasSales ? row.qtySold : 1,
                            outletName: selectedOutlet !== '__ALL__' ? selectedOutlet : undefined,
                          })
                        }
                        className="hover:bg-amber-50/40 transition cursor-pointer"
                      >
                        <td className="py-3 px-4 font-semibold text-slate-700">{row.recipe.category}</td>
                        <td className="py-3 px-4 font-bold text-blue-700 hover:underline">
                          {row.recipe.name}
                          {row.recipe.is_custom && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">
                              Custom
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-700 max-w-[280px]">
                          <div className="flex flex-wrap gap-1">
                            {row.recipe.customIngredients
                              ? row.recipe.customIngredients.map((ci, i) => (
                                  <span key={i} className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium">
                                    {ci.name}: {ci.qty_per_unit} {ci.unit}
                                  </span>
                                ))
                              : row.recipe.ingredients.map((ing, i) => (
                                  <span key={i} className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-medium">
                                    {ing.name} (₹{ing.cost})
                                  </span>
                                ))}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-600 max-w-[180px]">
                          {row.outletsMaking.length > 0 ? (
                            <span className="text-slate-800 font-medium">
                              {row.outletsMaking.slice(0, 3).join(', ')}
                              {row.outletsMaking.length > 3 ? ` +${row.outletsMaking.length - 3} more` : ''}
                            </span>
                          ) : selectedOutlet !== '__ALL__' ? (
                            <span className="text-slate-400">{selectedOutlet} (0 sold)</span>
                          ) : (
                            <span className="text-slate-400">Recipe template</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-slate-800 tabular-nums">
                          {row.hasSales ? row.qtySold.toLocaleString() : <span className="text-[10px] font-semibold text-slate-400">1 unit (recipe)</span>}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-rose-700 tabular-nums">{fmtCurr(row.totalMaking)}</td>
                        <td className="py-3 px-4 text-right font-bold text-slate-900 tabular-nums">{fmtCurr(row.totalSale)}</td>
                        <td className="py-3 px-4 text-right font-bold text-emerald-700 tabular-nums">{fmtCurr(row.totalProfit)}</td>
                        <td className="py-3 px-4 text-center font-extrabold text-blue-700 tabular-nums">{row.marginPct.toFixed(1)}%</td>
                        <td className="py-3 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                          {row.recipe.is_custom && row.recipe.id ? (
                            <button
                              onClick={() => handleDeleteRecipe(row.recipe.id!)}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                              title="Delete custom recipe"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 3: Direct Edit & Entries */}
          {activeTab === 'entries' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                    <tr>
                      <th className="px-3 py-3">Period</th>
                      <th className="px-3 py-3">Franchise</th>
                      <th className="px-3 py-3">Raw Material</th>
                      <th className="px-3 py-3">Category</th>
                      <th className="px-3 py-3 text-right">Qty</th>
                      <th className="px-3 py-3 text-right">Packs</th>
                      <th className="px-3 py-3">Unit</th>
                      <th className="px-3 py-3 text-right">Amount (₹)</th>
                      <th className="px-3 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedRecords.map((r) => {
                      const isEditing = editingId === r.id;
                      return (
                        <tr key={r.id} className="hover:bg-slate-50">
                          {isEditing ? (
                            <>
                              <td className="px-2 py-2">
                                <input
                                  value={editForm.period}
                                  onChange={(e) => setEditForm({ ...editForm, period: e.target.value })}
                                  className="w-full px-2 py-1 border rounded text-xs"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  value={editForm.outlet}
                                  onChange={(e) => setEditForm({ ...editForm, outlet: e.target.value })}
                                  className="w-full px-2 py-1 border rounded text-xs"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  value={editForm.raw_material}
                                  onChange={(e) => setEditForm({ ...editForm, raw_material: e.target.value })}
                                  className="w-full px-2 py-1 border rounded text-xs"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  value={editForm.category}
                                  onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                                  className="w-full px-2 py-1 border rounded text-xs"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  step="any"
                                  value={editForm.qty}
                                  onChange={(e) => setEditForm({ ...editForm, qty: Number(e.target.value) })}
                                  className="w-20 px-2 py-1 border rounded text-xs text-right"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  step="any"
                                  value={editForm.packs ?? ''}
                                  onChange={(e) => setEditForm({ ...editForm, packs: e.target.value === '' ? null : Number(e.target.value) })}
                                  className="w-16 px-2 py-1 border rounded text-xs text-right"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  value={editForm.unit}
                                  onChange={(e) => setEditForm({ ...editForm, unit: e.target.value })}
                                  className="w-16 px-2 py-1 border rounded text-xs"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  step="any"
                                  value={editForm.amount}
                                  onChange={(e) => setEditForm({ ...editForm, amount: Number(e.target.value) })}
                                  className="w-24 px-2 py-1 border rounded text-xs text-right"
                                />
                              </td>
                              <td className="px-2 py-2 text-right whitespace-nowrap">
                                <button
                                  onClick={() => saveEdit(r.id)}
                                  disabled={saving}
                                  className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded cursor-pointer"
                                  title="Save"
                                >
                                  <Check className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => setEditingId(null)}
                                  className="p-1.5 text-slate-500 hover:bg-slate-100 rounded cursor-pointer"
                                  title="Cancel"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="px-3 py-2.5 text-xs text-slate-500">{r.period}</td>
                              <td className="px-3 py-2.5 font-semibold text-slate-900">{r.outlet}</td>
                              <td className="px-3 py-2.5 text-slate-800">{r.raw_material}</td>
                              <td className="px-3 py-2.5 text-xs text-slate-500">{r.category}</td>
                              <td className="px-3 py-2.5 text-right font-mono">{fmtNum(r.qty)}</td>
                              <td className="px-3 py-2.5 text-right font-mono text-slate-500">{fmtNum(r.packs)}</td>
                              <td className="px-3 py-2.5 text-xs text-slate-500">{r.unit}</td>
                              <td className="px-3 py-2.5 text-right font-semibold text-emerald-700">{fmtCurr(r.amount)}</td>
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                <button
                                  onClick={() => startEdit(r)}
                                  className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded cursor-pointer"
                                  title="Edit directly"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => handleDelete(r.id)}
                                  className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                                  title="Delete"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                  <span>
                    Page {page} of {totalPages} ({filteredRecords.length} rows)
                  </span>
                  <div className="flex gap-2">
                    <button
                      disabled={page <= 1}
                      onClick={() => setPage((p) => p - 1)}
                      className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40 cursor-pointer"
                    >
                      Previous
                    </button>
                    <button
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => p + 1)}
                      className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {modalRecipe && (
        <RecipeModal
          recipe={modalRecipe.recipe}
          clickedItemName={modalRecipe.clickedItemName}
          qtySold={modalRecipe.qtySold}
          outlets={modalRecipe.outletName ? [modalRecipe.outletName] : undefined}
          onClose={() => setModalRecipe(null)}
        />
      )}
    </div>
  );
};
