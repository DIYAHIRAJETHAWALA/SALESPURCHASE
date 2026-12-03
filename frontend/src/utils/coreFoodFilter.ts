/**
 * Core 7 Food Item Filter:
 * 1. Cold Coffee (Small, Big, Bigger) + Combos
 * 2. Cold Chocolate + Combos
 * 3. Burger (+ Burger Bun / Aloo Tikki / Veg Tikki) + Combos
 * 4. Sandwich (+ Sandwich Bread) + Combos
 * 5. Pizza (+ Pizza Base) + Combos
 * 6. French Fries + Combos
 * 7. Garlic Bread
 */
export function isCoreFoodItem(rawName: string): boolean {
  const low = String(rawName || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\n/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  if (!low) return false;

  // Exclude packaging / non-food / hot beverages / shakes / snacks outside core 7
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
  if (excluded.some((ex) => low.includes(ex))) return false;

  // 1. Cold Coffee (Small 22/25, Big 30, Bigger 35) + Combos
  if (
    low.includes('cold coffee') ||
    low.includes('coffee 22') ||
    low.includes('coffee 25') ||
    low.includes('coffee 30') ||
    low.includes('coffee 35') ||
    low.includes('coffee pouch') ||
    ((low.startsWith('(co)') || low.includes('combo')) && low.includes('coffee'))
  ) {
    return true;
  }

  // 2. Cold Chocolate + Combos
  if (
    low.includes('cold chocolate') ||
    low.includes('cold choclet') ||
    low.includes('chocolate 29') ||
    low.includes('chocolate 45') ||
    ((low.startsWith('(co)') || low.includes('combo')) &&
      (low.includes('chocolate') || low.includes('choclet')))
  ) {
    return true;
  }

  // 3. Burger (+ Bun / Tikki) + Combos
  if (
    low.includes('burger') ||
    low.includes('aloo tikki') ||
    low.includes('veg tikki') ||
    low.includes('jain tikki')
  ) {
    return true;
  }

  // 4. Sandwich (+ Sandwich Bread) + Combos
  if (low.includes('sandwich')) {
    return true;
  }

  // 5. Pizza (+ Pizza Base) + Combos
  if (low.includes('pizza') || low.includes('pizz') || low.includes('margherita')) {
    return true;
  }

  // 6. French Fries + Combos
  if (low.includes('fries') || low.includes('frise')) {
    return true;
  }

  // 7. Garlic Bread
  if (low.includes('garlic bread') || low.includes('garlic brad')) {
    return true;
  }

  return false;
}
