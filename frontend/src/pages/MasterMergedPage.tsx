import React, { useEffect, useMemo, useState } from 'react';
import {
  FileSpreadsheet, Search, ArrowUpDown, Filter,
  Store, Upload, Utensils, Trash2, Plus, X, Edit3, ShoppingCart, CheckCircle2
} from 'lucide-react';
import { fetchMasterMergedTable, fetchOutletsList } from '../api';
import { MasterMergedRow, MasterMergedResponse, Outlet } from '../types';
import { useUploadedData, UploadResult, OutletData, ItemRow } from '../context/UploadedDataContext';
import { fuzzyOutletScore, isTotalRowLabel, normalizeOutletStr, resolveCanonicalOutlet } from '../utils/outletFuzzy';
import { isCoreFoodItem } from '../utils/coreFoodFilter';
import { fuzzyMatch } from '../utils/fuzzySearch';
import { parseExcelFileClientSide } from '../utils/clientExcelParser';
import { RecipeModal } from '../components/RecipeModal';
import { DEFAULT_OUTLETS } from '../utils/defaultOutlets';
import {
  RecipeBomItem,
  findMatchingRecipe,
} from '../utils/recipeBom';

interface RawMaterialRate {
  rate: number; // ₹ per baseUnit (1g, 1ml, or 1pc)
  baseUnit: 'g' | 'ml' | 'pcs';
}

const RAW_MATERIAL_RATES: Record<string, RawMaterialRate> = {
  'BROWN BUN': { rate: 6, baseUnit: 'pcs' },
  'BURGER BUN': { rate: 6, baseUnit: 'pcs' },
  'VEG TIKKI': { rate: 6, baseUnit: 'pcs' },
  'JAIN TIKKI': { rate: 6, baseUnit: 'pcs' },
  'CHEESY PATTY': { rate: 20, baseUnit: 'pcs' },
  'PIZZA BASE': { rate: 14, baseUnit: 'pcs' },
  'PIZZA': { rate: 14, baseUnit: 'pcs' },
  'GARLIC BREAD': { rate: 6.67, baseUnit: 'pcs' },
  'SANDWICH BREAD': { rate: 11.25, baseUnit: 'pcs' },
  'WHITE MAYO': { rate: 0.075, baseUnit: 'g' },
  'TOM MAYO': { rate: 0.1, baseUnit: 'g' },
  'TANDOORI MAYO': { rate: 0.12, baseUnit: 'g' },
  'PERI PERI MAYO': { rate: 0.12, baseUnit: 'g' },
  'CHATPATA MAYO': { rate: 0.12, baseUnit: 'g' },
  'CHEESE MAYO': { rate: 0.225, baseUnit: 'g' },
  'CHEEZY SPARED': { rate: 0.225, baseUnit: 'g' },
  'CHEESY SPARED': { rate: 0.225, baseUnit: 'g' },
  'CHEESY SPREAD': { rate: 0.225, baseUnit: 'g' },
  'CHEESE SPRED': { rate: 0.225, baseUnit: 'g' },
  'SCHEZWAN CHUTNETY': { rate: 0.4, baseUnit: 'g' },
  'SCHEZWAN CHUTNEY': { rate: 0.4, baseUnit: 'g' },
  'SCHEWAN CHUTNEY': { rate: 0.4, baseUnit: 'g' },
  'SCHEZWAN CHATNI': { rate: 0.4, baseUnit: 'g' },
  'SCHEZWAN CHUTANY': { rate: 0.4, baseUnit: 'g' },
  'GREEN CHUTNEY': { rate: 0.075, baseUnit: 'g' },
  'MOZZARELLA CHEESE': { rate: 0.3, baseUnit: 'g' },
  'MOZZARLA CHEESE': { rate: 0.3, baseUnit: 'g' },
  'FROZEN FRIES': { rate: 0.11, baseUnit: 'g' },
  'FROZEEN FRIES': { rate: 0.11, baseUnit: 'g' },
  'FRENCH FRIES': { rate: 0.11, baseUnit: 'g' },
  'PERI PERI MASALA': { rate: 0.4, baseUnit: 'g' },
  'PERI PERI SPRINKLE': { rate: 0.4, baseUnit: 'g' },
  'CHOP ONION': { rate: 0.04, baseUnit: 'g' },
  'CHOPED ONION': { rate: 0.04, baseUnit: 'g' },
  'COPED CAPSICUM': { rate: 0.05, baseUnit: 'g' },
  'CHOPPED CAPSICUM': { rate: 0.05, baseUnit: 'g' },
  'OIL': { rate: 0.13, baseUnit: 'ml' },
  'COFFEE POUCH': { rate: 52, baseUnit: 'pcs' },
  'COLD CHOCOLATE': { rate: 45, baseUnit: 'pcs' },
  'COFFEE': { rate: 0.5, baseUnit: 'g' },
  'CHOCOLATE': { rate: 0.4, baseUnit: 'g' },
  'COFFEE GLASS': { rate: 1.5, baseUnit: 'pcs' },
  'PAPPER GLASS': { rate: 1.5, baseUnit: 'pcs' },
  'PAPER STRAW': { rate: 0.3, baseUnit: 'pcs' },
  'CORN': { rate: 0.12, baseUnit: 'g' },
  'SWEET CORN': { rate: 0.12, baseUnit: 'g' },
  'TANDOORI PANEER': { rate: 0.4, baseUnit: 'g' },
  'PIZZA PUREE': { rate: 0.12, baseUnit: 'g' },
};

function calcAutoIngredientCost(ingName: string, qtyStr: string): string {
  const cleanName = ingName.trim().toUpperCase().replace(/\s+/g, ' ');
  const cleanQty = qtyStr.trim().toLowerCase();
  if (!cleanName || !cleanQty) return '';

  let spec = RAW_MATERIAL_RATES[cleanName];
  if (!spec) {
    for (const [k, v] of Object.entries(RAW_MATERIAL_RATES)) {
      if (cleanName.includes(k) || k.includes(cleanName)) {
        spec = v;
        break;
      }
    }
  }
  if (!spec) return '';

  const m = cleanQty.match(/^(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|ml|l|ltr|pcs|pc|pic|pics)?$/i);
  if (!m) return '';
  let val = parseFloat(m[1]);
  const unit = (m[2] || '').toLowerCase();

  if (unit === 'kg' || unit === 'l' || unit === 'ltr') {
    val *= 1000;
  }
  const cost = val * spec.rate;
  return Number.isFinite(cost) ? cost.toFixed(2) : '';
}

interface FactoryLotPreset {
  name: string;
  lotSize: number;
  unit: 'kg' | 'g' | 'L' | 'ml' | 'pcs';
  ratePerLot: number;
}

const BURGER_RAW_MATERIAL_ORDER: FactoryLotPreset[] = [
  { name: 'BROWN BUN', lotSize: 6, unit: 'pcs', ratePerLot: 36 },
  { name: 'VEG TIKKI', lotSize: 240, unit: 'pcs', ratePerLot: 1440 },
  { name: 'SCHEZWAN CHUTNEY', lotSize: 1, unit: 'kg', ratePerLot: 400 },
  { name: 'WHITE MAYO', lotSize: 1, unit: 'kg', ratePerLot: 75 },
  { name: 'CHOP ONION', lotSize: 1, unit: 'kg', ratePerLot: 40 },
  { name: 'OIL', lotSize: 1, unit: 'L', ratePerLot: 130 },
  { name: 'TOM MAYO', lotSize: 20, unit: 'g', ratePerLot: 2 },
  { name: 'CHEEZY SPREAD', lotSize: 1, unit: 'kg', ratePerLot: 225 },
  { name: 'TANDOORI MAYO', lotSize: 1, unit: 'kg', ratePerLot: 120 },
  { name: 'CHATPATA MAYO', lotSize: 1, unit: 'kg', ratePerLot: 120 },
  { name: 'PERI PERI MAYO', lotSize: 1, unit: 'kg', ratePerLot: 120 },
  { name: 'GREEN CHUTNEY', lotSize: 1, unit: 'kg', ratePerLot: 75 },
];

const FACTORY_LOT_CATALOG: FactoryLotPreset[] = [
  ...BURGER_RAW_MATERIAL_ORDER,
  { name: 'FROZEN FRIES', lotSize: 2.5, unit: 'kg', ratePerLot: 275 },
  { name: 'MOZZARELLA CHEESE', lotSize: 2, unit: 'kg', ratePerLot: 600 },
  { name: '2 KG BURGER PAPER', lotSize: 2, unit: 'kg', ratePerLot: 360 },
  { name: 'COFFEE POUCH', lotSize: 500, unit: 'ml', ratePerLot: 52 },
  { name: 'COLD CHOCOLATE', lotSize: 500, unit: 'ml', ratePerLot: 45 },
  { name: 'JAIN TIKKI', lotSize: 24, unit: 'pcs', ratePerLot: 144 },
  { name: 'PIZZA BASE', lotSize: 4, unit: 'pcs', ratePerLot: 56 },
  { name: 'GARLIC BREAD', lotSize: 15, unit: 'pcs', ratePerLot: 100 },
  { name: 'SANDWICH BREAD', lotSize: 4, unit: 'pcs', ratePerLot: 45 },
];

interface FactoryOrderRow {
  id: string;
  franchise: string;
  material: string;
  lotSize: number;
  unit: 'kg' | 'g' | 'L' | 'ml' | 'pcs';
  ratePerLot: number;
  lots: number;
}

function formatTotalLotQty(lotSize: number, unit: 'kg' | 'g' | 'L' | 'ml' | 'pcs', lots: number): string {
  const total = lotSize * lots;
  const fmt = (n: number) =>
    Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (unit === 'g' && total >= 1000) return `${fmt(total / 1000)} kg`;
  if (unit === 'ml' && total >= 1000) return `${fmt(total / 1000)} L`;
  return `${fmt(total)} ${unit}`;
}

interface MasterMergedPageProps {
  onSelectOutlet: (outletId: number) => void;
}

export const MasterMergedPage: React.FC<MasterMergedPageProps> = ({ onSelectOutlet }) => {
  const { datasets, setDatasets } = useUploadedData();
  const [dbData, setDbData] = useState<MasterMergedResponse | null>(null);
  const [dbOutlets, setDbOutlets] = useState<Outlet[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);

  // Filters
  const [selectedOutletName, setSelectedOutletName] = useState<string>('');
  const [itemSearch, setItemSearch] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<string>('outlet_name');
  const [coreItemsOnly, setCoreItemsOnly] = useState<boolean>(true);
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState<number>(1);
  const pageSize = 50;

  // Recipe BOM & Modal State
  const [dbRecipeBom, setDbRecipeBom] = useState<RecipeBomItem[]>([]);
  const [dbRecipeBomFile, setDbRecipeBomFile] = useState<string>('');
  const [recipeCategory, setRecipeCategory] = useState<string>('All');
  const [recipeSearch, setRecipeSearch] = useState<string>('');
  const [recipeOutlet, setRecipeOutlet] = useState<string>('');
  const [hideDbTotals, setHideDbTotals] = useState<boolean>(false);
  const [manualRecipes, setManualRecipes] = useState<RecipeBomItem[]>(() => {
    try {
      const saved = localStorage.getItem('sppro_manual_recipes_v1');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [showAddRecipe, setShowAddRecipe] = useState<boolean>(false);
  const [recCategory, setRecCategory] = useState<string>('Beverages');
  const [recName, setRecName] = useState<string>('');
  const [recSize, setRecSize] = useState<string>('Standard');
  const [recSalePrice, setRecSalePrice] = useState<string>('');
  const [recMakingOverride, setRecMakingOverride] = useState<string>('');
  const [recIngredients, setRecIngredients] = useState<Array<{ name: string; qty: string; cost: string }>>([
    { name: '', qty: '', cost: '' },
  ]);

  // Franchise Factory Raw Material Lot Purchase State (all raw materials pre-loaded)
  const buildDefaultFactoryOrders = (franchiseName = 'All Franchises'): FactoryOrderRow[] =>
    FACTORY_LOT_CATALOG.map((p, idx) => ({
      id: `preset-${idx}-${p.name}`,
      franchise: franchiseName,
      material: p.name,
      lotSize: p.lotSize,
      unit: p.unit,
      ratePerLot: p.ratePerLot,
      lots: 0,
    }));

  const [factoryOrders, setFactoryOrders] = useState<FactoryOrderRow[]>(() => {
    try {
      const saved = localStorage.getItem('sppro_factory_orders_v2');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return buildDefaultFactoryOrders('All Franchises');
  });
  const [facFranchise, setFacFranchise] = useState<string>('');

  const persistFactoryOrders = (next: FactoryOrderRow[]) => {
    setFactoryOrders(next);
    try {
      localStorage.setItem('sppro_factory_orders_v2', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const [factoryCart, setFactoryCart] = useState<FactoryOrderRow[]>(() => {
    try {
      const saved = localStorage.getItem('sppro_factory_cart_v1');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [placedOrders, setPlacedOrders] = useState<
    Array<{ id: string; date: string; franchise: string; items: FactoryOrderRow[]; totalAmt: number; totalLots: number }>
  >(() => {
    try {
      const saved = localStorage.getItem('sppro_placed_factory_orders_v1');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [checkoutItems, setCheckoutItems] = useState<FactoryOrderRow[] | null>(null);
  const [cartNotice, setCartNotice] = useState<string | null>(null);

  const persistCart = (next: FactoryOrderRow[]) => {
    setFactoryCart(next);
    try {
      localStorage.setItem('sppro_factory_cart_v1', JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleAddActiveToCart = () => {
    const active = factoryOrders.filter((r) => r.lots > 0);
    if (active.length === 0) {
      setCartNotice('Increase Lots Ordered (+ button) on at least 1 raw material first.');
      setTimeout(() => setCartNotice(null), 3500);
      return;
    }
    const next = [...factoryCart];
    for (const item of active) {
      const idx = next.findIndex(
        (c) =>
          c.material.toUpperCase() === item.material.toUpperCase() &&
          c.franchise.toLowerCase() === item.franchise.toLowerCase()
      );
      if (idx >= 0) {
        next[idx] = { ...next[idx], lots: next[idx].lots + item.lots };
      } else {
        next.push({ ...item, id: `cart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` });
      }
    }
    persistCart(next);
    setCartNotice(`Added ${active.length} item(s) to Cart!`);
    setTimeout(() => setCartNotice(null), 3500);
  };

  const handleBuyNow = (source: 'table' | 'cart') => {
    const items = source === 'cart' ? factoryCart : factoryOrders.filter((r) => r.lots > 0);
    if (items.length === 0) {
      setCartNotice('Select at least 1 lot before clicking Buy Now.');
      setTimeout(() => setCartNotice(null), 3500);
      return;
    }
    setCheckoutItems(items);
  };

  const handleConfirmPlaceOrder = () => {
    if (!checkoutItems || checkoutItems.length === 0) return;
    const totalAmt = checkoutItems.reduce((s, r) => s + r.ratePerLot * r.lots, 0);
    const totalLots = checkoutItems.reduce((s, r) => s + r.lots, 0);
    const franchise = checkoutItems[0]?.franchise || 'All Franchises';
    const orderRecord = {
      id: `ORD-${Date.now().toString().slice(-6)}`,
      date: new Date().toLocaleString(),
      franchise,
      items: checkoutItems,
      totalAmt,
      totalLots,
    };
    const nextPlaced = [orderRecord, ...placedOrders];
    setPlacedOrders(nextPlaced);
    try {
      localStorage.setItem('sppro_placed_factory_orders_v1', JSON.stringify(nextPlaced));
    } catch {
      // ignore
    }
    persistCart([]);
    persistFactoryOrders(buildDefaultFactoryOrders(facFranchise.trim() || 'All Franchises'));
    setCheckoutItems(null);
    setCartNotice(`Order ${orderRecord.id} placed successfully for ₹${totalAmt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}!`);
    setTimeout(() => setCartNotice(null), 5000);
  };
  const [modalRecipe, setModalRecipe] = useState<{
    recipe: RecipeBomItem | null;
    clickedItemName?: string;
  } | null>(null);

  useEffect(() => {
    fetchOutletsList().then(setDbOutlets).catch(() => {});
    fetch('/api/analytics/recipe-bom')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json && Array.isArray(json.recipes) && json.recipes.length > 0) {
          setDbRecipeBom(json.recipes);
          setDbRecipeBomFile(json.filename || '');
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const activeOutlet = recipeOutlet || selectedOutletName;
    const matchedDbOutlet = dbOutlets.find((o) => o.official_name === activeOutlet);
    fetchMasterMergedTable({
      outletId: matchedDbOutlet?.id,
      itemSearch: itemSearch || undefined,
      status: statusFilter,
      dateFilter: dateFilter,
      sortBy: sortBy,
      sortOrder: sortOrder,
      page: 1,
      limit: 5000,
    })
      .then((res) => {
        if (!cancelled) setDbData(res);
      })
      .catch(() => {
        if (!cancelled) setDbData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [recipeOutlet, selectedOutletName, itemSearch, statusFilter, dateFilter, sortBy, sortOrder, page, dbOutlets]);

  const uploadedBomDataset = useMemo(
    () => [...datasets].reverse().find((d) => d.mode === 'recipe_bom' && d.recipe_bom && d.recipe_bom.length > 0),
    [datasets]
  );

  const bomItems = useMemo<RecipeBomItem[]>(() => {
    const base = uploadedBomDataset?.recipe_bom?.length ? uploadedBomDataset.recipe_bom : [];
    if (manualRecipes.length === 0) return base;
    const manualMap = new Map(manualRecipes.map((r) => [r.name.toLowerCase().trim(), r]));
    const merged = [...manualRecipes];
    for (const item of base) {
      if (!manualMap.has(item.name.toLowerCase().trim())) {
        merged.push(item);
      }
    }
    return merged;
  }, [uploadedBomDataset, manualRecipes]);

  const persistManualRecipes = (next: RecipeBomItem[]) => {
    setManualRecipes(next);
    try {
      localStorage.setItem('sppro_manual_recipes_v1', JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const handleSaveManualRecipe = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = recName.trim();
    if (!cleanName) return;
    const cleanIngs = recIngredients
      .filter((ing) => ing.name.trim() !== '')
      .map((ing) => ({
        name: ing.qty.trim() ? `${ing.name.trim()} (${ing.qty.trim()})` : ing.name.trim(),
        cost: parseFloat(ing.cost) || 0,
      }));
    const ingSum = cleanIngs.reduce((s, i) => s + i.cost, 0);
    const makingCost = recMakingOverride.trim() !== '' ? parseFloat(recMakingOverride) || 0 : ingSum;
    const salePrice = parseFloat(recSalePrice) || 0;
    const profit = salePrice - makingCost;
    const marginPct = salePrice > 0 ? (profit * 100) / salePrice : 0;
    const rmPct = salePrice > 0 ? (makingCost * 100) / salePrice : 0;

    const newItem: RecipeBomItem = {
      name: cleanName,
      category: recCategory,
      size: recSize.trim() || 'Standard',
      cheese: 'Standard',
      ingredients: cleanIngs,
      making_cost: Math.round(makingCost * 100) / 100,
      sale_price: Math.round(salePrice * 100) / 100,
      profit: Math.round(profit * 100) / 100,
      rm_pct: Math.round(rmPct * 100) / 100,
      margin_pct: Math.round(marginPct * 100) / 100,
      classification: marginPct >= 48 ? 'High Margin' : marginPct <= 35 ? 'Low Margin' : 'Medium Margin',
      is_combo: recCategory === 'Combos',
    };

    const next = [
      newItem,
      ...manualRecipes.filter((r) => r.name.toLowerCase().trim() !== cleanName.toLowerCase()),
    ];
    persistManualRecipes(next);
    setRecName('');
    setRecSize('Standard');
    setRecSalePrice('');
    setRecMakingOverride('');
    setRecIngredients([{ name: '', qty: '', cost: '' }]);
    setShowAddRecipe(false);
  };

  const handleEditRecipe = (item: RecipeBomItem) => {
    setRecCategory(item.category || 'Beverages');
    setRecName(item.name);
    setRecSize(item.size || 'Standard');
    setRecSalePrice(String(item.sale_price || ''));
    const ingSum = item.ingredients.reduce((s, i) => s + (i.cost || 0), 0);
    setRecMakingOverride(
      Math.abs(ingSum - (item.making_cost || 0)) > 0.01 ? String(item.making_cost || '') : ''
    );
    setRecIngredients(
      item.ingredients.length > 0
        ? item.ingredients.map((i) => {
            const m = i.name.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
            return {
              name: m ? m[1].trim() : i.name,
              qty: m ? m[2].trim() : '',
              cost: String(i.cost || ''),
            };
          })
        : [{ name: '', qty: '', cost: '' }]
    );
    setShowAddRecipe(true);
  };

  // Build rows from uploaded Excel/CSV files when DB has no rows
  const excelRows = useMemo<MasterMergedRow[]>(() => {
    const rows: MasterMergedRow[] = [];
    let nextId = -1;

    for (const ds of datasets) {
      if (ds.mode === 'recipe_bom') continue;
      if (ds.outlets && ds.outlets.length > 0) {
        for (const o of ds.outlets) {
          if (!o.outlet || isTotalRowLabel(o.outlet)) continue;
          if (o.items && o.items.length > 0) {
            for (const it of o.items) {
              if (coreItemsOnly && !isCoreFoodItem(it.name)) continue;
              const sq = it.sales_qty ?? 0;
              const pq = it.purchase_units ?? 0;
              const matchedRecipe = sq > 0 ? findMatchingRecipe(it.name, bomItems) : null;
              const salesAmt =
                it.sales_amount && it.sales_amount > 0
                  ? it.sales_amount
                  : matchedRecipe
                  ? matchedRecipe.sale_price * sq
                  : 0;
              const purchAmt = it.purchase_amount && it.purchase_amount > 0 ? it.purchase_amount : 0;
              const status: 'both' | 'sold_only' | 'purchased_only' =
                sq > 0 && pq > 0 ? 'both' : sq > 0 ? 'sold_only' : 'purchased_only';
              rows.push({
                outlet_id: nextId--,
                outlet_name: resolveCanonicalOutlet(o.outlet),
                outlet_code: ds.category || undefined,
                item_id: nextId--,
                item_name: it.name,
                item_code: it.size || undefined,
                purchase_qty: pq,
                purchase_amount: purchAmt,
                sales_qty: sq,
                sales_amount: salesAmt,
                diff_qty: sq - pq,
                diff_amount: salesAmt - purchAmt,
                status,
              });
            }
          } else {
            const sq = o.summary?.total_sales_qty ?? 0;
            const pq = o.summary?.purchase_units ?? 0;
            const status: 'both' | 'sold_only' | 'purchased_only' =
              sq > 0 && pq > 0 ? 'both' : sq > 0 ? 'sold_only' : 'purchased_only';
            rows.push({
              outlet_id: nextId--,
              outlet_name: o.outlet,
              outlet_code: ds.category || undefined,
              item_id: nextId--,
              item_name: ds.category || ds.filename,
              purchase_qty: pq,
              purchase_amount: 0,
              sales_qty: sq,
              sales_amount: 0,
              diff_qty: sq - pq,
              diff_amount: 0,
              status,
            });
          }
        }
      } else if (ds.raw_sheets && ds.raw_sheets.length > 0) {
        for (const sheet of ds.raw_sheets) {
          const headers = sheet.headers || [];
          const rawRows = sheet.rows || [];
          if (headers.length === 0 || rawRows.length === 0) continue;

          let outletColIdx = headers.findIndex((h) => {
            const low = String(h || '').toLowerCase();
            return low.includes('outlet') || low.includes('location') || low.includes('branch') || low.includes('store');
          });
          if (outletColIdx === -1) outletColIdx = 0;

          for (const r of rawRows) {
            const outletName = String(r[outletColIdx] ?? '').trim();
            if (!outletName || isTotalRowLabel(outletName) || /^[\d.,\-%]+$/.test(outletName)) continue;
            headers.forEach((h, cIdx) => {
              if (cIdx === outletColIdx || !h) return;
              if (coreItemsOnly && !isCoreFoodItem(h)) return;
              const num = parseFloat(String(r[cIdx] ?? '').replace(/,/g, ''));
              if (isNaN(num)) return;
              rows.push({
                outlet_id: nextId--,
                outlet_name: outletName,
                outlet_code: sheet.sheet_name,
                item_id: nextId--,
                item_name: h,
                purchase_qty: 0,
                purchase_amount: 0,
                sales_qty: num,
                sales_amount: 0,
                diff_qty: num,
                diff_amount: 0,
                status: 'sold_only',
              });
            });
          }
        }
      }
    }
    return rows;
  }, [datasets, bomItems, coreItemsOnly]);

  const hasUploadedExcel = excelRows.length > 0;
  const useExcelFallback = true;

  // Unique outlets list for dropdown (only from uploaded Excels, never stale DB)
  const outletOptions = useMemo<string[]>(() => {
    const seen = new Map<string, string>();
    if (hasUploadedExcel) {
      for (const r of excelRows) {
        const k = normalizeOutletStr(r.outlet_name);
        if (k && !seen.has(k)) seen.set(k, r.outlet_name);
      }
      return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
    }
    return [];
  }, [excelRows, hasUploadedExcel]);

  const data = useMemo<MasterMergedResponse | null>(() => {
    if (excelRows.length === 0) {
      if (bomItems.length > 0) {
        const totSale = bomItems.reduce((s, r) => s + (r.sale_price || 0), 0);
        const totMaking = bomItems.reduce((s, r) => s + (r.making_cost || 0), 0);
        return {
          total: bomItems.length,
          page: 1,
          limit: pageSize,
          total_sales_amount: totSale,
          total_purchase_amount: totMaking,
          total_variance_amount: totSale - totMaking,
          total_sales_qty: bomItems.length,
          total_purchase_qty: bomItems.length,
          rows: [],
        };
      }
      return {
        total: 0,
        page: 1,
        limit: pageSize,
        total_sales_amount: 0,
        total_purchase_amount: 0,
        total_variance_amount: 0,
        total_sales_qty: 0,
        total_purchase_qty: 0,
        rows: [],
      };
    }

    let filtered = excelRows;
    if (selectedOutletName) {
      const targetKey = normalizeOutletStr(selectedOutletName);
      filtered = filtered.filter((r) => normalizeOutletStr(r.outlet_name) === targetKey);
    }
    if (itemSearch.trim()) {
      const q = itemSearch.trim();
      filtered = filtered.filter(
        (r) =>
          fuzzyMatch(q, r.item_name, r.outlet_name) ||
          fuzzyOutletScore(q, r.item_name) >= 55 ||
          fuzzyOutletScore(q, r.outlet_name) >= 55
      );
    }
    if (statusFilter === 'both') {
      filtered = filtered.filter((r) => r.status === 'both');
    } else if (statusFilter === 'sold_only') {
      filtered = filtered.filter((r) => r.status === 'sold_only');
    } else if (statusFilter === 'purchased_only') {
      filtered = filtered.filter((r) => r.status === 'purchased_only');
    } else if (statusFilter === 'variance_only') {
      filtered = filtered.filter((r) => r.diff_qty !== 0);
    }

    const sorted = [...filtered].sort((a, b) => {
      const dir = sortOrder === 'asc' ? 1 : -1;
      if (sortBy === 'outlet_name' || sortBy === 'item_name') {
        return String(a[sortBy]).localeCompare(String(b[sortBy])) * dir;
      }
      return (Number((a as any)[sortBy] ?? 0) - Number((b as any)[sortBy] ?? 0)) * dir;
    });

    const totalSalesQty = sorted.reduce((acc, r) => acc + r.sales_qty, 0);
    const totalPurchQty = sorted.reduce((acc, r) => acc + r.purchase_qty, 0);
    const startIdx = (page - 1) * pageSize;
    return {
      total: sorted.length,
      page,
      limit: pageSize,
      total_sales_amount: 0,
      total_purchase_amount: 0,
      total_variance_amount: 0,
      total_sales_qty: totalSalesQty,
      total_purchase_qty: totalPurchQty,
      rows: sorted.slice(startIdx, startIdx + pageSize),
    };
  }, [useExcelFallback, dbData, excelRows, selectedOutletName, itemSearch, statusFilter, sortBy, sortOrder, page]);

  const handleSort = (field: string) => {
    if (sortBy === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(field);
      setSortOrder(field.includes('amount') || field.includes('qty') ? 'desc' : 'asc');
    }
    setPage(1);
  };

  const handleQuickUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const uploaded: UploadResult[] = [];
      for (const file of Array.from(files)) {
        const res = await parseExcelFileClientSide(file, { periodLabel: file.name });
        uploaded.push(res);
      }
      if (uploaded.length > 0) {
        setHideDbTotals(false);
        const bomUpload = [...uploaded].reverse().find((u) => u.mode === 'recipe_bom' && u.recipe_bom?.length);
        if (bomUpload && bomUpload.recipe_bom) {
          setDbRecipeBom(bomUpload.recipe_bom);
          setDbRecipeBomFile(bomUpload.filename);
          setTimeout(() => {
            document.getElementById('merged-recipes-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 150);
        }
        setDatasets((prev) => {
          const map = new Map(prev.map((d) => [d.filename, d]));
          for (const u of uploaded) map.set(u.filename, u);
          return [...map.values()];
        });
        setPage(1);
      }
    } finally {
      setUploading(false);
    }
  };

  const handleClearAllExcels = () => {
    setDatasets([]);
    setDbRecipeBom([]);
    setDbRecipeBomFile('');
    setHideDbTotals(true);
    setRecipeOutlet('');
    setRecipeSearch('');
    setRecipeCategory('All');
    setPage(1);
  };

  const handleExportExcel = () => {
    const params = new URLSearchParams();
    const matchedDbOutlet = dbOutlets.find((o) => o.official_name === selectedOutletName);
    if (matchedDbOutlet) params.append('outlet_id', matchedDbOutlet.id.toString());
    if (itemSearch) params.append('item_search', itemSearch);
    if (statusFilter !== 'all') params.append('status', statusFilter);
    if (dateFilter !== 'all') params.append('date_filter', dateFilter);

    window.open(`/api/exports/master-merged-excel?${params.toString()}`, '_blank');
  };

  const formatCurrency = (val: number) => {
    return `₹${val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const totalPages = data ? Math.ceil(data.total / pageSize) || 1 : 1;

  const bomSourceFilename = uploadedBomDataset?.filename || dbRecipeBomFile || '';

  const recipeCategories = useMemo(
    () => ['All', ...Array.from(new Set(bomItems.map((i) => i.category)))],
    [bomItems]
  );

  const filteredRecipes = useMemo(() => {
    return bomItems.filter((item) => {
      if (recipeCategory !== 'All' && item.category !== recipeCategory) return false;
      if (recipeSearch.trim()) {
        return (
          fuzzyMatch(recipeSearch, item.name, item.category) ||
          item.ingredients.some((ing) => fuzzyMatch(recipeSearch, ing.name))
        );
      }
      return true;
    });
  }, [bomItems, recipeCategory, recipeSearch]);

  const allOutlets = useMemo<string[]>(() => {
    if (outletOptions.length > 0) return outletOptions;
    return DEFAULT_OUTLETS.map((o) => o.official_name).sort((a, b) => a.localeCompare(b));
  }, [outletOptions]);

  const outletMetricsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        qtySold: number;
        making: number;
        sale: number;
        profit: number;
        marginPct: number;
        hasSales: boolean;
      }
    >();

    const sourceRows: MasterMergedRow[] = useExcelFallback
      ? excelRows.filter((r) =>
          recipeOutlet
            ? normalizeOutletStr(r.outlet_name) === normalizeOutletStr(recipeOutlet)
            : true
        )
      : (dbData?.rows || []).filter((r) =>
          (coreItemsOnly ? isCoreFoodItem(r.item_name) : true) &&
          (recipeOutlet
            ? normalizeOutletStr(r.outlet_name) === normalizeOutletStr(recipeOutlet)
            : true)
        );

    const aggByRecipe = new Map<string, { qty: number; amt: number }>();
    for (const row of sourceRows) {
      if ((row.sales_qty || 0) <= 0) continue;
      const matched = findMatchingRecipe(row.item_name, bomItems);
      if (!matched) continue;
      const cur = aggByRecipe.get(matched.name) || { qty: 0, amt: 0 };
      cur.qty += row.sales_qty || 0;
      cur.amt += row.sales_amount || 0;
      aggByRecipe.set(matched.name, cur);
    }

    for (const item of bomItems) {
      const agg = aggByRecipe.get(item.name);
      if (agg && agg.qty > 0) {
        const making = item.making_cost * agg.qty;
        const sale = agg.amt > 0 ? agg.amt : item.sale_price * agg.qty;
        const profit = sale - making;
        const marginPct = sale > 0 ? (profit / sale) * 100 : item.margin_pct;
        map.set(item.name, {
          qtySold: agg.qty,
          making,
          sale,
          profit,
          marginPct,
          hasSales: true,
        });
      } else {
        map.set(item.name, {
          qtySold: 0,
          making: item.making_cost,
          sale: item.sale_price,
          profit: item.profit,
          marginPct: item.margin_pct,
          hasSales: false,
        });
      }
    }
    return map;
  }, [bomItems, useExcelFallback, excelRows, dbData, recipeOutlet]);

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      {/* Top Banner & Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2">
            <span className="px-2.5 py-0.5 rounded text-xs font-bold bg-blue-100 text-blue-800 uppercase tracking-wider">
              Unified Master Reconciliation
            </span>
            <span className="text-slate-400 text-xs">• Cross-Outlet & Item Consolidated</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-1">
            Food Items &amp; Recipes
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Every item across every franchise outlet merged into a single reconciliation table with side-by-side sales and purchase figures.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start lg:self-center">
          <label className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold flex items-center space-x-2 shadow-md transition-all cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>{uploading ? 'Uploading...' : 'Upload Excel / CSV'}</span>
            <input
              type="file"
              multiple
              accept=".xlsx,.xlsm,.xls,.csv"
              className="hidden"
              onChange={handleQuickUpload}
            />
          </label>
          <button
            type="button"
            onClick={handleClearAllExcels}
            className="px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold flex items-center space-x-2 shadow-md transition-all"
            title="Clear all uploaded Excel files and reset totals"
          >
            <Trash2 className="w-4 h-4" />
            <span>Clear All Excels</span>
          </button>
          <button
            onClick={handleExportExcel}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center space-x-2 shadow-md transition-all"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Export Unified Master Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* Aggregate KPI Strip */}
      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <div className="p-3 bg-slate-50 rounded-lg">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Rows</p>
            <p className="text-lg font-bold text-slate-800 mt-0.5">{data.total.toLocaleString()}</p>
            <p className="text-[11px] text-slate-400">Outlet x Item pairs</p>
          </div>
          <div className="p-3 bg-emerald-50/60 rounded-lg border border-emerald-100">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Total Sales Value</p>
            <p className="text-lg font-bold text-emerald-800 mt-0.5">{formatCurrency(data.total_sales_amount)}</p>
            <p className="text-[11px] text-emerald-600 font-medium">{data.total_sales_qty.toLocaleString()} units</p>
          </div>
          <div className="p-3 bg-purple-50/60 rounded-lg border border-purple-100">
            <p className="text-[10px] font-bold uppercase tracking-wider text-purple-700">Total Purchase Value</p>
            <p className="text-lg font-bold text-purple-800 mt-0.5">{formatCurrency(data.total_purchase_amount)}</p>
            <p className="text-[11px] text-purple-600 font-medium">{data.total_purchase_qty.toLocaleString()} units</p>
          </div>
          <div className="p-3 bg-blue-50/60 rounded-lg border border-blue-100">
            <p className="text-[10px] font-bold uppercase tracking-wider text-blue-700">Net Variance (S - P)</p>
            <p className={`text-lg font-bold mt-0.5 ${data.total_variance_amount >= 0 ? 'text-blue-900' : 'text-rose-700'}`}>
              {data.total_variance_amount >= 0 ? '+' : ''}{formatCurrency(data.total_variance_amount)}
            </p>
            <p className="text-[11px] text-blue-600 font-medium">Operational variance</p>
          </div>
          <div className="p-3 bg-slate-50 rounded-lg">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Outlets</p>
            <p className="text-lg font-bold text-slate-800 mt-0.5">{outletOptions.length}</p>
            <p className="text-[11px] text-slate-400">Available locations</p>
          </div>
        </div>
      )}

      {/* Food & Beverage Recipes Section (populated from uploaded Excel or saved BOM) */}
      <div id="merged-recipes-section" className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-5 border-b border-slate-100 bg-slate-50/60 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <Utensils className="w-4 h-4 text-blue-600" />
                <span>Food &amp; Beverage Recipes</span>
              </h2>
              {bomSourceFilename && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                  Loaded from {bomSourceFilename} ({bomItems.length} items)
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any food or beverage item below to view its full recipe and ingredients.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:w-auto">
            <button
              type="button"
              onClick={() => setShowAddRecipe((v) => !v)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Recipe</span>
            </button>

            <select
              value={recipeOutlet}
              onChange={(e) => setRecipeOutlet(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-semibold bg-white outline-none focus:border-blue-500 max-w-xs"
            >
              <option value="">All Outlets ({allOutlets.length})</option>
              {allOutlets.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search food or beverage..."
                value={recipeSearch}
                onChange={(e) => setRecipeSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-blue-500 bg-white"
              />
            </div>
          </div>
        </div>

        {/* Manual Recipe Add / Edit Form */}
        {showAddRecipe && (() => {
          const ingSum = recIngredients.reduce((s, i) => s + (parseFloat(i.cost) || 0), 0);
          const makingVal = recMakingOverride.trim() !== '' ? parseFloat(recMakingOverride) || 0 : ingSum;
          const saleVal = parseFloat(recSalePrice) || 0;
          const profitVal = saleVal - makingVal;
          const marginVal = saleVal > 0 ? (profitVal * 100) / saleVal : 0;
          return (
            <form
              onSubmit={handleSaveManualRecipe}
              className="p-5 bg-blue-50/70 border-b border-blue-200 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Utensils className="w-4 h-4 text-blue-600" />
                  Add / Edit Food &amp; Beverage Recipe
                </h3>
                <button
                  type="button"
                  onClick={() => setShowAddRecipe(false)}
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Category *</label>
                  <select
                    value={recCategory}
                    onChange={(e) => setRecCategory(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-blue-500 font-semibold"
                  >
                    <option value="Beverages">Beverages</option>
                    <option value="Burgers">Burgers</option>
                    <option value="Pizzas">Pizzas</option>
                    <option value="French Fries">French Fries</option>
                    <option value="Sandwiches">Sandwiches</option>
                    <option value="Garlic Bread">Garlic Bread</option>
                    <option value="Combos">Combos</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                    Food / Beverage Item *
                  </label>
                  <input
                    type="text"
                    required
                    value={recName}
                    onChange={(e) => setRecName(e.target.value)}
                    placeholder="e.g. COLD COFFEE 25"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-blue-500 font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Size / Variant</label>
                  <input
                    type="text"
                    value={recSize}
                    onChange={(e) => setRecSize(e.target.value)}
                    placeholder="e.g. Small (250ml)"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Sale Price (₹) *</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={recSalePrice}
                    onChange={(e) => setRecSalePrice(e.target.value)}
                    placeholder="e.g. 25"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-blue-500 font-semibold"
                  />
                </div>
              </div>

              {/* Ingredients / Raw Materials */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase text-slate-600">
                    Ingredients (Raw Material + Grams / Qty → Auto Cost ₹)
                  </label>
                  <button
                    type="button"
                    onClick={() => setRecIngredients((prev) => [...prev, { name: '', qty: '', cost: '' }])}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-blue-300 text-blue-700 text-[11px] font-bold hover:bg-blue-50"
                  >
                    <Plus className="w-3 h-3" /> Add Ingredient
                  </button>
                </div>
                <datalist id="raw-material-rate-options">
                  {Object.keys(RAW_MATERIAL_RATES).map((rm) => (
                    <option key={rm} value={rm} />
                  ))}
                </datalist>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {recIngredients.map((ing, iIdx) => (
                    <div key={iIdx} className="flex items-center gap-2 bg-white p-2 rounded-lg border border-slate-200">
                      <input
                        type="text"
                        list="raw-material-rate-options"
                        value={ing.name}
                        onChange={(e) => {
                          const nextName = e.target.value;
                          const autoCost = calcAutoIngredientCost(nextName, ing.qty);
                          setRecIngredients((prev) =>
                            prev.map((row, idx) =>
                              idx === iIdx
                                ? { ...row, name: nextName, cost: autoCost !== '' ? autoCost : row.cost }
                                : row
                            )
                          );
                        }}
                        placeholder="Raw Material (e.g. WHITE MAYO)"
                        className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-slate-200 rounded outline-none focus:border-blue-500"
                      />
                      <input
                        type="text"
                        value={ing.qty}
                        onChange={(e) => {
                          const nextQty = e.target.value;
                          const autoCost = calcAutoIngredientCost(ing.name, nextQty);
                          setRecIngredients((prev) =>
                            prev.map((row, idx) =>
                              idx === iIdx
                                ? { ...row, qty: nextQty, cost: autoCost !== '' ? autoCost : row.cost }
                                : row
                            )
                          );
                        }}
                        placeholder="Qty (20g, 1)"
                        className="w-24 px-2 py-1.5 text-xs border border-slate-200 rounded outline-none focus:border-blue-500 text-center font-semibold"
                      />
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={ing.cost}
                        onChange={(e) =>
                          setRecIngredients((prev) =>
                            prev.map((row, idx) => (idx === iIdx ? { ...row, cost: e.target.value } : row))
                          )
                        }
                        placeholder="Auto ₹"
                        className="w-20 px-2 py-1.5 text-xs border border-slate-200 rounded outline-none focus:border-blue-500 text-right font-bold text-rose-700"
                      />
                      {recIngredients.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setRecIngredients((prev) => prev.filter((_, idx) => idx !== iIdx))}
                          className="p-1 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Live Making / Sale / Profit / Margin Preview + Save */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-blue-200">
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-slate-600">Making (₹):</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={recMakingOverride}
                      onChange={(e) => setRecMakingOverride(e.target.value)}
                      placeholder={ingSum.toFixed(2)}
                      className="w-24 px-2 py-1 text-xs bg-white border border-slate-300 rounded font-bold text-rose-700 text-right"
                    />
                  </div>
                  <span className="font-bold text-slate-700">
                    Sale: <span className="text-slate-900">₹{saleVal.toFixed(2)}</span>
                  </span>
                  <span className="font-bold text-slate-700">
                    Profit: <span className="text-emerald-700">₹{profitVal.toFixed(2)}</span>
                  </span>
                  <span className="font-bold text-slate-700">
                    Margin %: <span className="text-blue-700">{marginVal.toFixed(1)}%</span>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddRecipe(false)}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-bold text-white bg-blue-600 rounded-lg hover:bg-blue-700"
                  >
                    Save Recipe
                  </button>
                </div>
              </div>
            </form>
          );
        })()}

        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto">
          {recipeCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setRecipeCategory(cat)}
              className={`px-3 py-1 rounded-full text-[11px] font-bold whitespace-nowrap transition ${
                recipeCategory === cat
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto max-h-[520px]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200 z-10">
              <tr>
                <th className="py-2.5 px-4">Category</th>
                <th className="py-2.5 px-4">Food / Beverage Item</th>
                <th className="py-2.5 px-4">Outlet Name</th>
                <th className="py-2.5 px-4 text-right">Qty Sold</th>
                <th className="py-2.5 px-4 text-right">Making (₹)</th>
                <th className="py-2.5 px-4 text-right">Sale (₹)</th>
                <th className="py-2.5 px-4 text-right">Profit (₹)</th>
                <th className="py-2.5 px-4 text-center">Margin %</th>
                <th className="py-2.5 px-3 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRecipes.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-10 px-4 text-center text-slate-400">
                    No manual recipes added yet. Click <strong className="text-blue-600">+ Add Recipe</strong> above to add your food items and recipes.
                  </td>
                </tr>
              )}
              {filteredRecipes.map((item, idx) => {
                const isManual = manualRecipes.some(
                  (mr) => mr.name.toLowerCase().trim() === item.name.toLowerCase().trim()
                );
                const m = outletMetricsMap.get(item.name) || {
                  qtySold: 0,
                  making: item.making_cost,
                  sale: item.sale_price,
                  profit: item.profit,
                  marginPct: item.margin_pct,
                  hasSales: false,
                };
                return (
                  <tr
                    key={`${item.category}-${item.name}-${idx}`}
                    onClick={() => setModalRecipe({ recipe: item })}
                    className="hover:bg-blue-50/40 transition cursor-pointer"
                  >
                    <td className="py-2.5 px-4 font-semibold text-slate-700">{item.category}</td>
                    <td className="py-2.5 px-4 font-bold text-blue-700 hover:underline">{item.name}</td>
                    <td className="py-2.5 px-4 text-slate-600 font-medium">
                      {recipeOutlet ? (
                        <span className="text-slate-800 font-semibold">{recipeOutlet}</span>
                      ) : (
                        <span className="text-slate-500">All Outlets ({allOutlets.length})</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-bold text-slate-700 tabular-nums">
                      {m.hasSales ? (
                        m.qtySold.toLocaleString()
                      ) : (
                        <span className="text-[10px] font-semibold text-slate-400">1 unit (recipe)</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-semibold text-rose-700 tabular-nums">
                      ₹{m.making.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="py-2.5 px-4 text-right font-bold text-slate-900 tabular-nums">
                      ₹{m.sale.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="py-2.5 px-4 text-right font-bold text-emerald-700 tabular-nums">
                      ₹{m.profit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="py-2.5 px-4 text-center font-extrabold text-blue-700 tabular-nums">
                      {m.marginPct.toFixed(1)}%
                    </td>
                    <td
                      className="py-2.5 px-3 text-center"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleEditRecipe(item)}
                          className="p-1 rounded hover:bg-blue-100 text-slate-500 hover:text-blue-700"
                          title="Edit Recipe"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {isManual && (
                          <button
                            type="button"
                            onClick={() =>
                              persistManualRecipes(
                                manualRecipes.filter(
                                  (mr) => mr.name.toLowerCase().trim() !== item.name.toLowerCase().trim()
                                )
                              )
                            }
                            className="p-1 rounded hover:bg-red-100 text-slate-500 hover:text-red-600"
                            title="Delete Manual Recipe"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Franchise Factory Raw Material Lot Purchase Calculator */}
      <div className="bg-white rounded-xl border border-amber-200 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-amber-200 bg-amber-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-slate-900 text-base flex items-center gap-2">
              <Utensils className="w-4 h-4 text-amber-600" />
              <span>Franchise Factory Raw Material Purchase (Lot Calculator)</span>
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              When a franchise buys raw material from the factory (e.g. 1 kg = ₹100), increasing the lots automatically increases total kg / g / L / ml / pcs and total amount (₹).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-center">
            <input
              type="text"
              list="factory-outlet-options"
              value={facFranchise}
              onChange={(e) => {
                const val = e.target.value;
                setFacFranchise(val);
                const fLabel = val.trim() || 'All Franchises';
                persistFactoryOrders(factoryOrders.map((r) => ({ ...r, franchise: fLabel })));
              }}
              placeholder="Select Franchise / Outlet..."
              className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-amber-500 font-semibold w-64"
            />
            <datalist id="factory-outlet-options">
              {(allOutlets.length > 0 ? allOutlets : DEFAULT_OUTLETS.map((d) => d.official_name)).map((o, idx) => (
                <option key={idx} value={o} />
              ))}
            </datalist>
            <button
              type="button"
              onClick={() => persistFactoryOrders(buildDefaultFactoryOrders(facFranchise.trim() || 'All Franchises'))}
              className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold"
            >
              Reset Lots to 0
            </button>
          </div>
        </div>

        {/* Franchise Factory Orders Table (All Raw Materials Pre-Loaded) */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4">Franchise / Outlet</th>
                <th className="py-2.5 px-4">Raw Material</th>
                <th className="py-2.5 px-4 text-center">Lot Size</th>
                <th className="py-2.5 px-4 text-right">Rate / Lot (₹)</th>
                <th className="py-2.5 px-4 text-center">Lots Ordered</th>
                <th className="py-2.5 px-4 text-right">Total Qty (kg/g/L/ml/pcs)</th>
                <th className="py-2.5 px-4 text-right">Total Amount (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {factoryOrders.map((row) => (
                <tr key={row.id} className="hover:bg-amber-50/30">
                  <td className="py-2.5 px-4 font-semibold text-blue-700">{row.franchise}</td>
                  <td className="py-2.5 px-4 font-bold text-slate-900">{row.material}</td>
                  <td className="py-2.5 px-4 text-center font-medium text-slate-600">
                    {row.lotSize} {row.unit}
                  </td>
                  <td className="py-2.5 px-4 text-right font-semibold text-slate-700 tabular-nums">
                    ₹{row.ratePerLot.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td className="py-2.5 px-4 text-center">
                    <div className="inline-flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white">
                      <button
                        type="button"
                        onClick={() =>
                          persistFactoryOrders(
                            factoryOrders.map((r) =>
                              r.id === row.id ? { ...r, lots: Math.max(0, r.lots - 1) } : r
                            )
                          )
                        }
                        className="px-2.5 py-1 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={row.lots}
                        onChange={(e) => {
                          const val = Math.max(0, parseFloat(e.target.value) || 0);
                          persistFactoryOrders(
                            factoryOrders.map((r) => (r.id === row.id ? { ...r, lots: val } : r))
                          );
                        }}
                        className="w-14 px-1 py-1 text-xs text-center font-extrabold text-amber-800 outline-none tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          persistFactoryOrders(
                            factoryOrders.map((r) =>
                              r.id === row.id ? { ...r, lots: r.lots + 1 } : r
                            )
                          )
                        }
                        className="px-2.5 py-1 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700"
                      >
                        +
                      </button>
                    </div>
                  </td>
                  <td className="py-2.5 px-4 text-right font-extrabold text-blue-700 tabular-nums">
                    {row.lots > 0 ? formatTotalLotQty(row.lotSize, row.unit, row.lots) : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-extrabold text-emerald-700 tabular-nums">
                    {row.lots > 0
                      ? `₹${(row.ratePerLot * row.lots).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-900 text-white text-xs font-bold">
              <tr>
                <td colSpan={4} className="py-3 px-4">
                  Grand Total ({factoryOrders.filter((r) => r.lots > 0).length} active / {factoryOrders.length} items)
                </td>
                <td className="py-3 px-4 text-center font-mono text-amber-300">
                  {factoryOrders.reduce((s, r) => s + r.lots, 0)} lots
                </td>
                <td className="py-3 px-4 text-right font-mono text-emerald-300" colSpan={2}>
                  <div className="flex flex-wrap items-center justify-end gap-3">
                    <span className="text-sm">
                      ₹{factoryOrders
                        .reduce((s, r) => s + r.ratePerLot * r.lots, 0)
                        .toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                    <button
                      type="button"
                      onClick={handleAddActiveToCart}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs shadow-sm transition-colors"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      <span>Add to Cart{factoryCart.length > 0 ? ` (${factoryCart.length})` : ''}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBuyNow('table')}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs shadow-sm transition-colors"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Buy Now</span>
                    </button>
                  </div>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {cartNotice && (
          <div className="mx-5 my-3 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{cartNotice}</span>
          </div>
        )}

        {/* Active Cart Summary */}
        {factoryCart.length > 0 && (
          <div className="p-5 bg-amber-50/50 border-t border-amber-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-amber-600" />
                <span>Factory Purchase Cart ({factoryCart.length} items • {factoryCart.reduce((s, r) => s + r.lots, 0)} lots)</span>
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => persistCart([])}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 hover:bg-slate-50 text-xs font-bold"
                >
                  Clear Cart
                </button>
                <button
                  type="button"
                  onClick={() => handleBuyNow('cart')}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    Buy Now (₹
                    {factoryCart
                      .reduce((s, r) => s + r.ratePerLot * r.lots, 0)
                      .toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    )
                  </span>
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {factoryCart.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center gap-2 px-3 py-1.5 bg-white border border-amber-200 rounded-lg text-xs"
                >
                  <span className="font-bold text-slate-900">{c.material}</span>
                  <span className="text-blue-700 font-semibold">{formatTotalLotQty(c.lotSize, c.unit, c.lots)}</span>
                  <span className="text-emerald-700 font-bold">
                    ₹{(c.ratePerLot * c.lots).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  </span>
                  <button
                    type="button"
                    onClick={() => persistCart(factoryCart.filter((x) => x.id !== c.id))}
                    className="text-slate-400 hover:text-red-600"
                    title="Remove from Cart"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Placed Orders History */}
        {placedOrders.length > 0 && (
          <div className="p-5 bg-emerald-50/40 border-t border-emerald-200 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-emerald-800">
                Confirmed Factory Orders ({placedOrders.length})
              </h3>
              <button
                type="button"
                onClick={() => {
                  setPlacedOrders([]);
                  try {
                    localStorage.setItem('sppro_placed_factory_orders_v1', '[]');
                  } catch {
                    // ignore
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 text-[11px] font-bold"
              >
                Clear All Orders
              </button>
            </div>
            <div className="space-y-2">
              {placedOrders.slice(0, 10).map((ord) => (
                <div
                  key={ord.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-white border border-emerald-200 rounded-xl text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-extrabold">{ord.id}</span>
                    <span className="font-bold text-blue-700">{ord.franchise}</span>
                    <span className="text-slate-400">• {ord.date}</span>
                    <span className="text-slate-600">
                      ({ord.items.length} items, {ord.totalLots} lots)
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-extrabold text-emerald-700 text-sm">
                      ₹{ord.totalAmt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = placedOrders.filter((x) => x.id !== ord.id);
                        setPlacedOrders(next);
                        try {
                          localStorage.setItem('sppro_placed_factory_orders_v1', JSON.stringify(next));
                        } catch {
                          // ignore
                        }
                      }}
                      className="p-1.5 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-600 transition-colors"
                      title="Delete Order"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Buy Now Checkout Modal */}
      {checkoutItems && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setCheckoutItems(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 px-6 py-4 text-white flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                  <span>Confirm Factory Raw Material Order</span>
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  Franchise: <strong className="text-white">{checkoutItems[0]?.franchise || 'All Franchises'}</strong>
                </p>
              </div>
              <button type="button" onClick={() => setCheckoutItems(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 max-h-[60vh] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[11px] border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Raw Material</th>
                    <th className="py-2 px-3 text-center">Lots</th>
                    <th className="py-2 px-3 text-right">Total Qty</th>
                    <th className="py-2 px-3 text-right">Amount (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {checkoutItems.map((it) => (
                    <tr key={it.id}>
                      <td className="py-2 px-3 font-bold text-slate-900">{it.material}</td>
                      <td className="py-2 px-3 text-center font-semibold text-amber-700">{it.lots}</td>
                      <td className="py-2 px-3 text-right font-bold text-blue-700">
                        {formatTotalLotQty(it.lotSize, it.unit, it.lots)}
                      </td>
                      <td className="py-2 px-3 text-right font-bold text-emerald-700">
                        ₹{(it.ratePerLot * it.lots).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm font-bold text-slate-800">
                Grand Total:{' '}
                <span className="text-emerald-700 font-extrabold text-lg">
                  ₹{checkoutItems
                    .reduce((s, r) => s + r.ratePerLot * r.lots, 0)
                    .toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCheckoutItems(null)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmPlaceOrder}
                  className="px-5 py-2 text-xs font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-sm"
                >
                  Confirm &amp; Place Order
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {modalRecipe && (() => {
        const m = modalRecipe.recipe ? outletMetricsMap.get(modalRecipe.recipe.name) : undefined;
        return (
          <RecipeModal
            recipe={modalRecipe.recipe}
            clickedItemName={modalRecipe.clickedItemName}
            outlets={recipeOutlet ? [recipeOutlet] : allOutlets}
            qtySold={m?.hasSales ? m.qtySold : 1}
            totalMaking={m?.making}
            totalSale={m?.sale}
            totalProfit={m?.profit}
            marginPct={m?.marginPct}
            onClose={() => setModalRecipe(null)}
          />
        );
      })()}
    </div>
  );
};
