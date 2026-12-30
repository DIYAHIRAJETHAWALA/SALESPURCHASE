import type { FactoryFranchiseData, FactorySaleRecord, FranchiseSaleRecord } from '../api';
import type { UploadResult } from '../context/UploadedDataContext';

const FRANCHISE_OUTLET_PATTERNS: Array<[string, string[]]> = [
  [
    'PARAM (MF-003)',
    [
      'palanpur', 'nanpura', 'nanapura', 'lp savani', 'l p savani',
      'city light', 'adajan', 'vaibhav laxmi', 'pal', 'begumpura',
      'begampura', 'bhimrad', 'motavaraccha', 'mota varachha',
      'bardoli city', 'bardoli', 'godadara', 'udhna', 'sitanagar',
      'sita nagar', 'dindoli', 'pandesara', 'baben',
    ],
  ],
  [
    'SHIV SHAKTI ENTERPRISE (MF-002)',
    [
      'tarsali', 'baroda dairy', 'dairy circle', 'pariwar', 'uma char',
      'chokhandi', 'maneja', 'bodeli', 'dabhoi', 'parul', 'gotri',
      'sangam', 'atladara', 'manjalpur', 'ajwa', 'padra', 'subhanpura',
      'chhani', 'fatehganj', 'rajpipla', 'rajpipala', 'por', 'panchvati',
      'karjan',
    ],
  ],
  [
    'BHARUCH (MF-001)',
    [
      'kosamba', 'dwarkesh', 'piraman', 'piramal', 'gadkhol', 'gadhakhol',
      'ashapura', 'sravan', 'pranshi', 'city centre', 'city center',
      'gidc', 'ankleshwar', 'ankhleshwar',
    ],
  ],
  [
    'AHMEDABAD (MF-005)',
    [
      'naroda', 'amraiwadi', 'nikol', 'bapunagar', 'odhav', 'vastral',
      'chandkheda', 'ranip', 'ghatlodia', 'gota', 'bopal', 'maninagar',
      'ahmedabad',
    ],
  ],
];

export function resolveFranchiseForOutlet(outletName: string): string {
  const low = (outletName || '').toLowerCase().trim();
  for (const [mf, keywords] of FRANCHISE_OUTLET_PATTERNS) {
    if (keywords.some((kw) => low.includes(kw))) return mf;
  }
  return 'Other / Direct';
}

export function compactDatasetsForSync(datasets: UploadResult[]): UploadResult[] {
  return datasets.map((d) => ({
    ...d,
    raw_sheets: [],
  }));
}

export function buildFactoryFranchiseFromDatasets(
  datasets: UploadResult[],
  existing?: FactoryFranchiseData | null
): FactoryFranchiseData {
  const factory_sales: FactorySaleRecord[] = [];
  const franchise_sales: FranchiseSaleRecord[] = [];

  for (const ds of datasets) {
    const period = (ds.period_label || ds.filename || 'Uploaded Excel').trim();
    const cat = (ds.category || 'Uploaded').trim();
    for (const o of ds.outlets || []) {
      const outlet = (o.outlet || '').trim();
      if (!outlet) continue;
      const franchise = resolveFranchiseForOutlet(outlet);
      for (const it of o.items || []) {
        const name = (it.name || '').trim();
        if (!name) continue;
        const pUnits = Number(it.purchase_units || 0);
        const pPacks = Number(it.purchase_packs || 0);
        const pAmt = Number(it.purchase_amount || 0);
        if (pUnits > 0 || pPacks > 0 || pAmt > 0) {
          factory_sales.push({
            id: `fac_${ds.filename}_${outlet}_${name}_${factory_sales.length}`,
            period,
            franchise,
            outlet,
            raw_material: name,
            category: cat,
            qty: Number((pUnits > 0 ? pUnits : pPacks).toFixed(2)),
            packs: pPacks > 0 ? Number(pPacks.toFixed(2)) : null,
            unit: pUnits > 0 ? 'Units' : 'Packs',
            amount: Number(pAmt.toFixed(2)),
            source: ds.filename || 'Uploaded',
          });
        }
        const indiv = Number(it.individual_sales || 0);
        const combo = Number(it.combo_sales || 0);
        const sQty = Number(it.sales_qty || indiv + combo);
        const sAmt = Number(it.sales_amount || 0);
        if (sQty > 0 || sAmt > 0) {
          franchise_sales.push({
            id: `fra_${ds.filename}_${outlet}_${name}_${franchise_sales.length}`,
            period,
            franchise,
            outlet,
            food_item: name,
            category: cat,
            individual_qty: Number(indiv.toFixed(2)),
            combo_qty: Number(combo.toFixed(2)),
            total_qty: Number(sQty.toFixed(2)),
            unit: 'Units',
            sales_amount: Number(sAmt.toFixed(2)),
            making_cost_per_unit: null,
            source: ds.filename || 'Uploaded',
          });
        }
      }
    }
  }

  const manualFac = (existing?.factory_sales || []).filter((r) => r.source === 'manual');
  const manualFra = (existing?.franchise_sales || []).filter((r) => r.source === 'manual');
  const allFac = [...manualFac, ...factory_sales];
  const allFra = [...manualFra, ...franchise_sales];
  const custom_outlets = existing?.custom_outlets || [];

  const mfOrder = FRANCHISE_OUTLET_PATTERNS.map(([mf]) => mf);
  const foundMfs = new Set<string>();
  for (const r of allFac) if (r.franchise) foundMfs.add(r.franchise);
  for (const r of allFra) if (r.franchise) foundMfs.add(r.franchise);
  for (const co of custom_outlets) if (co.franchise) foundMfs.add(co.franchise);

  const franchises = [
    ...mfOrder.filter((mf) => foundMfs.has(mf)),
    ...Array.from(foundMfs)
      .filter((mf) => !mfOrder.includes(mf))
      .sort(),
  ];
  const outlets = Array.from(
    new Set([
      ...allFac.map((r) => r.outlet),
      ...allFra.map((r) => r.outlet),
      ...custom_outlets.map((co) => co.outlet),
    ].filter(Boolean))
  ).sort();
  const periods = Array.from(new Set([...allFac.map((r) => r.period), ...allFra.map((r) => r.period)].filter(Boolean))).sort();
  const categories = Array.from(new Set([...allFac.map((r) => r.category), ...allFra.map((r) => r.category)].filter(Boolean))).sort();
  const raw_materials = Array.from(new Set(allFac.map((r) => r.raw_material).filter(Boolean))).sort();
  const food_items = Array.from(new Set(allFra.map((r) => r.food_item).filter(Boolean))).sort();

  return {
    synced: allFac.length > 0 || allFra.length > 0,
    last_synced_at: new Date().toLocaleString(),
    factory_sales: allFac,
    franchise_sales: allFra,
    custom_recipes: existing?.custom_recipes || [],
    custom_outlets,
    franchises,
    outlets,
    periods,
    categories,
    raw_materials,
    food_items,
  };
}
