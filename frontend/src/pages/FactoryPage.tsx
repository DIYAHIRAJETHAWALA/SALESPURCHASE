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
} from 'lucide-react';
import {
  FactoryFranchiseData,
  FactorySaleRecord,
  fetchFactoryFranchiseData,
  syncFactoryFranchiseData,
  addFactorySale,
  updateFactorySale,
  deleteFactorySale,
} from '../api';
import { fuzzyMatch } from '../utils/fuzzySearch';

type FactoryTab = 'by_mf' | 'by_franchise' | 'by_material' | 'entries';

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
  const [data, setData] = useState<FactoryFranchiseData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [activeTab, setActiveTab] = useState<FactoryTab>('by_mf');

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

  useEffect(() => {
    setLoading(true);
    fetchFactoryFranchiseData()
      .then((res) => setData(res))
      .catch((e) => setError(e.message || 'Failed to load data'))
      .finally(() => setLoading(false));
  }, []);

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
      if (selectedCategory !== '__ALL__' && r.category !== selectedCategory) return false;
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

  // Group by Raw Material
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
      }
    >();
    for (const r of filteredRecords) {
      const key = `${r.raw_material}__${r.category}`;
      const cur = map.get(key) || {
        raw_material: r.raw_material,
        category: r.category,
        unit: r.unit,
        totalQty: 0,
        totalPacks: 0,
        totalAmount: 0,
        outlets: new Set<string>(),
      };
      cur.totalQty += r.qty || 0;
      cur.totalPacks += r.packs || 0;
      cur.totalAmount += r.amount || 0;
      cur.outlets.add(r.outlet);
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount || b.totalQty - a.totalQty);
  }, [filteredRecords]);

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
          <p className="text-xs text-slate-500 mt-1">
            Track how much raw material is sold by the Factory to each Franchise. Edit, add, or update any entry directly on the website.
            {data?.last_synced_at && (
              <span className="ml-2 text-emerald-700 font-medium">
                Last synced: {data.last_synced_at}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleOneClickSync}
            disabled={syncing}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white font-semibold text-sm shadow-md shadow-indigo-500/20 hover:from-indigo-700 hover:to-blue-700 disabled:opacity-60 transition-all cursor-pointer"
          >
            {syncing ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Zap className="w-4 h-4" />
            )}
            <span>{syncing ? 'Loading Data...' : '1-Click Get Sales & Purchase'}</span>
          </button>

          <button
            onClick={() => {
              setActiveTab('entries');
              setShowAddForm(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-600 text-white font-semibold text-sm hover:bg-emerald-700 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Factory Sale</span>
          </button>

          {data?.factory_sales && data.factory_sales.length > 0 && (
            <a
              href="/api/factory-franchise/export?scope=factory"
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
            Click once to load all Factory &amp; Franchise Sales &amp; Purchase data
          </h2>
          <p className="text-sm text-slate-500 max-w-lg mx-auto">
            This pulls raw material sales from Factory to Franchise and food item sales from Franchise, ready for direct editing.
          </p>
          <button
            onClick={handleOneClickSync}
            disabled={syncing}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700 shadow-md cursor-pointer"
          >
            <Zap className="w-4 h-4" />
            <span>{syncing ? 'Loading...' : '1-Click Get Sales & Purchase'}</span>
          </button>
        </div>
      )}

      {/* Main Content */}
      {data && data.factory_sales.length > 0 && (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>Raw Material Qty Sold</span>
                <Package className="w-4 h-4 text-indigo-500" />
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{fmtNum(kpis.totalQty)}</div>
              <div className="text-xs text-slate-500 mt-0.5">
                Packs: <span className="font-semibold text-slate-700">{fmtNum(kpis.totalPacks)}</span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>Factory Dispatch Value</span>
                <IndianRupee className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="text-2xl font-bold text-emerald-700 mt-1.5">{fmtCurr(kpis.totalAmt)}</div>
              <div className="text-xs text-slate-500 mt-0.5">Total billed to franchises</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>Franchises Supplied</span>
                <Store className="w-4 h-4 text-blue-500" />
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{kpis.uniqueOutlets}</div>
              <div className="text-xs text-slate-500 mt-0.5">Active outlets receiving stock</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
                <span>Raw Materials</span>
                <Layers className="w-4 h-4 text-amber-500" />
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5">{kpis.uniqueMaterials}</div>
              <div className="text-xs text-slate-500 mt-0.5">{filteredRecords.length} dispatch entries</div>
            </div>
          </div>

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
                  onClick={() => setActiveTab('entries')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeTab === 'entries' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Direct Edit &amp; Entries ({filteredRecords.length})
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
                  className="px-3 py-1.5 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="__ALL__">All Categories</option>
                  {data.categories.map((c) => (
                    <option key={c} value={c}>{c}</option>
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
                          setActiveTab('entries');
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

          {/* Tab 2: By Raw Material */}
          {activeTab === 'by_material' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Raw Material</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3">Unit</th>
                      <th className="px-4 py-3 text-right">Total Qty Sold</th>
                      <th className="px-4 py-3 text-right">Total Packs</th>
                      <th className="px-4 py-3 text-right">Total Amount (₹)</th>
                      <th className="px-4 py-3 text-right">Franchises Supplied</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {byMaterial.map((row) => (
                      <tr key={`${row.raw_material}_${row.category}`} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-semibold text-slate-900">{row.raw_material}</td>
                        <td className="px-4 py-3 text-slate-600">{row.category}</td>
                        <td className="px-4 py-3 text-slate-500">{row.unit}</td>
                        <td className="px-4 py-3 text-right font-mono">{fmtNum(row.totalQty)}</td>
                        <td className="px-4 py-3 text-right font-mono">{fmtNum(row.totalPacks)}</td>
                        <td className="px-4 py-3 text-right font-semibold text-emerald-700">{fmtCurr(row.totalAmount)}</td>
                        <td className="px-4 py-3 text-right">{row.outlets.size}</td>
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
    </div>
  );
};
