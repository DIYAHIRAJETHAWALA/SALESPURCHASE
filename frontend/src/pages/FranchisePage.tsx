import React, { useEffect, useMemo, useState } from 'react';
import {
  Store,
  Zap,
  RefreshCw,
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  Download,
  Search,
  ChefHat,
  ShoppingCart,
  Percent,
  Utensils,
  Layers,
  Info,
} from 'lucide-react';
import {
  CustomRecipe,
  CustomRecipeIngredient,
  FactoryFranchiseData,
  FranchiseSaleRecord,
  fetchFactoryFranchiseData,
  syncFactoryFranchiseData,
  addFranchiseSale,
  updateFranchiseSale,
  deleteFranchiseSale,
  saveCustomRecipe,
  deleteCustomRecipe,
  addFranchiseOutlet,
} from '../api';
import { fuzzyMatch } from '../utils/fuzzySearch';
import { getFoodCategory } from '../utils/coreFoodFilter';
import { DEFAULT_RECIPE_BOM, findMatchingRecipe, RecipeBomItem } from '../utils/recipeBom';
import { getClientId, clientHeaders } from '../utils/clientId';
import { useUploadedData } from '../context/UploadedDataContext';
import { buildFactoryFranchiseFromDatasets, compactDatasetsForSync } from '../utils/clientFactoryFranchise';
import { RecipeModal } from '../components/RecipeModal';
import { CombosAndItemReportPanel } from '../components/CombosAndItemReportPanel';

type FranchiseTab = 'outlet_categories' | 'recipes' | 'combos' | 'item_reports' | 'comparison' | 'entries';

const UNIT_OPTIONS = ['g', 'kg', 'ml', 'L', 'pack', 'piece'] as const;

const RECIPE_CATEGORY_OPTIONS = [
  'Burgers',
  'Sandwiches',
  'French Fries',
  'Beverages',
  'Pizzas',
  'Garlic Bread',
];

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

function formatScaledUnitQty(qtyPerUnit: number, unit: string, qtySold: number): string {
  const total = qtyPerUnit * (qtySold > 0 ? qtySold : 1);
  const u = unit.trim();
  if (u === 'g' && total >= 1000) {
    return `${(total / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} kg`;
  }
  if (u === 'ml' && total >= 1000) {
    return `${(total / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} L`;
  }
  return `${total.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${u}`;
}

function formatBuiltInIngQty(ingName: string, recipe: RecipeBomItem, qtySold: number): string {
  const eff = qtySold > 0 ? qtySold : 1;
  const ing = ingName.toUpperCase().trim();
  const rName = (recipe.name || '').toUpperCase();
  const rSize = (recipe.size || '').toUpperCase();
  const fmt = (n: number, d = 2) =>
    Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: d });

  if (ing.includes('POUCH') || ing.includes('MILK') || ing.includes('CHOCOLATE')) {
    let mlPerUnit = 250;
    if (rSize.includes('350') || rSize.includes('BIGGER') || rSize.includes('LARGE') || rName.includes('35') || rName.includes('45')) {
      mlPerUnit = 350;
    } else if (rSize.includes('300') || rSize.includes('BIG') || rSize.includes('MEDIUM') || rName.includes('30') || rName.includes('29')) {
      mlPerUnit = 300;
    }
    const totalMl = eff * mlPerUnit;
    const pouches = totalMl / 500;
    if (totalMl >= 1000) return `${fmt(pouches, 1)} pack (${fmt(totalMl / 1000, 2)} L)`;
    return `${fmt(pouches, 1)} pack (${fmt(totalMl, 0)} ml)`;
  }
  if (ing.includes('FRIES')) {
    const kg = (eff * 100) / 1000;
    return kg >= 1 ? `${fmt(kg)} kg (${fmt(kg / 2.5)} pack)` : `${fmt(eff * 100, 0)} g`;
  }
  if (ing.includes('GLASS') || ing.includes('CUP') || ing.includes('STREW') || ing.includes('STRAW')) {
    return `${fmt(eff, 0)} piece`;
  }
  if (ing.includes('BUN') || ing.includes('BREAD') || ing.includes('GARLIC') || ing.includes('BASE') || ing.includes('TIKKI') || ing.includes('PATTY') || ing.includes('DIP') || ing.includes('DISH') || ing.includes('BOX')) {
    return `${fmt(eff, 0)} piece`;
  }
  return `${fmt(eff, 0)}x`;
}

const emptySaleForm = (): Omit<FranchiseSaleRecord, 'id' | 'source'> => ({
  period: 'Manual Entry',
  outlet: '',
  food_item: '',
  category: 'Burgers',
  individual_qty: 0,
  combo_qty: 0,
  total_qty: 0,
  unit: 'Plates',
  sales_amount: 0,
  making_cost_per_unit: null,
});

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

export const FranchisePage: React.FC = () => {
  const { datasets } = useUploadedData();
  const [data, setData] = useState<FactoryFranchiseData | null>(null);
  const [dbRecipeBom, setDbRecipeBom] = useState<RecipeBomItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [activeTab, setActiveTab] = useState<FranchiseTab>('outlet_categories');
  const [selectedKpiInfo, setSelectedKpiInfo] = useState<
    'rm_bought' | 'food_sold' | 'making_cost' | 'rm_margin' | null
  >(null);

  // Filters
  const [selectedFranchise, setSelectedFranchise] = useState<string>('__ALL__');
  const [selectedOutlet, setSelectedOutlet] = useState<string>('__ALL__');
  const [selectedPeriod, setSelectedPeriod] = useState<string>('__ALL__');
  const [selectedCategory, setSelectedCategory] = useState<string>('__ALL__');
  const [recipeCategory, setRecipeCategory] = useState<string>('All');
  const [searchText, setSearchText] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const pageSize = 100;

  // Add / Edit Sale state
  const [showAddSaleForm, setShowAddSaleForm] = useState<boolean>(false);
  const [addSaleForm, setAddSaleForm] = useState(emptySaleForm());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState(emptySaleForm());
  const [saving, setSaving] = useState<boolean>(false);

  // Add / Edit Recipe state
  const [showAddRecipeForm, setShowAddRecipeForm] = useState<boolean>(false);
  const [recipeForm, setRecipeForm] = useState(emptyRecipeForm());

  // Add New Outlet state
  const [showAddOutletForm, setShowAddOutletForm] = useState<boolean>(false);
  const [newOutletFranchise, setNewOutletFranchise] = useState<string>('PARAM (MF-003)');
  const [newOutletName, setNewOutletName] = useState<string>('');

  // Recipe Modal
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
      .then(async ([ffData, bomJson]) => {
        if (bomJson && Array.isArray(bomJson.recipes) && bomJson.recipes.length > 0) {
          setDbRecipeBom(bomJson.recipes);
        }
        if (ffData.factory_sales.length === 0 && ffData.franchise_sales.length === 0 && datasets.length > 0) {
          // Immediately show data built from SP Difference uploads, and sync backend in background
          setData(buildFactoryFranchiseFromDatasets(datasets, ffData));
          try {
            await fetch('/api/saved', {
              method: 'PUT',
              headers: clientHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({ datasets: compactDatasetsForSync(datasets) }),
            });
            const synced = await syncFactoryFranchiseData(false);
            if (synced.factory_sales.length > 0 || synced.franchise_sales.length > 0) setData(synced);
          } catch {}
          return;
        }
        setData(ffData);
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

  // Merge custom recipes (from SQLite) + DB BOM + DEFAULT_RECIPE_BOM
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
    const filteredBase = baseBom.filter((b) => !customNames.has(b.name.toLowerCase()));
    return [...customList, ...filteredBase];
  }, [data?.custom_recipes, dbRecipeBom]);

  const availableOutlets = useMemo(() => {
    if (!data) return [];
    const customList = data.custom_outlets || [];
    if (selectedFranchise === '__ALL__') return data.outlets;
    return Array.from(
      new Set([
        ...[...data.factory_sales, ...data.franchise_sales]
          .filter((r) => (r.franchise || 'Other / Direct') === selectedFranchise)
          .map((r) => r.outlet),
        ...customList
          .filter((co) => co.franchise === selectedFranchise)
          .map((co) => co.outlet),
      ])
    ).sort();
  }, [data, selectedFranchise]);

  const allRawMaterialOptions = useMemo(() => {
    const set = new Map<string, string>();
    for (const r of data?.factory_sales || []) {
      const m = (r.raw_material || '').trim();
      if (m && !set.has(m.toLowerCase())) set.set(m.toLowerCase(), m);
    }
    return Array.from(set.values()).sort((a, b) => a.localeCompare(b));
  }, [data?.factory_sales]);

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
        if (!fuzzyMatch(q, r.outlet) && !fuzzyMatch(q, r.franchise || '') && !fuzzyMatch(q, r.raw_material) && !fuzzyMatch(q, r.category)) {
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
        const rec = findMatchingRecipe(r.food_item, allRecipes);
        const usesMaterial = rec
          ? rec.ingredients.some((i) => i.name.toLowerCase().includes(sel))
          : false;
        if (!usesMaterial && r.category.toLowerCase() !== sel && !r.food_item.toLowerCase().includes(sel)) {
          return false;
        }
      }
      if (searchText.trim()) {
        const q = searchText.trim();
        if (
          !fuzzyMatch(q, r.outlet) &&
          !fuzzyMatch(q, r.food_item) &&
          !fuzzyMatch(q, r.category) &&
          !fuzzyMatch(q, r.period)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [data, selectedOutlet, selectedPeriod, selectedCategory, searchText]);

  const kpis = useMemo(() => {
    const purchaseAmt = filteredFactory.reduce((s, r) => s + (r.amount || 0), 0);
    const purchaseQty = filteredFactory.reduce((s, r) => s + (r.qty || 0), 0);
    const salesAmt = filteredFranchise.reduce((s, r) => s + (r.sales_amount || 0), 0);
    const salesQty = filteredFranchise.reduce((s, r) => s + (r.total_qty || 0), 0);
    const estMakingCost = filteredFranchise.reduce((s, r) => {
      if (r.making_cost_per_unit !== null && r.making_cost_per_unit !== undefined) {
        return s + r.making_cost_per_unit * (r.total_qty || 0);
      }
      const rec = findMatchingRecipe(r.food_item, allRecipes);
      return s + (rec ? rec.making_cost * (r.total_qty || 0) : 0);
    }, 0);
    const rmPct = salesAmt > 0 ? (purchaseAmt * 100) / salesAmt : 0;
    const grossMargin = salesAmt - purchaseAmt;
    return { purchaseAmt, purchaseQty, salesAmt, salesQty, estMakingCost, rmPct, grossMargin };
  }, [filteredFactory, filteredFranchise, allRecipes]);

  // 1. Outlet-wise Category Sales Breakdown (Burger, Sandwich, Fries, Beverages, Pizza, Garlic Bread)
  const outletCategoryRows = useMemo(() => {
    const map = new Map<
      string,
      {
        franchise: string;
        outlet: string;
        burger: number;
        sandwich: number;
        fries: number;
        beverages: number;
        pizza: number;
        garlicBread: number;
        other: number;
        totalFoodQty: number;
        salesAmt: number;
        purchaseAmt: number;
      }
    >();

    const ensure = (outlet: string, franchise?: string) => {
      if (!map.has(outlet)) {
        map.set(outlet, {
          franchise: franchise || 'Other / Direct',
          outlet,
          burger: 0,
          sandwich: 0,
          fries: 0,
          beverages: 0,
          pizza: 0,
          garlicBread: 0,
          other: 0,
          totalFoodQty: 0,
          salesAmt: 0,
          purchaseAmt: 0,
        });
      }
      return map.get(outlet)!;
    };

    for (const co of data?.custom_outlets || []) {
      if (selectedFranchise !== '__ALL__' && co.franchise !== selectedFranchise) continue;
      if (selectedOutlet !== '__ALL__' && co.outlet !== selectedOutlet) continue;
      ensure(co.outlet, co.franchise);
    }

    for (const r of filteredFactory) {
      const cur = ensure(r.outlet, r.franchise);
      cur.purchaseAmt += r.amount || 0;
    }

    for (const r of filteredFranchise) {
      const cur = ensure(r.outlet, r.franchise);
      const qty = r.total_qty || 0;
      cur.totalFoodQty += qty;
      cur.salesAmt += r.sales_amount || 0;

      const cat = getFoodCategory(`${r.food_item} ${r.category}`);
      if (cat === 'Burger') cur.burger += qty;
      else if (cat === 'Sandwich') cur.sandwich += qty;
      else if (cat === 'French Fries') cur.fries += qty;
      else if (cat === 'Cold Coffee' || cat === 'Cold Chocolate') cur.beverages += qty;
      else if (cat === 'Pizza') cur.pizza += qty;
      else if (cat === 'Garlic Bread') cur.garlicBread += qty;
      else cur.other += qty;
    }

    return Array.from(map.values())
      .map((row) => ({
        ...row,
        margin: row.salesAmt - row.purchaseAmt,
        rmPct: row.salesAmt > 0 ? (row.purchaseAmt * 100) / row.salesAmt : null,
      }))
      .sort((a, b) => b.totalFoodQty - a.totalFoodQty || b.salesAmt - a.salesAmt);
  }, [filteredFactory, filteredFranchise, data?.custom_outlets, selectedFranchise, selectedOutlet]);

  // 1b. Master Franchise Summary Cards (Total Sales + Outlets per Master Franchise)
  const masterFranchiseCards = useMemo(() => {
    const map = new Map<
      string,
      { franchise: string; outlets: Set<string>; totalFoodQty: number; salesAmt: number; purchaseAmt: number }
    >();
    const allFac = (data?.factory_sales || []).filter((r) => selectedPeriod === '__ALL__' || r.period === selectedPeriod);
    const allFra = (data?.franchise_sales || []).filter((r) => selectedPeriod === '__ALL__' || r.period === selectedPeriod);

    for (const co of data?.custom_outlets || []) {
      const cur = map.get(co.franchise) || { franchise: co.franchise, outlets: new Set(), totalFoodQty: 0, salesAmt: 0, purchaseAmt: 0 };
      cur.outlets.add(co.outlet);
      map.set(co.franchise, cur);
    }
    for (const r of allFac) {
      const mf = r.franchise || 'Other / Direct';
      const cur = map.get(mf) || { franchise: mf, outlets: new Set(), totalFoodQty: 0, salesAmt: 0, purchaseAmt: 0 };
      cur.outlets.add(r.outlet);
      cur.purchaseAmt += r.amount || 0;
      map.set(mf, cur);
    }
    for (const r of allFra) {
      const mf = r.franchise || 'Other / Direct';
      const cur = map.get(mf) || { franchise: mf, outlets: new Set(), totalFoodQty: 0, salesAmt: 0, purchaseAmt: 0 };
      cur.outlets.add(r.outlet);
      cur.totalFoodQty += r.total_qty || 0;
      cur.salesAmt += r.sales_amount || 0;
      map.set(mf, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.salesAmt - a.salesAmt || b.totalFoodQty - a.totalFoodQty);
  }, [data?.factory_sales, data?.franchise_sales, data?.custom_outlets, selectedPeriod]);

  // 2. Merged Food Items & Recipes with Outlet-wise Qty + Raw Material Quantities (g/kg/ml/L/pack/piece)
  const recipeCategories = useMemo(() => {
    const cats = Array.from(new Set(allRecipes.map((r) => r.category)));
    return ['All', ...cats];
  }, [allRecipes]);

  const recipeTableRows = useMemo(() => {
    return allRecipes
      .filter((rec) => {
        if (recipeCategory !== 'All' && rec.category.toLowerCase() !== recipeCategory.toLowerCase()) return false;
        if (searchText.trim() && !fuzzyMatch(searchText.trim(), rec.name, rec.category)) return false;
        return true;
      })
      .map((rec) => {
        // Find matching sales for this recipe across filteredFranchise (respects selectedOutlet!)
        const matchedSales = filteredFranchise.filter((s) => {
          const m = findMatchingRecipe(s.food_item, [rec]);
          return m !== null || s.food_item.toLowerCase().trim() === rec.name.toLowerCase().trim();
        });
        const qtySold = matchedSales.reduce((sum, s) => sum + (s.total_qty || 0), 0);
        const outletsMaking = Array.from(new Set(matchedSales.map((s) => s.outlet)));
        const effQty = qtySold > 0 ? qtySold : 1;
        const totalMaking = rec.making_cost * effQty;
        const totalSale =
          matchedSales.reduce((sum, s) => sum + (s.sales_amount || 0), 0) || rec.sale_price * effQty;
        const totalProfit = totalSale - totalMaking;
        const marginPct = totalSale > 0 ? (totalProfit * 100) / totalSale : rec.margin_pct;

        const rawMaterialSummary = rec.customIngredients
          ? rec.customIngredients.map(
              (ci) => `${ci.name}: ${formatScaledUnitQty(ci.qty_per_unit, ci.unit, effQty)}`
            )
          : rec.ingredients.map(
              (ing) => `${ing.name}: ${formatBuiltInIngQty(ing.name, rec, effQty)}`
            );

        return {
          recipe: rec,
          qtySold,
          hasSales: qtySold > 0,
          outletsMaking,
          totalMaking,
          totalSale,
          totalProfit,
          marginPct,
          rawMaterialSummary,
        };
      });
  }, [allRecipes, filteredFranchise, recipeCategory, searchText]);

  // 3. Category/Item Purchase vs Sales Comparison
  const comparisonRows = useMemo(() => {
    const map = new Map<
      string,
      { outlet: string; category: string; purchaseQty: number; purchaseAmt: number; salesQty: number; salesAmt: number }
    >();

    for (const r of filteredFactory) {
      const key = `${r.outlet}__${r.category}`;
      const cur = map.get(key) || { outlet: r.outlet, category: r.category, purchaseQty: 0, purchaseAmt: 0, salesQty: 0, salesAmt: 0 };
      cur.purchaseQty += r.qty || 0;
      cur.purchaseAmt += r.amount || 0;
      map.set(key, cur);
    }
    for (const r of filteredFranchise) {
      const key = `${r.outlet}__${r.category}`;
      const cur = map.get(key) || { outlet: r.outlet, category: r.category, purchaseQty: 0, purchaseAmt: 0, salesQty: 0, salesAmt: 0 };
      cur.salesQty += r.total_qty || 0;
      cur.salesAmt += r.sales_amount || 0;
      map.set(key, cur);
    }
    return Array.from(map.values())
      .map((row) => ({
        ...row,
        diffQty: row.purchaseQty - row.salesQty,
        rmPct: row.salesAmt > 0 ? (row.purchaseAmt * 100) / row.salesAmt : null,
      }))
      .sort((a, b) => b.salesAmt - a.salesAmt || b.purchaseAmt - a.purchaseAmt);
  }, [filteredFactory, filteredFranchise]);

  const totalPages = Math.max(1, Math.ceil(filteredFranchise.length / pageSize));
  const pagedRecords = filteredFranchise.slice((page - 1) * pageSize, page * pageSize);

  const handleAddSaleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addSaleForm.outlet.trim() || !addSaleForm.food_item.trim()) {
      setError('Please enter both Franchise (Outlet) and Food Item name.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...addSaleForm,
        total_qty: (addSaleForm.individual_qty || 0) + (addSaleForm.combo_qty || 0) || addSaleForm.total_qty,
      };
      const res = await addFranchiseSale(payload);
      setData(res.data);
      setAddSaleForm(emptySaleForm());
      setShowAddSaleForm(false);
    } catch (e: any) {
      setError(e.message || 'Failed to add record');
    } finally {
      setSaving(false);
    }
  };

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

  const handleAddOutletSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOutletName.trim()) {
      setError('Please enter the new Outlet name.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await addFranchiseOutlet({
        franchise: newOutletFranchise,
        outlet: newOutletName.trim(),
      });
      setData(res.data);
      setNewOutletName('');
      setShowAddOutletForm(false);
    } catch (e: any) {
      setError(e.message || 'Failed to add outlet');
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

  const startEdit = (r: FranchiseSaleRecord) => {
    setEditingId(r.id);
    setEditForm({
      period: r.period,
      outlet: r.outlet,
      food_item: r.food_item,
      category: r.category,
      individual_qty: r.individual_qty,
      combo_qty: r.combo_qty,
      total_qty: r.total_qty,
      unit: r.unit,
      sales_amount: r.sales_amount,
      making_cost_per_unit: r.making_cost_per_unit,
    });
  };

  const saveEdit = async (id: string) => {
    setSaving(true);
    setError('');
    try {
      const res = await updateFranchiseSale(id, editForm);
      setData(res.data);
      setEditingId(null);
    } catch (e: any) {
      setError(e.message || 'Failed to save changes');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSale = async (id: string) => {
    setSaving(true);
    setError('');
    try {
      const res = await deleteFranchiseSale(id);
      setData(res.data);
    } catch (e: any) {
      setError(e.message || 'Failed to delete record');
    } finally {
      setSaving(false);
    }
  };

  const hasData = Boolean(data && (data.franchise_sales.length > 0 || data.factory_sales.length > 0));

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Header + 1-Click Sync */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <Store className="w-6 h-6 text-emerald-600" />
            <span>Franchise — Food Items, Recipes &amp; Outlet Sales</span>
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setShowAddOutletForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-600 text-white font-semibold text-sm hover:bg-emerald-700 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Outlet</span>
          </button>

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

          {hasData && (
            <a
              href={`/api/factory-franchise/export?scope=franchise&client_id=${encodeURIComponent(getClientId())}`}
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

      {!loading && !hasData && (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
            <Zap className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-slate-800">
            No Franchise Sales &amp; Purchase data uploaded yet
          </h2>
          <p className="text-sm text-slate-500 max-w-lg mx-auto">
            Upload your Sales &amp; Purchase Excel files in the SP Difference page to view outlet-wise Burger, Sandwich, Fries, Beverages, Pizza &amp; Garlic Bread sales, recipes, and raw materials.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setActiveTab('combos')}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 cursor-pointer"
            >
              Open Combos &amp; Mapping (12)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('item_reports')}
              className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 cursor-pointer"
            >
              Open Individual Item &amp; Combo Report
            </button>
          </div>
        </div>
      )}

      {!hasData && (activeTab === 'combos' || activeTab === 'item_reports') && (
        <CombosAndItemReportPanel
          mode={activeTab}
          outlets={availableOutlets}
          selectedOutlet={selectedOutlet}
        />
      )}

      {(hasData || (data?.custom_recipes && data.custom_recipes.length > 0)) && (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={() => setSelectedKpiInfo((v) => (v === 'rm_bought' ? null : 'rm_bought'))}
              className={`text-left bg-white border rounded-2xl p-4 shadow-xs transition-all cursor-pointer hover:shadow-md ${
                selectedKpiInfo === 'rm_bought' ? 'border-indigo-600 ring-2 ring-indigo-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>Raw Material Bought</span>
                <span className="flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-slate-400" />
                  <ShoppingCart className="w-4 h-4 text-indigo-500" />
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{fmtCurr(kpis.purchaseAmt)}</div>
              <div className="text-xs text-slate-500 mt-0.5">Qty: {fmtNum(kpis.purchaseQty)}</div>
            </button>

            <button
              type="button"
              onClick={() => setSelectedKpiInfo((v) => (v === 'food_sold' ? null : 'food_sold'))}
              className={`text-left bg-white border rounded-2xl p-4 shadow-xs transition-all cursor-pointer hover:shadow-md ${
                selectedKpiInfo === 'food_sold' ? 'border-emerald-600 ring-2 ring-emerald-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>Food Items Made &amp; Sold</span>
                <span className="flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-slate-400" />
                  <Utensils className="w-4 h-4 text-emerald-500" />
                </span>
              </div>
              <div className="text-2xl font-bold text-emerald-700 mt-1.5">{fmtCurr(kpis.salesAmt)}</div>
              <div className="text-xs text-slate-500 mt-0.5">Qty Sold: {fmtNum(kpis.salesQty)}</div>
            </button>

            <button
              type="button"
              onClick={() => setSelectedKpiInfo((v) => (v === 'making_cost' ? null : 'making_cost'))}
              className={`text-left bg-white border rounded-2xl p-4 shadow-xs transition-all cursor-pointer hover:shadow-md ${
                selectedKpiInfo === 'making_cost' ? 'border-amber-600 ring-2 ring-amber-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>Recipe Making Cost (Est.)</span>
                <span className="flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-slate-400" />
                  <ChefHat className="w-4 h-4 text-amber-500" />
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{fmtCurr(kpis.estMakingCost)}</div>
              <div className="text-xs text-slate-500 mt-0.5">{allRecipes.length} active recipes</div>
            </button>

            <button
              type="button"
              onClick={() => setSelectedKpiInfo((v) => (v === 'rm_margin' ? null : 'rm_margin'))}
              className={`text-left bg-white border rounded-2xl p-4 shadow-xs transition-all cursor-pointer hover:shadow-md ${
                selectedKpiInfo === 'rm_margin' ? 'border-blue-600 ring-2 ring-blue-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>RM % &amp; Qty Diff</span>
                <span className="flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-slate-400" />
                  <Percent className="w-4 h-4 text-blue-500" />
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{kpis.rmPct.toFixed(1)}%</div>
              <div className="text-xs text-slate-500 mt-0.5">
                Qty Diff (P − S):{' '}
                <span className={`font-semibold ${(kpis.purchaseQty - kpis.salesQty) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {(kpis.purchaseQty - kpis.salesQty) > 0 ? '+' : ''}
                  {fmtNum(kpis.purchaseQty - kpis.salesQty)}
                </span>
              </div>
            </button>
          </div>

          {/* Side-View Description Drawer */}
          {selectedKpiInfo && (() => {
            const infoMap = {
              rm_bought: {
                title: 'Raw Material Bought',
                value: fmtCurr(kpis.purchaseAmt),
                sub: `Qty: ${fmtNum(kpis.purchaseQty)}`,
                accent: 'text-indigo-700',
                purpose: 'Shows the total cost and quantity of raw materials purchased by the selected Franchise outlets from the Factory.',
                source: 'Pulled from the Purchase Excel records uploaded in SP Difference (plus any Factory dispatch edits).',
                formula: `Sum of Purchase Amount = ${fmtCurr(kpis.purchaseAmt)} (Total Qty: ${fmtNum(kpis.purchaseQty)})`,
              },
              food_sold: {
                title: 'Food Items Made & Sold',
                value: fmtCurr(kpis.salesAmt),
                sub: `Qty Sold: ${fmtNum(kpis.salesQty)}`,
                accent: 'text-emerald-700',
                purpose: 'Shows total food & beverage sales revenue and item count sold at the Franchise outlets.',
                source: 'Pulled from the Location-Wise Sales Excel/CSV report uploaded in SP Difference (plus any direct edits).',
                formula: `Sum of Sales Amount = ${fmtCurr(kpis.salesAmt)} (Qty Sold: ${fmtNum(kpis.salesQty)})`,
              },
              making_cost: {
                title: 'Recipe Making Cost (Est.)',
                value: fmtCurr(kpis.estMakingCost),
                sub: `${allRecipes.length} active recipes`,
                accent: 'text-amber-700',
                purpose: 'Estimates the ingredient making cost of all food items sold based on each item’s Recipe BOM.',
                source: 'Calculated by multiplying each sold food item’s quantity by its per-unit recipe ingredient cost across active recipes.',
                formula: `Sum of (Food Qty Sold × Recipe Unit Cost) across ${allRecipes.length} recipes = ${fmtCurr(kpis.estMakingCost)}`,
              },
              rm_margin: {
                title: 'RM % & Qty Diff',
                value: `${kpis.rmPct.toFixed(1)}%`,
                sub: `Qty Diff (P − S): ${(kpis.purchaseQty - kpis.salesQty) > 0 ? '+' : ''}${fmtNum(kpis.purchaseQty - kpis.salesQty)}`,
                accent: 'text-blue-700',
                purpose: 'Shows Raw Material Cost % of Sales and the Qty Difference between Purchase Qty and Sales Qty.',
                source: 'Calculated directly from Food Items Made & Sold (Sales) and Raw Material Bought (Purchases).',
                formula: `RM % = (${fmtCurr(kpis.purchaseAmt)} ÷ ${fmtCurr(kpis.salesAmt)}) × 100 = ${kpis.rmPct.toFixed(1)}% | Qty Diff = ${fmtNum(kpis.purchaseQty)} − ${fmtNum(kpis.salesQty)} = ${(kpis.purchaseQty - kpis.salesQty) > 0 ? '+' : ''}${fmtNum(kpis.purchaseQty - kpis.salesQty)}`,
              },
            }[selectedKpiInfo];

            return (
              <div className="fixed inset-y-0 right-0 z-50 w-full max-w-sm bg-white border-l border-slate-200 shadow-2xl p-5 flex flex-col justify-between overflow-y-auto">
                <div className="space-y-4">
                  <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Franchise Metric Details</p>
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
                  onClick={() => setActiveTab('outlet_categories')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'outlet_categories' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Outlet Category Sales ({outletCategoryRows.length})
                </button>
                <button
                  onClick={() => setActiveTab('recipes')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'recipes' ? 'bg-white text-amber-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Food Items &amp; Recipes ({recipeTableRows.length})
                </button>
                <button
                  onClick={() => setActiveTab('comparison')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'comparison' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Raw Material vs Sales ({comparisonRows.length})
                </button>
                <button
                  onClick={() => setActiveTab('entries')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'entries' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Food Sales &amp; Direct Edit ({filteredFranchise.length})
                </button>
                <button
                  onClick={() => setActiveTab('combos')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'combos' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Combos &amp; Mapping (12)
                </button>
                <button
                  onClick={() => setActiveTab('item_reports')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'item_reports' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Individual Item &amp; Combo Report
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
                    placeholder="Search outlet, item, recipe..."
                    className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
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
                  <option value="__ALL__">All Franchises ({(data?.franchises || []).length})</option>
                  {(data?.franchises || []).map((f) => (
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
                  className="px-3 py-1.5 text-sm border border-slate-200 rounded-xl bg-white max-w-[200px]"
                >
                  <option value="__ALL__">All Periods</option>
                  {(data?.periods || []).map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Add New Outlet Form */}
          {showAddOutletForm && (
            <form onSubmit={handleAddOutletSubmit} className="bg-emerald-50/80 border border-emerald-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-emerald-900 flex items-center gap-2">
                  <Store className="w-4 h-4" />
                  <span>Add Newly Opened Franchise Outlet</span>
                </h3>
                <button type="button" onClick={() => setShowAddOutletForm(false)} className="text-slate-500 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  list="mf-franchise-options"
                  placeholder="Master Franchise (e.g. PARAM (MF-003))"
                  value={newOutletFranchise}
                  onChange={(e) => setNewOutletFranchise(e.target.value)}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <datalist id="mf-franchise-options">
                  <option value="PARAM (MF-003)" />
                  <option value="SHIV SHAKTI ENTERPRISE (MF-002)" />
                  <option value="BHARUCH (MF-001)" />
                  <option value="Ahmedabad (MF-005)" />
                </datalist>
                <input
                  type="text"
                  required
                  placeholder="New Outlet Name (e.g. Vesu OUT-075) *"
                  value={newOutletName}
                  onChange={(e) => setNewOutletName(e.target.value)}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save New Outlet'}
                </button>
              </div>
            </form>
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
                  placeholder="Size / Variant (e.g. Standard, 250ml)"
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
                      placeholder="Raw Material (e.g. Cheese, Fries, Bun)"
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
                      onClick={() => {
                        const next = recipeForm.ingredients.filter((_, i) => i !== idx);
                        setRecipeForm({ ...recipeForm, ingredients: next });
                      }}
                      className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-100 rounded-lg justify-self-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-amber-200">
                <div className="text-xs text-amber-900 font-semibold">
                  Total Making Cost: {fmtCurr(recipeForm.ingredients.reduce((s, i) => s + (i.cost || 0), 0))} • Sale Price: {fmtCurr(recipeForm.sale_price)}
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Saving Recipe...' : 'Save Recipe to Franchise'}
                </button>
              </div>
            </form>
          )}

          {/* Add Food Sale Form */}
          {showAddSaleForm && (
            <form onSubmit={handleAddSaleSubmit} className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-emerald-900">Add New Franchise Food Item Sale</h3>
                <button type="button" onClick={() => setShowAddSaleForm(false)} className="text-slate-500 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Franchise (Outlet) *"
                  list="franchise-outlets-list"
                  value={addSaleForm.outlet}
                  onChange={(e) => setAddSaleForm({ ...addSaleForm, outlet: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="text"
                  required
                  placeholder="Food Item *"
                  list="franchise-items-list"
                  value={addSaleForm.food_item}
                  onChange={(e) => setAddSaleForm({ ...addSaleForm, food_item: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="text"
                  placeholder="Category (Burgers, Pizzas, etc.)"
                  value={addSaleForm.category}
                  onChange={(e) => setAddSaleForm({ ...addSaleForm, category: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="text"
                  placeholder="Period / Date"
                  value={addSaleForm.period}
                  onChange={(e) => setAddSaleForm({ ...addSaleForm, period: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Individual Qty"
                  value={addSaleForm.individual_qty}
                  onChange={(e) => setAddSaleForm({ ...addSaleForm, individual_qty: Number(e.target.value) })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Combo Qty"
                  value={addSaleForm.combo_qty}
                  onChange={(e) => setAddSaleForm({ ...addSaleForm, combo_qty: Number(e.target.value) })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="text"
                  placeholder="Unit (Plates, Units)"
                  value={addSaleForm.unit}
                  onChange={(e) => setAddSaleForm({ ...addSaleForm, unit: e.target.value })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Sales Amount (₹)"
                  value={addSaleForm.sales_amount}
                  onChange={(e) => setAddSaleForm({ ...addSaleForm, sales_amount: Number(e.target.value) })}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                />
              </div>
              <datalist id="franchise-outlets-list">
                {(data?.outlets || []).map((o) => <option key={o} value={o} />)}
              </datalist>
              <datalist id="franchise-items-list">
                {(data?.food_items || []).map((it) => <option key={it} value={it} />)}
              </datalist>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Food Sale'}
                </button>
              </div>
            </form>
          )}

          {/* TAB 1: Master Franchise Cards + Outlet-Wise Category Sales */}
          {activeTab === 'outlet_categories' && (
            <div className="space-y-4">
              {masterFranchiseCards.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  {masterFranchiseCards.map((mf) => {
                    const isSelected = selectedFranchise === mf.franchise;
                    const rmPct = mf.salesAmt > 0 ? (mf.purchaseAmt * 100) / mf.salesAmt : null;
                    return (
                      <button
                        key={mf.franchise}
                        type="button"
                        onClick={() => {
                          setSelectedFranchise(isSelected ? '__ALL__' : mf.franchise);
                          setSelectedOutlet('__ALL__');
                        }}
                        className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-md'
                            : 'bg-white text-slate-900 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/30'
                        }`}
                      >
                        <div className={`text-xs font-bold uppercase truncate ${isSelected ? 'text-indigo-100' : 'text-indigo-700'}`}>
                          {mf.franchise}
                        </div>
                        <div className="text-lg font-extrabold mt-1">{fmtCurr(mf.salesAmt)}</div>
                        <div className={`text-xs mt-1 flex items-center justify-between ${isSelected ? 'text-indigo-100' : 'text-slate-500'}`}>
                          <span>{mf.outlets.size} outlets • {fmtNum(mf.totalFoodQty)} sold</span>
                          {rmPct !== null && <span className="font-semibold">{rmPct.toFixed(1)}% RM</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between text-xs text-slate-600">
                <span className="font-semibold">
                  Outlet-Wise Food Category Sales (Click any outlet to see its Food Items &amp; Raw Material Recipes)
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Franchise (MF)</th>
                      <th className="px-4 py-3">Outlet</th>
                      <th className="px-3 py-3 text-right">Burger</th>
                      <th className="px-3 py-3 text-right">Sandwich</th>
                      <th className="px-3 py-3 text-right">Fries</th>
                      <th className="px-3 py-3 text-right">Beverages</th>
                      <th className="px-3 py-3 text-right">Pizza</th>
                      <th className="px-3 py-3 text-right">Garlic Bread</th>
                      <th className="px-3 py-3 text-right">Total Qty</th>
                      <th className="px-3 py-3 text-right">Sales (₹)</th>
                      <th className="px-3 py-3 text-right">RM Bought (₹)</th>
                      <th className="px-3 py-3 text-right">RM %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {outletCategoryRows.map((row) => (
                      <tr
                        key={row.outlet}
                        onClick={() => {
                          setSelectedOutlet(row.outlet);
                          setActiveTab('recipes');
                        }}
                        className="hover:bg-emerald-50/40 cursor-pointer"
                      >
                        <td className="px-4 py-3 text-xs font-semibold text-indigo-700">{row.franchise}</td>
                        <td className="px-4 py-3 font-semibold text-slate-900">{row.outlet}</td>
                        <td className="px-3 py-3 text-right font-mono">{fmtNum(row.burger)}</td>
                        <td className="px-3 py-3 text-right font-mono">{fmtNum(row.sandwich)}</td>
                        <td className="px-3 py-3 text-right font-mono">{fmtNum(row.fries)}</td>
                        <td className="px-3 py-3 text-right font-mono">{fmtNum(row.beverages)}</td>
                        <td className="px-3 py-3 text-right font-mono">{fmtNum(row.pizza)}</td>
                        <td className="px-3 py-3 text-right font-mono">{fmtNum(row.garlicBread)}</td>
                        <td className="px-3 py-3 text-right font-mono font-bold text-slate-900">{fmtNum(row.totalFoodQty)}</td>
                        <td className="px-3 py-3 text-right font-semibold text-emerald-700">{fmtCurr(row.salesAmt)}</td>
                        <td className="px-3 py-3 text-right font-semibold text-indigo-700">{fmtCurr(row.purchaseAmt)}</td>
                        <td className="px-3 py-3 text-right font-semibold">
                          {row.rmPct !== null ? `${row.rmPct.toFixed(1)}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            </div>
          )}

          {/* TAB 2: Food Items & Recipes (with Outlets & Raw Material g/kg/ml/L/pack/piece) */}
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
                      <th className="py-3 px-4">Food / Beverage Item</th>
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
                        <td className="py-3 px-4 font-bold text-blue-700">
                          {row.recipe.name}
                          {row.recipe.is_custom && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">
                              Custom
                            </span>
                          )}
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
                          {row.hasSales ? (
                            row.qtySold.toLocaleString()
                          ) : (
                            <span className="text-[10px] font-semibold text-slate-400">1 unit (recipe)</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-rose-700 tabular-nums">
                          {fmtCurr(row.totalMaking)}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-slate-900 tabular-nums">
                          {fmtCurr(row.totalSale)}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-emerald-700 tabular-nums">
                          {fmtCurr(row.totalProfit)}
                        </td>
                        <td className="py-3 px-4 text-center font-extrabold text-blue-700 tabular-nums">
                          {row.marginPct.toFixed(1)}%
                        </td>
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

          {/* TAB 3: Raw Material vs Food Sales */}
          {activeTab === 'comparison' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Franchise</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3 text-right">RM Bought Qty</th>
                      <th className="px-4 py-3 text-right">RM Bought (₹)</th>
                      <th className="px-4 py-3 text-right">Food Sold Qty</th>
                      <th className="px-4 py-3 text-right">Food Sales (₹)</th>
                      <th className="px-4 py-3 text-right">Diff Qty</th>
                      <th className="px-4 py-3 text-right">RM %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {comparisonRows.map((row) => (
                      <tr key={`${row.outlet}_${row.category}`} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-semibold text-slate-900">{row.outlet}</td>
                        <td className="px-4 py-3 text-slate-700">{row.category}</td>
                        <td className="px-4 py-3 text-right font-mono">{fmtNum(row.purchaseQty)}</td>
                        <td className="px-4 py-3 text-right text-indigo-700 font-semibold">{fmtCurr(row.purchaseAmt)}</td>
                        <td className="px-4 py-3 text-right font-mono">{fmtNum(row.salesQty)}</td>
                        <td className="px-4 py-3 text-right text-emerald-700 font-semibold">{fmtCurr(row.salesAmt)}</td>
                        <td className="px-4 py-3 text-right font-mono">{fmtNum(row.diffQty)}</td>
                        <td className="px-4 py-3 text-right font-semibold">
                          {row.rmPct !== null ? `${row.rmPct.toFixed(1)}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: Food Sales & Direct Edit */}
          {activeTab === 'entries' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                    <tr>
                      <th className="px-3 py-3">Period</th>
                      <th className="px-3 py-3">Franchise</th>
                      <th className="px-3 py-3">Food Item Made &amp; Sold</th>
                      <th className="px-3 py-3">Category</th>
                      <th className="px-3 py-3 text-right">Indiv</th>
                      <th className="px-3 py-3 text-right">Combo</th>
                      <th className="px-3 py-3 text-right">Total Qty</th>
                      <th className="px-3 py-3 text-right">Sales (₹)</th>
                      <th className="px-3 py-3 text-center">Recipe</th>
                      <th className="px-3 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedRecords.map((r) => {
                      const isEditing = editingId === r.id;
                      const matchedRecipe = findMatchingRecipe(r.food_item, allRecipes);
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
                                  value={editForm.food_item}
                                  onChange={(e) => setEditForm({ ...editForm, food_item: e.target.value })}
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
                                  value={editForm.individual_qty}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    setEditForm({ ...editForm, individual_qty: v, total_qty: v + (editForm.combo_qty || 0) });
                                  }}
                                  className="w-16 px-2 py-1 border rounded text-xs text-right"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  step="any"
                                  value={editForm.combo_qty}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    setEditForm({ ...editForm, combo_qty: v, total_qty: (editForm.individual_qty || 0) + v });
                                  }}
                                  className="w-16 px-2 py-1 border rounded text-xs text-right"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  step="any"
                                  value={editForm.total_qty}
                                  onChange={(e) => setEditForm({ ...editForm, total_qty: Number(e.target.value) })}
                                  className="w-20 px-2 py-1 border rounded text-xs text-right"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  step="any"
                                  value={editForm.sales_amount}
                                  onChange={(e) => setEditForm({ ...editForm, sales_amount: Number(e.target.value) })}
                                  className="w-24 px-2 py-1 border rounded text-xs text-right"
                                />
                              </td>
                              <td className="px-2 py-2 text-center text-xs text-slate-400">—</td>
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
                              <td className="px-3 py-2.5 text-slate-800">{r.food_item}</td>
                              <td className="px-3 py-2.5 text-xs text-slate-500">{r.category}</td>
                              <td className="px-3 py-2.5 text-right font-mono">{fmtNum(r.individual_qty)}</td>
                              <td className="px-3 py-2.5 text-right font-mono">{fmtNum(r.combo_qty)}</td>
                              <td className="px-3 py-2.5 text-right font-mono font-semibold">{fmtNum(r.total_qty)}</td>
                              <td className="px-3 py-2.5 text-right font-semibold text-emerald-700">{fmtCurr(r.sales_amount)}</td>
                              <td className="px-3 py-2.5 text-center">
                                <button
                                  onClick={() =>
                                    setModalRecipe({
                                      recipe: matchedRecipe,
                                      clickedItemName: r.food_item,
                                      qtySold: r.total_qty,
                                      outletName: r.outlet,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100 text-xs font-semibold cursor-pointer"
                                >
                                  <ChefHat className="w-3.5 h-3.5" />
                                  <span>{matchedRecipe ? 'Recipe' : 'View'}</span>
                                </button>
                              </td>
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                <button
                                  onClick={() => startEdit(r)}
                                  className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded cursor-pointer"
                                  title="Edit directly"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => handleDeleteSale(r.id)}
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
                    Page {page} of {totalPages} ({filteredFranchise.length} rows)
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

          {(activeTab === 'combos' || activeTab === 'item_reports') && (
            <CombosAndItemReportPanel
              mode={activeTab}
              outlets={availableOutlets}
              selectedOutlet={selectedOutlet}
            />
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
