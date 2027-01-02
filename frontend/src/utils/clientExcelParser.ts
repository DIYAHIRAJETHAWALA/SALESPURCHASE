import * as XLSX from 'xlsx';
import type { UploadResult, OutletData, ItemRow } from '../context/UploadedDataContext';

interface PackConversion {
  unit_multiplier: number;
  pack_desc: string;
}

const PACK_CONVERSIONS: Record<string, PackConversion> = {
  '2 KG BURGER PAPER': { unit_multiplier: 1, pack_desc: '1 = 2kg' },
  'CHEESE MAYO': { unit_multiplier: 1, pack_desc: '1 = 1kg' },
  'WHITE MAYO': { unit_multiplier: 1, pack_desc: '1 = 1kg' },
  'CHEESY PATTY': { unit_multiplier: 20, pack_desc: '1pkt = 20pcs' },
  'FRENCH FRIES': { unit_multiplier: 2.5, pack_desc: '1pkt = 2.5kg' },
  'FROZEN FRIES': { unit_multiplier: 2.5, pack_desc: '1pkt = 2.5kg' },
  'FROZEEN FRIES': { unit_multiplier: 2.5, pack_desc: '1pkt = 2.5kg' },
  'COFFEE POUCH': { unit_multiplier: 32, pack_desc: '1cr = 32pouch = 500ml' },
  'MOZZARELLA CHEESE': { unit_multiplier: 1, pack_desc: '1pkt = 2kg' },
  'GLASS': { unit_multiplier: 100, pack_desc: '1pkt = 100pcs' },
  'CORN BALL': { unit_multiplier: 24, pack_desc: '1pkt = 24pcs' },
  'VEG TIKKI': { unit_multiplier: 6, pack_desc: '1pkt = 6pcs' },
  'COLD CHOCOLATE': { unit_multiplier: 32, pack_desc: '1cr = 32pouch = 500ml' },
  'TOM MAYO': { unit_multiplier: 1, pack_desc: '1 = 1kg' },
  'PIZZA': { unit_multiplier: 4, pack_desc: '1pkt = 4pcs' },
  'PIZZA BASE': { unit_multiplier: 4, pack_desc: '1pkt = 4pcs' },
  'GARLIC BREAD': { unit_multiplier: 15, pack_desc: '1pkt = 15pcs' },
  'SANDWICH BREAD': { unit_multiplier: 4, pack_desc: '1pkt = 4pcs' },
  'BURGER BUN': { unit_multiplier: 6, pack_desc: '1pkt = 6pcs' },
  'BROWN BUN': { unit_multiplier: 6, pack_desc: '1pkt = 6pcs' },
  'CHATPATA MAYO': { unit_multiplier: 1, pack_desc: '1 = 1kg' },
  'REGULER COFFEE CUP': { unit_multiplier: 240, pack_desc: '1pkt = 240pcs' },
  'SCHEZWAN CHATNI': { unit_multiplier: 1, pack_desc: '1 = 1kg' },
  'SCHEZWAN CHUTNEY': { unit_multiplier: 1, pack_desc: '1 = 1kg' },
  'NEW BURGER DISH FOR 30 RS BURGER': { unit_multiplier: 500, pack_desc: '1pkt = 500pcs' },
  'PERI PERI MAYO': { unit_multiplier: 1, pack_desc: '1 = 1kg' },
  'TANDOORI MAYO': { unit_multiplier: 1, pack_desc: '1 = 1kg' },
  'DIP CONTAINER': { unit_multiplier: 50, pack_desc: '1 = 50pcs' },
  'NEW PIZZA DISH': { unit_multiplier: 500, pack_desc: '1pkt = 500pcs' },
  'JAIN TIKKI': { unit_multiplier: 6, pack_desc: '1pkt = 6pcs' },
  'NEW PIZZA BOX': { unit_multiplier: 300, pack_desc: '1pkt = 300pcs' },
};

const cleanStr = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\s+/g, ' ').trim();
};

const extractNum = (val: unknown): number => {
  if (val === null || val === undefined || typeof val === 'boolean') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const s = String(val).trim();
  if (!s || s.startsWith('=')) return 0;
  const cleaned = s.replace(/,/g, '').replace(/%/g, '').replace(/₹/g, '').trim();
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
};

const isTotalOrEmpty = (label: string): boolean => {
  const low = label.trim().toLowerCase();
  return !low || low.startsWith('total') || low.startsWith('grand total');
};

const isDirectOrExcluded = (label: string): boolean => {
  const norm = label.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  return (
    !norm ||
    norm === 'direct' ||
    norm === 'direct no mf' ||
    norm === 'no mf' ||
    (norm.startsWith('direct ') && norm.includes('no mf')) ||
    norm === 'warehouse' ||
    norm.startsWith('total') ||
    norm.startsWith('grand total') ||
    norm.startsWith('mf-') ||
    norm.startsWith('mf ')
  );
};

const detectReportType = (filename: string, override?: string): 'sales' | 'purchase' => {
  const ov = (override || '').trim().toLowerCase();
  if (ov === 'sales' || ov === 'purchase') return ov;
  const low = filename.toLowerCase();
  if (['order', 'purchase', 'indent', 'material', 'po_'].some((k) => low.includes(k))) {
    return 'purchase';
  }
  return 'sales';
};

const lookupPack = (itemName: string): PackConversion => {
  const up = itemName.trim().toUpperCase();
  if (PACK_CONVERSIONS[up]) return PACK_CONVERSIONS[up];
  for (const [k, v] of Object.entries(PACK_CONVERSIONS)) {
    if (up === k || up.includes(k)) return v;
  }
  return { unit_multiplier: 1, pack_desc: '' };
};

const makeEmptyItem = (name: string, size = '', menuRef = ''): ItemRow => ({
  name,
  size,
  menu_ref: menuRef,
  individual_sales: 0,
  combo_sales: 0,
  sales_qty: 0,
  purchase_packs: 0,
  purchase_units: 0,
  sales_amount: 0,
  purchase_amount: 0,
  rmd_pct: 0,
  size_breakdown: {},
});

const buildSummary = (items: ItemRow[]) => {
  const indiv = items.reduce((s, i) => s + i.individual_sales, 0);
  const combo = items.reduce((s, i) => s + i.combo_sales, 0);
  const totalSales = items.reduce((s, i) => s + i.sales_qty, 0);
  const packs = items.reduce((s, i) => s + i.purchase_packs, 0);
  const units = items.reduce((s, i) => s + i.purchase_units, 0);
  const salesAmt = items.reduce((s, i) => s + (i.sales_amount || 0), 0);
  const purchAmt = items.reduce((s, i) => s + (i.purchase_amount || 0), 0);
  return {
    individual_sales: indiv,
    combo_sales: combo,
    total_sales_qty: totalSales,
    purchase_packs: packs,
    purchase_units: units,
    sales_amount: salesAmt,
    purchase_amount: purchAmt,
    rmd_pct: units > 0 ? Math.round((totalSales / units) * 10000) / 100 : 0,
    size_breakdown: {},
  };
};

// 1. Recipe-column Category Excel (Col B = RECIPE)
function parseRecipeColumnWorkbook(
  grids: { name: string; rows: unknown[][] }[],
  filename: string,
  reportTypeOverride?: string
): { category: string; kind: 'sales' | 'purchase'; outlets: OutletData[] } | null {
  let matchedAny = false;
  let detectedCategory = '';
  let detectedKind: 'sales' | 'purchase' = 'sales';
  const outletsMap = new Map<string, OutletData>();

  const ensureOutlet = (name: string): OutletData => {
    if (!outletsMap.has(name)) {
      outletsMap.set(name, {
        outlet: name,
        summary: buildSummary([]),
        items: [],
      });
    }
    return outletsMap.get(name)!;
  };

  for (const sheet of grids) {
    const rows = sheet.rows;
    if (rows.length < 2) continue;

    let hdrRow = -1;
    for (let r = 0; r < Math.min(10, rows.length); r++) {
      if (cleanStr(rows[r]?.[1]).toUpperCase() === 'RECIPE') {
        hdrRow = r;
        break;
      }
    }
    if (hdrRow === -1) continue;
    matchedAny = true;

    if (!detectedCategory) {
      const r0 = cleanStr(rows[0]?.[0]);
      if (r0 && r0.toUpperCase() !== 'CATEGORY') detectedCategory = r0;
    }

    // Effective max column
    let effMaxC = 2;
    let emptyStreak = 0;
    const rawMaxC = Math.min(Math.max(...rows.slice(hdrRow, hdrRow + 4).map((r) => r.length), 2), 600);
    for (let c = 0; c < rawMaxC; c++) {
      const hasVal = rows.slice(hdrRow, hdrRow + 4).some((r) => cleanStr(r?.[c]) !== '');
      if (hasVal) {
        effMaxC = c + 1;
        emptyStreak = 0;
      } else {
        emptyStreak++;
        if (emptyStreak >= 25 && c > 10) break;
      }
    }

    // Find sub_row containing COUNT
    let subRow = -1;
    for (let r = hdrRow + 1; r < Math.min(hdrRow + 4, rows.length); r++) {
      const vals = (rows[r] || []).slice(0, effMaxC).map((v) => cleanStr(v).toUpperCase());
      if (vals.includes('COUNT')) {
        subRow = r;
        break;
      }
    }

    let hasSalesRow = false;
    if (subRow > hdrRow + 1) {
      for (let r = hdrRow + 1; r < subRow; r++) {
        if ((rows[r] || []).slice(0, effMaxC).some((v) => cleanStr(v).toUpperCase() === 'SALES')) {
          hasSalesRow = true;
          break;
        }
      }
    }

    let priceCol = -1;
    if (subRow !== -1) {
      for (let c = 0; c < effMaxC; c++) {
        const sv = cleanStr(rows[subRow]?.[c]).toUpperCase();
        if (sv === 'PRICE' || sv === 'RATE' || sv === 'UNIT PRICE') {
          priceCol = c;
          break;
        }
      }
    }

    const ov = (reportTypeOverride || '').trim().toLowerCase();
    const isPurchase =
      ov === 'purchase'
        ? true
        : ov === 'sales'
        ? false
        : hasSalesRow
        ? false
        : priceCol !== -1 || detectReportType(filename) === 'purchase';

    if (isPurchase) detectedKind = 'purchase';

    const outletCols: Array<{ name: string; countCol: number; amtCol: number | null }> = [];
    let firstOutletCol = effMaxC;
    if (subRow !== -1) {
      let c = 2;
      while (c < effMaxC) {
        const sv = cleanStr(rows[subRow]?.[c]).toUpperCase();
        if (sv === 'COUNT') {
          if (c < firstOutletCol) firstOutletCol = c;
          let oName = cleanStr(rows[hdrRow]?.[c]);
          if (!oName && c > 2) oName = cleanStr(rows[hdrRow]?.[c - 1]);
          let amtCol: number | null = null;
          if (c + 1 < effMaxC && cleanStr(rows[subRow]?.[c + 1]).toUpperCase().startsWith('AMOUNT')) {
            amtCol = c + 1;
          }
          if (oName && !isDirectOrExcluded(oName)) {
            outletCols.push({ name: oName, countCol: c, amtCol });
          }
          c += amtCol !== null ? 2 : 1;
        } else {
          c += 1;
        }
      }
    }

    const unitEnd = outletCols.length > 0 ? Math.min(firstOutletCol, effMaxC) : Math.min(effMaxC, 6);
    const dataStartRow = subRow !== -1 ? subRow + 1 : hdrRow + 1;

    const outletItems = new Map<string, Map<string, ItemRow>>();
    let currentParentVals: Map<string, [number, number]> | null = null;
    const seenPurchaseSigs = new Set<string>();

    for (let r = dataStartRow; r < rows.length; r++) {
      const row = rows[r] || [];
      const catCell = cleanStr(row[0]);
      const recipeCell = cleanStr(row[1]);
      const unitParts: string[] = [];
      for (let uc = 2; uc < unitEnd; uc++) {
        const u = cleanStr(row[uc]);
        if (u) unitParts.push(u);
      }
      const unitStr = unitParts.join(' · ');
      const rowPrice = priceCol !== -1 ? extractNum(row[priceCol]) : 0;

      const rowVals = new Map<string, [number, number]>();
      let rowHasNumbers = false;
      for (const oc of outletCols) {
        const cRaw = row[oc.countCol];
        const aRaw = oc.amtCol !== null ? row[oc.amtCol] : null;
        const cNum = extractNum(cRaw);
        const aNum = oc.amtCol !== null ? extractNum(aRaw) : rowPrice > 0 ? cNum * rowPrice : 0;
        if (cleanStr(cRaw) !== '' && !cleanStr(cRaw).startsWith('=')) rowHasNumbers = true;
        if (aRaw !== null && cleanStr(aRaw) !== '' && !cleanStr(aRaw).startsWith('=')) rowHasNumbers = true;
        rowVals.set(oc.name, [cNum, aNum]);
      }

      if (!catCell && !recipeCell && !rowHasNumbers) {
        currentParentVals = null;
        continue;
      }

      if (catCell) {
        currentParentVals = rowHasNumbers ? rowVals : null;
      }

      if (!recipeCell || isTotalOrEmpty(recipeCell)) {
        continue;
      }

      if (isPurchase && rowHasNumbers) {
        const sig = `${recipeCell.toUpperCase()}|${outletCols.map((oc) => rowVals.get(oc.name)?.[0] ?? 0).join(',')}`;
        if (seenPurchaseSigs.has(sig)) continue;
        seenPurchaseSigs.add(sig);
      }

      const isOilRow = recipeCell.toUpperCase() === 'OIL';
      const effectiveVals = rowHasNumbers
        ? rowVals
        : isOilRow
        ? new Map<string, [number, number]>()
        : currentParentVals || new Map<string, [number, number]>();
      const targetOutlets = outletCols.length > 0 ? outletCols.map((oc) => oc.name) : ['All Outlets'];
      const pack = isPurchase ? lookupPack(recipeCell) : { unit_multiplier: 1, pack_desc: '' };

      for (const oName of targetOutlets) {
        const [cnt, amt] = effectiveVals.get(oName) || [0, 0];
        if (!outletItems.has(oName)) outletItems.set(oName, new Map());
        const oMap = outletItems.get(oName)!;
        if (!oMap.has(recipeCell)) {
          oMap.set(
            recipeCell,
            makeEmptyItem(recipeCell, pack.pack_desc || unitStr, rowPrice > 0 ? `₹${rowPrice}` : '')
          );
        }
        const it = oMap.get(recipeCell)!;
        if ((pack.pack_desc || unitStr) && !it.size) it.size = pack.pack_desc || unitStr;
        if (rowPrice > 0 && !it.menu_ref) it.menu_ref = `₹${rowPrice}`;
        if (isPurchase) {
          it.purchase_packs += cnt;
          it.purchase_units += cnt * pack.unit_multiplier;
          it.purchase_amount = (it.purchase_amount || 0) + amt;
        } else {
          it.individual_sales += cnt;
          it.sales_qty += cnt;
          it.sales_amount = (it.sales_amount || 0) + amt;
        }
      }
    }

    for (const [oName, itemsMap] of outletItems.entries()) {
      const entry = ensureOutlet(oName);
      entry.items.push(...itemsMap.values());
      entry.summary = buildSummary(entry.items);
    }
  }

  if (!matchedAny || outletsMap.size === 0) return null;
  return {
    category: detectedCategory || filename,
    kind: detectedKind,
    outlets: Array.from(outletsMap.values()),
  };
}

// 2. POS / Order Matrix Parser (e.g., Location Wise Item Sales Report CSV & Order Report Excel)
function parseMatrixOrTabularWorkbook(
  grids: { name: string; rows: unknown[][] }[],
  _filename: string,
  reportType: 'sales' | 'purchase',
  reportTypeExplicit = false
): { outlets: OutletData[]; detectedType: 'sales' | 'purchase' } {
  let effectiveReportType: 'sales' | 'purchase' = reportType;
  const outletsMap = new Map<string, Map<string, ItemRow>>();

const isLoadedFriesRaw = (label: string): boolean => {
  const low = label.replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').toLowerCase().trim();
  return low.includes('loaded fries') || low.includes('loded fries') || (low.includes('french fries') && low.includes('2 dip'));
};

const addRecord = (outlet: string, itemName: string, qty: number, amt: number, price: number, kind: 'sales' | 'purchase') => {
    const oClean = cleanStr(outlet);
    const rawIClean = cleanStr(itemName);
    const loadedFries = kind === 'sales' && isLoadedFriesRaw(rawIClean);
    const iClean = loadedFries ? 'Loaded Fries' : rawIClean;
    if (!oClean || !iClean || isDirectOrExcluded(oClean) || isTotalOrEmpty(iClean)) {
      return;
    }
    if (!outletsMap.has(oClean)) outletsMap.set(oClean, new Map());
    const oMap = outletsMap.get(oClean)!;
    if (!oMap.has(iClean)) {
      oMap.set(iClean, makeEmptyItem(iClean, '', price > 0 ? `₹${price}` : ''));
    }
    const it = oMap.get(iClean)!;
    const effAmt = amt > 0 ? amt : price > 0 ? price * qty : 0;
    if (kind === 'purchase') {
      const pack = lookupPack(iClean);
      if (pack.pack_desc && !it.size) it.size = pack.pack_desc;
      it.purchase_packs += qty;
      it.purchase_units += qty * pack.unit_multiplier;
      it.purchase_amount = (it.purchase_amount || 0) + effAmt;
    } else {
      const low = iClean.toLowerCase();
      if (!loadedFries && (low.startsWith('(co)') || low.includes('combo'))) {
        it.combo_sales += qty;
      } else {
        it.individual_sales += qty;
      }
      it.sales_qty += qty;
      it.sales_amount = (it.sales_amount || 0) + effAmt;
    }
  };

  for (const sheet of grids) {
    const rows = sheet.rows;
    if (rows.length < 2) continue;

    // Detect header row with Item / Product / Material or Outlet columns
    let hdrIdx = -1;
    let itemCol = -1;
    for (let r = 0; r < Math.min(12, rows.length); r++) {
      const row = rows[r] || [];
      for (let c = 0; c < Math.min(6, row.length); c++) {
        const val = cleanStr(row[c]).toLowerCase();
        if (['item', 'item name', 'product', 'product name', 'material', 'raw material', 'particulars', 'food item'].some((k) => val === k || val.includes('item name'))) {
          hdrIdx = r;
          itemCol = c;
          break;
        }
      }
      if (hdrIdx !== -1) break;
    }

    if (hdrIdx === -1 || itemCol === -1) {
      // Fallback: Outlet-wise Total Amount sheet (no Item column — e.g. Row 1: MF groups, Row 2: OUT-xxx outlets, Row 3: Total amounts)
      let outletRowIdx = -1;
      for (let r = 0; r < Math.min(8, rows.length - 1); r++) {
        const row = rows[r] || [];
        const outCount = row.filter((v) => /\bOUT-\d+\b/i.test(cleanStr(v))).length;
        if (outCount >= 2) {
          outletRowIdx = r;
          break;
        }
      }
      if (outletRowIdx === -1) continue;

      const mfRow = outletRowIdx > 0 ? rows[outletRowIdx - 1] || [] : [];
      const outletRow = rows[outletRowIdx] || [];
      const valRow = rows[outletRowIdx + 1] || [];
      const label = effectiveReportType === 'purchase' ? 'Outlet Purchase' : 'Outlet Sales';
      let inDirectBlock = false;
      for (let c = 0; c < outletRow.length; c++) {
        const mfCell = cleanStr(mfRow[c]);
        if (mfCell) {
          inDirectBlock = isDirectOrExcluded(mfCell);
        }
        const oName = cleanStr(outletRow[c]);
        if (inDirectBlock || !oName || isTotalOrEmpty(oName) || isDirectOrExcluded(oName) || /\bmf[\s_-]*\d+\b/i.test(oName)) {
          continue;
        }
        const amt = extractNum(valRow[c]);
        if (amt !== 0) {
          addRecord(oName, label, 0, amt, 0, effectiveReportType);
        }
      }
      continue;
    }

    const hdrRow = rows[hdrIdx] || [];
    const subRow = rows[hdrIdx + 1] || [];
    const subHasCount = subRow.some((v) => ['count', 'qty', 'quantity', 'amount', 'amt'].includes(cleanStr(v).toLowerCase()));
    const hasOutletSubRow =
      !subHasCount && subRow.some((v) => /\bOUT-\d+\b|\bMF-\d+\b/i.test(cleanStr(v)));

    // Check if there is a Price / Rate column
    let priceCol = -1;
    for (let c = 0; c < hdrRow.length; c++) {
      const h = cleanStr(hdrRow[c]).toLowerCase();
      const sh = subHasCount ? cleanStr(subRow[c]).toLowerCase() : '';
      if (['price', 'rate', 'unit price'].includes(h) || ['price', 'rate'].includes(sh)) {
        priceCol = c;
        break;
      }
    }

    if (!reportTypeExplicit && hasOutletSubRow && priceCol !== -1) {
      effectiveReportType = 'purchase';
    }

    // Build outlet column mappings
    const outletCols: Array<{ outlet: string; qtyCol: number; amtCol: number | null }> = [];
    let c = itemCol + 1;
    let inDirect = false;
    while (c < hdrRow.length) {
      const h = cleanStr(hdrRow[c]);
      const hLow = h.toLowerCase();
      const sh = cleanStr(subRow[c]);
      const shLow = sh.toLowerCase();

      if (h) {
        inDirect = isDirectOrExcluded(h);
      }

      if (
        inDirect ||
        c === priceCol ||
        ['total', 'grand total', 'total qty', 'total quantity', 'total count', 'total amount', 'price', 'rate', 'unit', 'uom', 'product no'].includes(hLow) ||
        ['total', 'total qty', 'total count', 'total amount', 'price', 'rate'].includes(shLow)
      ) {
        c++;
        continue;
      }

      if (subHasCount) {
        if (shLow === 'count' || shLow === 'qty' || shLow === 'quantity') {
          let oName = h;
          if (!oName && c > 0) oName = cleanStr(hdrRow[c - 1]);
          let amtCol: number | null = null;
          const nextSh = cleanStr(subRow[c + 1]).toLowerCase();
          if (nextSh.startsWith('amount') || nextSh === 'amt') {
            amtCol = c + 1;
          }
          if (oName && !isDirectOrExcluded(oName)) {
            outletCols.push({ outlet: oName, qtyCol: c, amtCol });
          }
          c += amtCol !== null ? 2 : 1;
          continue;
        }
        c++;
      } else if (hasOutletSubRow) {
        const oName = sh || h;
        if (oName && !isDirectOrExcluded(oName)) {
          outletCols.push({ outlet: oName, qtyCol: c, amtCol: null });
        }
        c++;
      } else {
        if (h && !isDirectOrExcluded(h)) {
          outletCols.push({ outlet: h, qtyCol: c, amtCol: null });
        }
        c++;
      }
    }

    if (outletCols.length === 0) continue;

    const startR = subHasCount || hasOutletSubRow ? hdrIdx + 2 : hdrIdx + 1;
    for (let r = startR; r < rows.length; r++) {
      const row = rows[r] || [];
      const itemName = cleanStr(row[itemCol]);
      const itemLow = itemName.toLowerCase();
      // Stop when a second summary table begins at the bottom of POS CSVs
      if (itemLow === 'item name' || itemLow === 'product no') break;
      if (!itemName || isTotalOrEmpty(itemName) || isDirectOrExcluded(itemName)) continue;
      const price = priceCol !== -1 ? extractNum(row[priceCol]) : 0;

      for (const oc of outletCols) {
        const qty = extractNum(row[oc.qtyCol]);
        const amt = oc.amtCol !== null ? extractNum(row[oc.amtCol]) : 0;
        if (qty !== 0 || amt !== 0) {
          addRecord(oc.outlet, itemName, qty, amt, price, effectiveReportType);
        }
      }
    }
  }

  return {
    outlets: Array.from(outletsMap.entries()).map(([outlet, itemsMap]) => {
      const items = Array.from(itemsMap.values());
      return {
        outlet,
        items,
        summary: buildSummary(items),
      };
    }),
    detectedType: effectiveReportType,
  };
}

export async function parseExcelFileClientSide(
  file: File,
  opts?: { periodLabel?: string; startDate?: string; endDate?: string; reportType?: 'sales' | 'purchase' }
): Promise<UploadResult> {
  const filename = file.name || 'Uploaded_Report.xlsx';
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });

  const grids = wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null });
    return { name, rows };
  });

  const baseCategory = filename
    .replace(/\.(xlsx|xlsm|xls|csv)$/i, '')
    .replace(/_/g, ' ')
    .trim();

  // Path 1: Recipe-column Category Excel
  const recipeParsed = parseRecipeColumnWorkbook(grids, filename, opts?.reportType);
  if (recipeParsed) {
    return {
      mode: `recipe_column_${recipeParsed.kind}`,
      report_type: recipeParsed.kind,
      category: recipeParsed.category || baseCategory,
      filename,
      period_label: opts?.periodLabel || filename,
      start_date: opts?.startDate || '',
      end_date: opts?.endDate || '',
      week_label: '',
      month_label: '',
      size_headers: [],
      outlets: recipeParsed.outlets,
      raw_sheets: [],
    };
  }

  // Path 2: Sales CSV / Purchase Order Excel Matrix
  const reportType = detectReportType(filename, opts?.reportType);
  const matrixParsed = parseMatrixOrTabularWorkbook(grids, filename, reportType, Boolean(opts?.reportType));
  if (matrixParsed.outlets.length > 0) {
    return {
      mode: `parsed_${matrixParsed.detectedType}`,
      report_type: matrixParsed.detectedType,
      category: baseCategory,
      filename,
      period_label: opts?.periodLabel || filename,
      start_date: opts?.startDate || '',
      end_date: opts?.endDate || '',
      week_label: '',
      month_label: '',
      size_headers: [],
      outlets: matrixParsed.outlets,
      raw_sheets: [],
    };
  }

  // Path 3: Generic table fallback
  const raw_sheets = grids
    .filter((g) => g.rows.length > 0)
    .map((g) => {
      const nonEmptyRows = g.rows.filter((r) => r.some((c) => cleanStr(c) !== ''));
      const hdr = (nonEmptyRows[0] || []).map((c, idx) => cleanStr(c) || `Col ${idx + 1}`);
      const dataRows = nonEmptyRows.slice(1).map((r) => hdr.map((_, i) => cleanStr(r[i])));
      return {
        sheet_name: g.name,
        headers: hdr,
        rows: dataRows,
      };
    });

  return {
    mode: 'generic_table',
    report_type: reportType,
    category: baseCategory,
    filename,
    period_label: opts?.periodLabel || filename,
    start_date: opts?.startDate || '',
    end_date: opts?.endDate || '',
    week_label: '',
    month_label: '',
    size_headers: [],
    outlets: [],
    raw_sheets,
  };
}
