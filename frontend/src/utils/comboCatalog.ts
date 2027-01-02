import type { UploadResult } from '../context/UploadedDataContext';

export interface CatalogFoodItem {
  id?: number;
  name: string;
  category: 'Burgers' | 'Pizza' | 'Sandwiches' | 'French Fries' | 'Beverages';
  selling_price: number;
  description: string;
  flavours: string[];
}

export interface ComboComponentDef {
  id?: number;
  food_item_name: string;
  quantity: number;
  unit: string;
  variant_choice?: string | null;
}

export interface ComboOfferDef {
  id: number;
  combo_number: number;
  name: string;
  selling_price: number;
  description: string;
  choice_config: {
    burger_flavours?: string[];
    beverages?: string[];
    price_by_flavour?: Record<string, number>;
  };
  components: ComboComponentDef[];
}

export interface ComboSaleRecord {
  id: number;
  outlet_name: string;
  sale_date: string;
  combo_id: number;
  combo_name: string;
  quantity: number;
  unit_price: number;
  total_amount: number;
  selected_variants?: { flavour?: string; beverage?: string };
}

export const BURGER_FLAVOURS = ['Peri Peri', 'Tandoori', 'Schezwan', 'Green Twister'] as const;

export const DEFAULT_FOOD_ITEMS_CATALOG: CatalogFoodItem[] = [
  { name: 'Cheezy Burger', category: 'Burgers', selling_price: 45, description: 'Classic Cheezy Burger', flavours: [...BURGER_FLAVOURS] },
  { name: 'Tangy Burger', category: 'Burgers', selling_price: 30, description: 'Tangy Veg Burger', flavours: [] },
  { name: 'Flavoured Cheezy Burger', category: 'Burgers', selling_price: 50, description: 'Cheezy Burger with flavour', flavours: [...BURGER_FLAVOURS] },
  { name: 'Cheese Patty Burger', category: 'Burgers', selling_price: 60, description: 'Any Cheezy Burger with Cheese Patty', flavours: [...BURGER_FLAVOURS] },
  { name: 'Flavoured Burger', category: 'Burgers', selling_price: 40, description: 'Flavoured Burger (Peri Peri / Tandoori / Schezwan / Green Twister)', flavours: [...BURGER_FLAVOURS] },
  { name: 'Margherita Pizza', category: 'Pizza', selling_price: 50, description: 'Classic Margherita Pizza', flavours: [] },
  { name: 'Schezwan Pizza', category: 'Pizza', selling_price: 80, description: 'Spicy Schezwan Pizza', flavours: [] },
  { name: 'Mayo Sandwich', category: 'Sandwiches', selling_price: 45, description: 'Creamy Mayo Sandwich', flavours: [] },
  { name: 'Cheese Mayo Sandwich', category: 'Sandwiches', selling_price: 65, description: 'Cheese Mayo Sandwich', flavours: [] },
  { name: 'Salted French Fries', category: 'French Fries', selling_price: 45, description: 'Classic Salted French Fries', flavours: [] },
  { name: 'French Fries (120g)', category: 'French Fries', selling_price: 55, description: '120g French Fries serving', flavours: [] },
  { name: 'Loaded Fries', category: 'French Fries', selling_price: 70, description: 'French Fries + Any 2 Dips of Your Choice (Individual Item)', flavours: [] },
  { name: 'Big Cold Coffee', category: 'Beverages', selling_price: 30, description: 'Big Cold Coffee (300ml)', flavours: [] },
  { name: 'Bigger Cold Coffee', category: 'Beverages', selling_price: 35, description: 'Bigger Cold Coffee (350ml)', flavours: [] },
  { name: 'Big Cold Chocolate', category: 'Beverages', selling_price: 35, description: 'Big Cold Chocolate (300ml)', flavours: [] },
  { name: 'Bigger Cold Chocolate', category: 'Beverages', selling_price: 45, description: 'Bigger Cold Chocolate (350ml)', flavours: [] },
];

export const DEFAULT_COMBO_OFFERS: ComboOfferDef[] = [
  {
    id: 1,
    combo_number: 1,
    name: 'Combo 1: Flavoured Burger + Margherita Pizza + Mayo Sandwich + Salted French Fries + Big Cold Coffee',
    selling_price: 199,
    description: 'Flavoured Burger (Peri Peri / Tandoori) + Margherita Pizza + Mayo Sandwich + Salted French Fries + Big Cold Coffee',
    choice_config: { burger_flavours: ['Peri Peri', 'Tandoori'], price_by_flavour: { 'Peri Peri': 199, Tandoori: 199 } },
    components: [
      { food_item_name: 'Flavoured Burger', quantity: 1, unit: 'pcs', variant_choice: 'Peri Peri / Tandoori' },
      { food_item_name: 'Margherita Pizza', quantity: 1, unit: 'pcs' },
      { food_item_name: 'Mayo Sandwich', quantity: 1, unit: 'pcs' },
      { food_item_name: 'Salted French Fries', quantity: 1, unit: 'serving' },
      { food_item_name: 'Big Cold Coffee', quantity: 1, unit: 'pcs' },
    ],
  },
  {
    id: 2,
    combo_number: 2,
    name: 'Combo 2: Cheese Patty Burger + Cheese Mayo Sandwich + Bigger Cold Coffee / Cold Chocolate',
    selling_price: 159,
    description: 'Any Cheezy Burger with Cheese Patty + Cheese Mayo Sandwich + Bigger Cold Coffee / Cold Chocolate',
    choice_config: { burger_flavours: [...BURGER_FLAVOURS], beverages: ['Bigger Cold Coffee', 'Bigger Cold Chocolate'] },
    components: [
      { food_item_name: 'Cheese Patty Burger', quantity: 1, unit: 'pcs', variant_choice: 'Any Flavour' },
      { food_item_name: 'Cheese Mayo Sandwich', quantity: 1, unit: 'pcs' },
      { food_item_name: 'Bigger Cold Coffee', quantity: 1, unit: 'pcs', variant_choice: 'Bigger Cold Coffee / Bigger Cold Chocolate' },
    ],
  },
  {
    id: 3,
    combo_number: 3,
    name: 'Combo 3: Margherita Pizza + French Fries + Bigger Cold Chocolate',
    selling_price: 125,
    description: 'Margherita Pizza + French Fries + Bigger Cold Chocolate',
    choice_config: {},
    components: [
      { food_item_name: 'Margherita Pizza', quantity: 1, unit: 'pcs' },
      { food_item_name: 'Salted French Fries', quantity: 1, unit: 'serving' },
      { food_item_name: 'Bigger Cold Chocolate', quantity: 1, unit: 'pcs' },
    ],
  },
  {
    id: 4,
    combo_number: 4,
    name: 'Combo 4: Any 2 Cheezy Burgers + French Fries (120g) + Bigger Cold Coffee',
    selling_price: 169,
    description: 'Any 2 Cheezy Burgers + French Fries (120g) + Bigger Cold Coffee',
    choice_config: { burger_flavours: [...BURGER_FLAVOURS] },
    components: [
      { food_item_name: 'Cheezy Burger', quantity: 2, unit: 'pcs', variant_choice: 'Any Flavour' },
      { food_item_name: 'French Fries (120g)', quantity: 120, unit: 'g' },
      { food_item_name: 'Bigger Cold Coffee', quantity: 1, unit: 'pcs' },
    ],
  },
  {
    id: 5,
    combo_number: 5,
    name: 'Combo 5: Tangy Burger + French Fries (120g) + Big Cold Coffee',
    selling_price: 99,
    description: 'Tangy Burger + French Fries (120g) + Big Cold Coffee',
    choice_config: {},
    components: [
      { food_item_name: 'Tangy Burger', quantity: 1, unit: 'pcs' },
      { food_item_name: 'French Fries (120g)', quantity: 120, unit: 'g' },
      { food_item_name: 'Big Cold Coffee', quantity: 1, unit: 'pcs' },
    ],
  },
  {
    id: 6,
    combo_number: 6,
    name: 'Combo 6: Cheezy Burger + Mayo Sandwich + Big Cold Coffee',
    selling_price: 109,
    description: 'Cheezy Burger + Mayo Sandwich + Big Cold Coffee',
    choice_config: {},
    components: [
      { food_item_name: 'Cheezy Burger', quantity: 1, unit: 'pcs' },
      { food_item_name: 'Mayo Sandwich', quantity: 1, unit: 'pcs' },
      { food_item_name: 'Big Cold Coffee', quantity: 1, unit: 'pcs' },
    ],
  },
  {
    id: 7,
    combo_number: 7,
    name: 'Combo 7: Schezwan Pizza + Mayo Sandwich + 2 Big Cold Coffees',
    selling_price: 169,
    description: 'Schezwan Pizza + Mayo Sandwich + 2 Big Cold Coffees',
    choice_config: {},
    components: [
      { food_item_name: 'Schezwan Pizza', quantity: 1, unit: 'pcs' },
      { food_item_name: 'Mayo Sandwich', quantity: 1, unit: 'pcs' },
      { food_item_name: 'Big Cold Coffee', quantity: 2, unit: 'pcs' },
    ],
  },
  {
    id: 8,
    combo_number: 8,
    name: 'Combo 8: Flavoured Cheezy Burger + Mayo Sandwich + Big Cold Coffee',
    selling_price: 119,
    description: 'Flavoured Cheezy Burger + Mayo Sandwich + Big Cold Coffee',
    choice_config: { burger_flavours: [...BURGER_FLAVOURS] },
    components: [
      { food_item_name: 'Flavoured Cheezy Burger', quantity: 1, unit: 'pcs', variant_choice: 'Any Flavour' },
      { food_item_name: 'Mayo Sandwich', quantity: 1, unit: 'pcs' },
      { food_item_name: 'Big Cold Coffee', quantity: 1, unit: 'pcs' },
    ],
  },
  {
    id: 9,
    combo_number: 9,
    name: 'Combo 9: 1 + 1 Cheezy Burgers',
    selling_price: 90,
    description: 'Tandoori / Peri Peri — ₹90 | Schezwan / Green Twister — ₹99',
    choice_config: { burger_flavours: ['Tandoori', 'Peri Peri', 'Schezwan', 'Green Twister'], price_by_flavour: { Tandoori: 90, 'Peri Peri': 90, Schezwan: 99, 'Green Twister': 99 } },
    components: [{ food_item_name: 'Cheezy Burger', quantity: 2, unit: 'pcs', variant_choice: 'Tandoori/Peri Peri ₹90 or Schezwan/Green Twister ₹99' }],
  },
  {
    id: 10,
    combo_number: 10,
    name: 'Combo 10: Cheezy Burger + Big Cold Coffee',
    selling_price: 75,
    description: 'Tandoori / Peri Peri — ₹75 | Schezwan / Green Twister — ₹85',
    choice_config: { burger_flavours: ['Tandoori', 'Peri Peri', 'Schezwan', 'Green Twister'], price_by_flavour: { Tandoori: 75, 'Peri Peri': 75, Schezwan: 85, 'Green Twister': 85 } },
    components: [
      { food_item_name: 'Cheezy Burger', quantity: 1, unit: 'pcs', variant_choice: 'Tandoori/Peri Peri ₹75 or Schezwan/Green Twister ₹85' },
      { food_item_name: 'Big Cold Coffee', quantity: 1, unit: 'pcs' },
    ],
  },
  {
    id: 11,
    combo_number: 11,
    name: 'Combo 11: Cheezy Burger + French Fries',
    selling_price: 80,
    description: 'Tandoori / Peri Peri — ₹80 | Schezwan / Green Twister — ₹90',
    choice_config: { burger_flavours: ['Tandoori', 'Peri Peri', 'Schezwan', 'Green Twister'], price_by_flavour: { Tandoori: 80, 'Peri Peri': 80, Schezwan: 90, 'Green Twister': 90 } },
    components: [
      { food_item_name: 'Cheezy Burger', quantity: 1, unit: 'pcs', variant_choice: 'Tandoori/Peri Peri ₹80 or Schezwan/Green Twister ₹90' },
      { food_item_name: 'Salted French Fries', quantity: 1, unit: 'serving' },
    ],
  },
  {
    id: 12,
    combo_number: 12,
    name: 'Combo 12: Cheezy Burger + Mayo Sandwich + Big Cold Coffee (Flavoured)',
    selling_price: 120,
    description: 'Tandoori / Peri Peri — ₹120 | Schezwan / Green Twister — ₹130',
    choice_config: { burger_flavours: ['Tandoori', 'Peri Peri', 'Schezwan', 'Green Twister'], price_by_flavour: { Tandoori: 120, 'Peri Peri': 120, Schezwan: 130, 'Green Twister': 130 } },
    components: [
      { food_item_name: 'Cheezy Burger', quantity: 1, unit: 'pcs', variant_choice: 'Tandoori/Peri Peri ₹120 or Schezwan/Green Twister ₹130' },
      { food_item_name: 'Mayo Sandwich', quantity: 1, unit: 'pcs' },
      { food_item_name: 'Big Cold Coffee', quantity: 1, unit: 'pcs' },
    ],
  },
];

export function isLoadedFriesName(rawName: string): boolean {
  const low = rawName.replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').toLowerCase().trim();
  return (
    low.includes('loaded fries') ||
    low.includes('loded fries') ||
    (low.includes('french fries') && low.includes('2 dip'))
  );
}

export function matchPosItemToComboNumber(rawName: string): number | null {
  if (!rawName || isLoadedFriesName(rawName)) return null;
  const low = rawName
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\n/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();

  if (!low.startsWith('(co)') && !low.includes('combo') && !low.includes('+')) return null;

  if (low.includes('flavoured') && low.includes('margherita') && low.includes('sandwich')) return 1;
  if (low.includes('double cheesy') || (low.includes('cheese patty') && low.includes('cheese mayo'))) return 2;
  if (low.includes('margherita') && low.includes('fries') && low.includes('chocolate')) return 3;
  if ((low.includes('2cheesy') || low.includes('2 cheesy')) && low.includes('fries')) return 4;
  if (low.includes('tangy burger') && low.includes('fries')) return 5;
  if (low.includes('flavoured cheesy') && low.includes('mayo sandwich')) return 8;
  if (low.includes('schezwan pizza') && low.includes('2 big cold')) return 7;
  if (low.includes('1+1') || low.includes('1 + 1')) return 9;
  if (low.includes('cheesy burger') && low.includes('mayo') && (low.includes('120') || low.includes('130'))) return 12;
  if (low.includes('cheesy burger') && low.includes('mayo')) return 6;
  if (low.includes('cheesy burger') && (low.includes('big cold coffee 75') || low.includes('big cold coffee 85') || (!low.includes('fries') && !low.includes('sandwich') && low.includes('coffee')))) return 10;
  if (low.includes('cheesy burger') && low.includes('fries')) return 11;
  return null;
}

export function doesItemMatchFoodTarget(rawItemName: string, targetFoodName: string): boolean {
  const raw = rawItemName.replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').toLowerCase().trim();
  const target = targetFoodName.toLowerCase().trim();
  if (!raw || !target) return false;
  if (raw === target) return true;
  if (target === 'loaded fries') return isLoadedFriesName(raw);
  if (isLoadedFriesName(raw)) return false;

  if (target === 'cheezy burger') {
    return (raw.includes('cheesy') || raw.includes('cheezy')) && raw.includes('burger');
  }
  if (target === 'tangy burger') return raw.includes('tangy') && raw.includes('burger');
  if (target === 'flavoured cheesy burger') return (raw.includes('flavoured') || raw.includes('peri') || raw.includes('tandoori') || raw.includes('schezwan') || raw.includes('green')) && (raw.includes('cheesy') || raw.includes('cheezy'));
  if (target === 'cheese patty burger') return raw.includes('cheese patty') || raw.includes('double cheesy');
  if (target === 'flavoured burger') return (raw.includes('tandoori') || raw.includes('tandori') || raw.includes('peri peri') || raw.includes('schezwan') || raw.includes('green twister')) && raw.includes('burger');
  if (target === 'margherita pizza') return raw.includes('margherita') || raw.includes('marghrita');
  if (target === 'schezwan pizza') return raw.includes('schezwan') && raw.includes('pizza');
  if (target === 'mayo sandwich') return raw.includes('mayo') && raw.includes('sandwich') && !raw.includes('cheese mayo');
  if (target === 'cheese mayo sandwich') return raw.includes('cheese mayo') && raw.includes('sandwich');
  if (target === 'salted french fries' || target === 'french fries (120g)') return raw.includes('fries') && !isLoadedFriesName(raw);
  if (target === 'big cold coffee') return raw.includes('cold coffee 30') || raw.includes('big cold coffee');
  if (target === 'bigger cold coffee') return raw.includes('cold coffee 35') || raw.includes('bigger cold coffee');
  if (target === 'big cold chocolate') return raw.includes('chocolate 29') || raw.includes('big cold chocolate');
  if (target === 'bigger cold chocolate') return raw.includes('chocolate 45') || raw.includes('bigger cold chocolate');
  return raw.includes(target);
}

export interface BreakdownSourceRow {
  source: string;
  comboNumber: number | null;
  comboCount: number;
  componentQty: number;
  unit: string;
}

export interface IndividualFoodReport {
  foodItemName: string;
  category: string;
  individualQty: number;
  individualAmount: number;
  comboQty: number;
  totalConsumptionQty: number;
  unit: string;
  breakdown: BreakdownSourceRow[];
  matchingCombos: ComboOfferDef[];
  purchasedQty: number;
}

export function computeIndividualFoodReport(args: {
  foodItemName: string;
  category: string;
  datasets: UploadResult[];
  combos: ComboOfferDef[];
  comboSales: ComboSaleRecord[];
  outletFilter: string;
  startDate?: string;
  endDate?: string;
}): IndividualFoodReport {
  const { foodItemName, category, datasets, combos, comboSales, outletFilter, startDate, endDate } = args;
  let individualQty = 0;
  let individualAmount = 0;
  let purchasedQty = 0;

  const comboMap = new Map<number, { name: string; comboCount: number; componentQty: number; unit: string }>();
  const targetLower = foodItemName.toLowerCase();

  const matchingCombos = combos.filter((c) =>
    c.components.some((cp) => {
      const n = cp.food_item_name.toLowerCase();
      if (targetLower === 'salted french fries' || targetLower === 'french fries (120g)') {
        return n.includes('french fries');
      }
      if (targetLower === 'cheezy burger') return n === 'cheezy burger';
      return n === targetLower;
    })
  );

  // 1. Scan uploaded Sales & Purchase Excel datasets
  for (const ds of datasets) {
    if (startDate && ds.start_date && ds.start_date < startDate) continue;
    if (endDate && ds.end_date && ds.end_date > endDate) continue;
    for (const o of ds.outlets) {
      if (outletFilter !== '__ALL__' && o.outlet !== outletFilter) continue;
      for (const it of o.items) {
        if (it.purchase_units > 0 || it.purchase_packs > 0) {
          if (doesItemMatchFoodTarget(it.name, foodItemName)) {
            purchasedQty += it.purchase_units > 0 ? it.purchase_units : it.purchase_packs;
          }
        }
        const sQty = Number(it.sales_qty || 0);
        if (sQty <= 0) continue;

        const comboNum = matchPosItemToComboNumber(it.name);
        if (comboNum !== null) {
          const cDef = combos.find((c) => c.combo_number === comboNum);
          if (!cDef) continue;
          for (const cp of cDef.components) {
            const cpLow = cp.food_item_name.toLowerCase();
            const hits =
              cpLow === targetLower ||
              ((targetLower === 'salted french fries' || targetLower === 'french fries (120g)') &&
                cpLow.includes('french fries'));
            if (hits) {
              const prev = comboMap.get(cDef.combo_number) || {
                name: `Combo ${cDef.combo_number}`,
                comboCount: 0,
                componentQty: 0,
                unit: cp.unit,
              };
              prev.comboCount += sQty;
              prev.componentQty += sQty * cp.quantity;
              comboMap.set(cDef.combo_number, prev);
            }
          }
        } else if (doesItemMatchFoodTarget(it.name, foodItemName)) {
          individualQty += sQty;
          individualAmount += Number(it.sales_amount || 0);
        }
      }
    }
  }

  // 2. Scan recorded Combo Sales entries (never add combo revenue to individualAmount!)
  for (const entry of comboSales) {
    if (outletFilter !== '__ALL__' && entry.outlet_name !== outletFilter) continue;
    if (startDate && entry.sale_date < startDate) continue;
    if (endDate && entry.sale_date > endDate) continue;

    const cDef = combos.find((c) => c.id === entry.combo_id || c.name === entry.combo_name);
    if (!cDef) continue;

    for (const cp of cDef.components) {
      let compName = cp.food_item_name;
      if (cDef.combo_number === 2 && cp.food_item_name.toLowerCase().includes('bigger cold') && entry.selected_variants?.beverage) {
        compName = entry.selected_variants.beverage;
      }
      const cpLow = compName.toLowerCase();
      const hits =
        cpLow === targetLower ||
        ((targetLower === 'salted french fries' || targetLower === 'french fries (120g)') &&
          cpLow.includes('french fries'));
      if (hits) {
        const prev = comboMap.get(cDef.combo_number) || {
          name: `Combo ${cDef.combo_number}`,
          comboCount: 0,
          componentQty: 0,
          unit: cp.unit,
        };
        prev.comboCount += entry.quantity;
        prev.componentQty += entry.quantity * cp.quantity;
        comboMap.set(cDef.combo_number, prev);
      }
    }
  }

  const defaultUnit =
    targetLower === 'french fries (120g)'
      ? 'g'
      : targetLower === 'salted french fries'
      ? 'servings'
      : 'pcs';

  const breakdown: BreakdownSourceRow[] = [
    {
      source: `Individual ${foodItemName} Sales`,
      comboNumber: null,
      comboCount: individualQty,
      componentQty: individualQty,
      unit: defaultUnit,
    },
    ...Array.from(comboMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([num, info]) => ({
        source: info.name,
        comboNumber: num,
        comboCount: info.comboCount,
        componentQty: info.componentQty,
        unit: info.unit,
      })),
  ];

  const comboQty = Array.from(comboMap.values()).reduce((s, r) => s + r.componentQty, 0);

  return {
    foodItemName,
    category,
    individualQty,
    individualAmount,
    comboQty,
    totalConsumptionQty: individualQty + comboQty,
    unit: defaultUnit,
    breakdown,
    matchingCombos,
    purchasedQty,
  };
}
