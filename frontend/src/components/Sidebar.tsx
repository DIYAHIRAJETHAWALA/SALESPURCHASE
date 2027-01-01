import React, { useEffect, useState } from 'react';
import {
  Search,
  FileSpreadsheet,
  TableProperties,
  Scale,
  Factory,
  Store,
  LayoutDashboard,
} from 'lucide-react';

interface SidebarProps {
  currentPage: string;
  onNavigate: (page: string, params?: any) => void;
  unmatchedCount?: number;
}

export const Sidebar: React.FC<SidebarProps> = ({ currentPage, onNavigate }) => {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sppro_bw_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark-bw');
    } else {
      root.classList.remove('dark-bw');
    }
    try {
      localStorage.setItem('sppro_bw_theme', darkMode ? 'dark' : 'light');
    } catch {}
  }, [darkMode]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'd' || e.key === 'D') {
        setDarkMode((v) => !v);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const navItems = [
    { id: 'category_upload', label: 'SP Difference', icon: FileSpreadsheet },
    { id: 'all_outlets_qty', label: 'All Outlets Qty', icon: TableProperties },
    { id: 'factory_page', label: 'Factory (RM Sales)', icon: Factory },
    { id: 'franchise_page', label: 'Franchise (Food & Recipes)', icon: Store },
  ];

  return (
    <aside className="w-64 bg-white text-black flex flex-col flex-shrink-0 min-h-screen select-none border-r border-black/15">
      {/* Brand Header */}
      <div className="p-5 border-b border-black/15 flex items-center space-x-3">
        <div className="w-10 h-10 rounded-xl bg-black flex items-center justify-center text-white font-bold text-xl">
          SP
        </div>
        <div>
          <h1 className="font-bold text-black text-base tracking-tight leading-none">
            FRANCHISE<span className="font-extrabold">PRO</span>
          </h1>
          <p className="text-[11px] text-black/60 mt-1 uppercase tracking-wider font-semibold">
            Sales & Purchase BI
          </p>
        </div>
      </div>

      {/* Navigation List */}
      <nav className="flex-1 p-3 space-y-1.5 overflow-y-auto">
        <div className="text-[10px] uppercase font-bold text-black/60 px-3 pt-2 pb-2 tracking-wider">
          Workspace
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentPage === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onNavigate(item.id)}
              className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium transition-all ${
                isActive
                  ? 'bg-black text-white shadow-sm'
                  : 'hover:bg-black/5 text-black'
              }`}
            >
              <div className="flex items-center space-x-3">
                <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-black/70'}`} />
                <span>{item.label}</span>
              </div>
            </button>
          );
        })}
      </nav>
    </aside>
  );
};
