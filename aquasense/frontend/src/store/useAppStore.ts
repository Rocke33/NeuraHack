import { create } from 'zustand';

export type UserRole =
  | 'Control Room Coordinator'
  | 'NRW Analyst'
  | 'Field Crew Lead'
  | 'Administrator'
  | 'Read-only Observer';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

interface AppState {
  theme: 'dark' | 'light';
  sidebarCollapsed: boolean;
  userRole: UserRole;
  selectedDmaId: string;
  lang: 'en' | 'bn';
  toasts: ToastItem[];
  liveEvents: Array<{ ts: string; type: string; summary: string }>;
  toggleTheme: () => void;
  toggleSidebar: () => void;
  setUserRole: (role: UserRole) => void;
  setSelectedDmaId: (dmaId: string) => void;
  setLang: (lang: 'en' | 'bn') => void;
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
  pushLiveEvent: (type: string, summary: string) => void;
}

export const useAppStore = create<AppState>((set) => ({
  theme: 'dark',
  sidebarCollapsed: false,
  userRole: 'Control Room Coordinator',
  selectedDmaId: 'DMA-MDP-007',
  lang: 'en',
  toasts: [],
  liveEvents: [],
  toggleTheme: () =>
    set((s) => {
      const next = s.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.classList.toggle('dark', next === 'dark');
      return { theme: next };
    }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setUserRole: (userRole) => set({ userRole }),
  setSelectedDmaId: (selectedDmaId) => set({ selectedDmaId }),
  setLang: (lang) => set({ lang }),
  pushToast: (t) =>
    set((s) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setTimeout(() => {
        set((curr) => ({ toasts: curr.toasts.filter((x) => x.id !== id) }));
      }, 4500);
      return { toasts: [{ ...t, id }, ...s.toasts].slice(0, 5) };
    }),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
  pushLiveEvent: (type, summary) =>
    set((s) => ({
      liveEvents: [{ ts: new Date().toISOString(), type, summary }, ...s.liveEvents].slice(0, 80),
    })),
}));
