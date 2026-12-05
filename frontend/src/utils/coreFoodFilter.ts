/**
 * Core 7 Food Item Filter & Category Classifier:
 * 1. Cold Coffee (Small, Big, Bigger) + Combos + Coffee raw material/pouches
 * 2. Cold Chocolate + Combos + Chocolate raw material/pouches
 * 3. Burger (+ Burger Bun / Aloo Tikki / Veg Tikki / Patty) + Combos
 * 4. Sandwich (+ Sandwich Bread) + Combos
 * 5. Pizza (+ Pizza Base) + Combos
 * 6. French Fries + Combos
 * 7. Garlic Bread
 */
export type FoodCategory =
  | 'Burger'
  | 'Pizza'
  | 'Sandwich'
  | 'French Fries'
  | 'Garlic Bread'
  | 'Cold Coffee'
  | 'Cold Chocolate';

export const CORE_FOOD_CATEGORIES: FoodCategory[] = [
  'Burger',
  'Pizza',
  'Sandwich',
  'French Fries',
  'Garlic Bread',
  'Cold Coffee',
  'Cold Chocolate',
];

export function getFoodCategory(rawName: string): FoodCategory | 'Other' {
  const low = String(rawName || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\n/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  if (!low) return 'Other';

  // Exclude packaging / non-food / hot beverages / snacks outside core 7
  const excluded = [
    'hot coffee',
    'hot chocolate',
    'black coffee cup',
    'paper glass',
    'pizza box',
    'pizza dish',
    'burger box',
    'burger dish',
    'fries bag',
    'carry bag',
    'bottle',
    'water',
    'parcel charger',
    'frappe',
  ];
  if (excluded.some((ex) => low.includes(ex))) return 'Other';

  // 7. Garlic Bread (check before Sandwich Bread so "garlic bread" isn't caught by "bread")
  if (low.includes('garlic bread') || low.includes('garlic brad') || low.includes('garlic loaf')) {
    return 'Garlic Bread';
  }

  // 1. Cold Coffee (Small 22/25, Big 30, Bigger 35) + Combos + Coffee Purchase Packs/Powder
  if (
    low.includes('cold coffee') ||
    low.includes('coffee 22') ||
    low.includes('coffee 25') ||
    low.includes('coffee 30') ||
    low.includes('coffee 35') ||
    low.includes('coffee pouch') ||
    low.includes('coffee powder') ||
    low.includes('coffee premix') ||
    low.includes('coffee')
  ) {
    return 'Cold Coffee';
  }

  // 2. Cold Chocolate + Combos + Chocolate Purchase Packs/Powder
  if (
    low.includes('cold chocolate') ||
    low.includes('cold choclet') ||
    low.includes('chocolate 29') ||
    low.includes('chocolate 45') ||
    low.includes('chocolate') ||
    low.includes('choclate') ||
    low.includes('choclet') ||
    low.includes('cocoa')
  ) {
    return 'Cold Chocolate';
  }

  // 3. Burger (+ Bun / Tikki / Patty) + Combos
  if (
    low.includes('burger') ||
    low.includes('bun') ||
    low.includes('aloo tikki') ||
    low.includes('veg tikki') ||
    low.includes('jain tikki') ||
    low.includes('tikki') ||
    low.includes('patty')
  ) {
    return 'Burger';
  }

  // 4. Sandwich (+ Sandwich Bread) + Combos
  if (low.includes('sandwich') || low.includes('bread')) {
    return 'Sandwich';
  }

  // 5. Pizza (+ Pizza Base) + Combos
  if (low.includes('pizza') || low.includes('pizz') || low.includes('margherita')) {
    return 'Pizza';
  }

  // 6. French Fries + Combos
  if (low.includes('fries') || low.includes('frise')) {
    return 'French Fries';
  }

  return 'Other';
}

export function isCoreFoodItem(rawName: string): boolean {
  return getFoodCategory(rawName) !== 'Other';
}
