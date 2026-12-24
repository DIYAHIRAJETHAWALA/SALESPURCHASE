import React, { createContext, useContext, useEffect, useState } from 'react';
import type { RecipeBomItem } from '../utils/recipeBom';

const IDB_NAME = 'sppro_uploaded_store';
const IDB_STORE = 'datasets';
const IDB_KEY = 'current_datasets_v1';

function idbLoadDatasets(): Promise<UploadResult[] | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const getReq = store.get(IDB_KEY);
        getReq.onsuccess = () => resolve(Array.isArray(getReq.result) ? getReq.result : null);
        getReq.onerror = () => resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbSaveDatasets(data: UploadResult[]): void {
  try {
    if (typeof indexedDB === 'undefined') return;
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(data, IDB_KEY);
    };
  } catch {
    // ignore storage errors
  }
}

export interface ItemRow {
  name: string;
  size: string;
  menu_ref: string;
  individual_sales: number;
  combo_sales: number;
  sales_qty: number;
  purchase_packs: number;
  purchase_units: number;
  sales_amount?: number;
  purchase_amount?: number;
  rmd_pct: number;
  size_breakdown: Record<string, number>;
}

export interface OutletSummary {
  individual_sales: number;
  combo_sales: number;
  total_sales_qty: number;
  purchase_packs: number;
  purchase_units: number;
  sales_amount?: number;
  purchase_amount?: number;
  rmd_pct: number;
  size_breakdown: Record<string, number>;
}

export interface OutletData {
  outlet: string;
  summary: OutletSummary;
  items: ItemRow[];
}

export interface RawSheet {
  sheet_name: string;
  headers: string[];
  rows: string[][];
}

export interface UploadResult {
  mode?: string;
  report_type?: string;
  category: string;
  filename: string;
  period_label: string;
  start_date: string;
  end_date: string;
  week_label: string;
  month_label: string;
  size_headers: string[];
  outlets: OutletData[];
  raw_sheets?: RawSheet[];
  recipe_bom?: RecipeBomItem[];
}

interface UploadedDataContextValue {
  datasets: UploadResult[];
  setDatasets: React.Dispatch<React.SetStateAction<UploadResult[]>>;
}

const UploadedDataContext = createContext<UploadedDataContextValue | undefined>(undefined);

const LS_KEY = 'sppro_uploaded_datasets_v1';

export const UploadedDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [datasets, setDatasetsState] = useState<UploadResult[]>(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });

  useEffect(() => {
    let active = true;
    idbLoadDatasets().then((stored) => {
      if (!active) return;
      if (stored && stored.length > 0) {
        setDatasetsState((prev) => (prev.length > 0 ? prev : stored));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const setDatasets: React.Dispatch<React.SetStateAction<UploadResult[]>> = (action) => {
    setDatasetsState((prev) => {
      const next = typeof action === 'function' ? (action as (p: UploadResult[]) => UploadResult[])(prev) : action;
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(next));
      } catch {
        // If payload exceeds localStorage 5MB quota, IndexedDB below still stores it
      }
      idbSaveDatasets(next);
      return next;
    });
  };

  return (
    <UploadedDataContext.Provider value={{ datasets, setDatasets }}>
      {children}
    </UploadedDataContext.Provider>
  );
};

export function useUploadedData(): UploadedDataContextValue {
  const ctx = useContext(UploadedDataContext);
  if (!ctx) {
    throw new Error('useUploadedData must be used within UploadedDataProvider');
  }
  return ctx;
}
