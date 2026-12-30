import React, { useEffect, useState } from 'react';
import {
  Search,
  FileSpreadsheet,
  TableProperties,
  Scale,
  Factory,
  Store,
  LayoutDashboard,
  Sun,
  Moon,
  Download,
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
  const [installPrompt, setInstallPrompt] = useState<any>(null);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallApp = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    try {
      await installPrompt.userChoice;
    } catch {}
    setInstallPrompt(null);
  };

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
    { id: 'factory_page', label: 'Factory (RM Sales)', icon: Factory, highlight: true },
    { id: 'franchise_page', label: 'Franchise (Food & Recipes)', icon: Store },
    { id: 'category_upload', label: 'SP Difference', icon: FileSpreadsheet },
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

      {/* Install App & Light / Dark Mode Toggle */}
      <div className="p-3 border-t border-black/15 space-y-2">
        {installPrompt && (
          <button
            type="button"
            onClick={handleInstallApp}
            className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-semibold bg-black text-white hover:bg-black/85 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Install App</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setDarkMode((v) => !v)}
          title="Press D to toggle Light / Dark mode"
          className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-xs font-semibold bg-black/5 hover:bg-black/10 text-black border border-black/15 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span>{darkMode ? 'Light Mode' : 'Dark Mode'}</span>
          </span>
          <span className="flex items-center gap-1.5">
            <kbd className="px-1.5 py-0.5 rounded bg-white text-black border border-black/20 text-[10px] font-bold">
              D
            </kbd>
            <span className="px-2 py-0.5 rounded bg-white text-black border border-black/20 text-[10px] uppercase">
              {darkMode ? 'Dark' : 'Light'}
            </span>
          </span>
        </button>
      </div>

    </aside>
  );
};
