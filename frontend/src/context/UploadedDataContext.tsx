import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { loadPersisted, savePersisted } from '../utils/persistStorage';
import type { RecipeBomItem } from '../utils/recipeBom';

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

export const UploadedDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [datasets, setDatasets] = useState<UploadResult[]>([]);
  const hydratedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const localSaved = await loadPersisted<UploadResult[]>('uploaded_datasets');
      if (!cancelled && Array.isArray(localSaved) && localSaved.length > 0) {
        setDatasets((prev) => (prev.length === 0 ? localSaved : prev));
      }
      try {
        const res = await fetch('/api/excel-upload/saved');
        if (res.ok) {
          const json = await res.json();
          const serverSaved = Array.isArray(json?.datasets) ? (json.datasets as UploadResult[]) : [];
          if (!cancelled) {
            if ((!localSaved || localSaved.length === 0) && serverSaved.length > 0) {
              setDatasets((prev) => (prev.length === 0 ? serverSaved : prev));
              savePersisted('uploaded_datasets', serverSaved);
            } else if (localSaved && localSaved.length > 0 && serverSaved.length === 0) {
              fetch('/api/excel-upload/saved', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ datasets: localSaved }),
              }).catch(() => {});
            }
          }
        }
      } catch {
        // Offline or backend unavailable; local IndexedDB still works
      }
      hydratedRef.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    savePersisted('uploaded_datasets', datasets);
    fetch('/api/excel-upload/saved', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ datasets }),
    }).catch(() => {});
  }, [datasets]);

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
