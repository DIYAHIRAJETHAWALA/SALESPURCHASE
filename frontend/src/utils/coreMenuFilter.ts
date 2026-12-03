export type CoreMenuCategory =
  | 'Cold Coffee'
  | 'Cold Chocolate'
  | 'Burger'
  | 'Sandwich'
  | 'Pizza'
  | 'French Fries'
  | 'Garlic Bread';

export const CORE_MENU_CATEGORIES: CoreMenuCategory[] = [
  'Cold Coffee',
  'Cold Chocolate',
  'Burger',
  'Sandwich',
  'Pizza',
  'French Fries',
  'Garlic Bread',
];

/**
 * Classify an item name into one of the 7 Core Menu Categories (including their combos
 * and direct purchase raw materials), or return null if it is outside the core menu
 * (e.g. Carry Bag, Water, Momos, Corn Balls, Hot Coffee, Mango Shake, etc.).
 */
export function getCoreMenuCategories(itemName: string): CoreMenuCategory[] {
  const low = String(itemName || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!low) return [];

  // Exclude packaging / non-food / hot beverages / shakes
  if (
    low.includes('carry bag') ||
    low.includes('fries bag') ||
    low.includes('paper glass') ||
    low.includes('pizza box') ||
    low.includes('burger box') ||
    low.includes('burger dish') ||
    low.includes('pizza dish') ||
    low.includes('black coffee cup') ||
    low === 'water' ||
    low === 'bottle' ||
    low.includes('hot coffee') ||
    low.includes('hot chocolate')
  ) {
    return [];
  }

  const cats = new Set<CoreMenuCategory>();

  // 1. Cold Coffee (Small 22/25, Big 30, Bigger 35 + combos + coffee pouch)
  if (
    low.includes('cold coffee') ||
    low.includes('coffee 22') ||
    low.includes('coffee 25') ||
    low.includes('coffee 30') ||
    low.includes('coffee 35') ||
    low.includes('coffee pouch') ||
    ((low.startsWith('(co)') || low.includes('combo')) && low.includes('coffee'))
  ) {
    cats.add('Cold Coffee');
  }

  // 2. Cold Chocolate (+ combos + chocolate 29/45/parcel/pouch)
  if (
    low.includes('cold chocolate') ||
    low.includes('cold choclet') ||
    low.includes('chocolate 29') ||
    low.includes('chocolate 45') ||
    low.includes('chocolate parcel') ||
    low.includes('chocolate pouch') ||
    ((low.startsWith('(co)') || low.includes('combo')) && low.includes('chocolate'))
  ) {
    cats.add('Cold Chocolate');
  }

  // 3. Burger (+ combos + burger bun / aloo tikki / veg tikki / jain tikki / schezwan/green chutney burger)
  if (
    low.includes('burger') ||
    low.includes('burger bun') ||
    low.includes('aloo tikki') ||
    low.includes('veg tikki') ||
    low.includes('jain tikki') ||
    low.includes('tikki') ||
    low === 'tikky' ||
    low.includes('cheezy schezwan chutney') ||
    low.includes('double cheesy schezwan chutney') ||
    low.includes('green infreno') ||
    low.includes('green twister')
  ) {
    // Exclude sabudana tikki
    if (!low.includes('sabudana') && !low.includes('sabhudana')) {
      cats.add('Burger');
    }
  }

  // 4. Sandwich (+ combos + sandwich bread)
  if (low.includes('sandwich')) {
    cats.add('Sandwich');
  }

  // 5. Pizza (+ combos + margherita + pizza base)
  if (low.includes('pizza') || low.includes('pizz') || low.includes('margherita')) {
    cats.add('Pizza');
  }

  // 6. French Fries (+ combos)
  if (low.includes('fries') || low.includes('frise')) {
    cats.add('French Fries');
  }

  // 7. Garlic Bread (+ combos)
  if (low.includes('garlic bread') || low.includes('garlic brad')) {
    cats.add('Garlic Bread');
  }

  return Array.from(cats);
}

export function isCoreMenuItem(itemName: string): boolean {
  return getCoreMenuCategories(itemName).length > 0;
}
