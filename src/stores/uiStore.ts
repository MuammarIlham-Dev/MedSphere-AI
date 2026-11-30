import { create } from 'zustand';

export type Theme = 'light' | 'dark';
export interface Toast { id: number; kind: 'success' | 'error' | 'info'; message: string }

interface UiState {
  theme: Theme;
  sidebarOpen: boolean;
  toasts: Toast[];
  setTheme: (t: Theme) => void;
  toggleTheme: () => void;
  setSidebarOpen: (open: boolean) => void;
  toast: (kind: Toast['kind'], message: string) => void;
  dismiss: (id: number) => void;
}

const THEME_STORAGE_KEY = 'medsphere-theme';

const getSystemTheme = (): Theme => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

const getStoredOverride = (): Theme | null => {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : null;
  } catch {
    return null;
  }
};

const getInitialTheme = (): Theme => getStoredOverride() ?? getSystemTheme();

const applyTheme = (theme: Theme, persist = true) => {
  if (typeof document === 'undefined') return;

  document.documentElement.classList.toggle('dark', theme === 'dark');

  let metaContent: string = 'light dark';
  if (persist && typeof window !== 'undefined') {
    const sys = getSystemTheme();
    try {
      if (theme === sys) {
        window.localStorage.removeItem(THEME_STORAGE_KEY);
        metaContent = 'light dark';
      } else {
        window.localStorage.setItem(THEME_STORAGE_KEY, theme);
        metaContent = theme;
      }
    } catch {
      metaContent = theme;
    }
  } else {
    metaContent = getStoredOverride() ?? 'light dark';
  }

  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', metaContent);
  }
};

let toastId = 0;

export const useUiStore = create<UiState>((set, get) => ({
  theme: getInitialTheme(),
  sidebarOpen: false,
  toasts: [],
  setTheme: (theme) => {
    applyTheme(theme, true);
    set({ theme });
  },
  toggleTheme: () => get().setTheme(get().theme === 'dark' ? 'light' : 'dark'),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  toast: (kind, message) => {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts, { id, kind, message }] }));
    window.setTimeout(() => get().dismiss(id), 5_000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

if (typeof window !== 'undefined') {
  applyTheme(useUiStore.getState().theme, false);

  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemChange = () => {
      if (!getStoredOverride()) {
        const next = getSystemTheme();
        applyTheme(next, false);
        useUiStore.setState({ theme: next });
      }
    };
    mq.addEventListener?.('change', onSystemChange);
  }

  window.addEventListener('storage', (e) => {
    if (e.key === THEME_STORAGE_KEY) {
      const next = getInitialTheme();
      applyTheme(next, false);
      useUiStore.setState({ theme: next });
    }
  });
}
