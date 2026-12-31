import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { THEMES, type Theme, type ThemeMode } from './theme';
import { STORAGE_KEYS, loadJSON, saveJSON } from './storage';

interface ThemeContextValue {
  theme: Theme;
  mode: ThemeMode;
  toggle: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

// Provides the active palette + a day/night toggle. Defaults to dark ("night")
// to match the web app's default theme, then hydrates the user's saved choice
// from AsyncStorage. The choice is persisted on every toggle. Writes are gated
// on hydration so the default can't overwrite a stored choice on first mount.
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>('dark');
  const hydrated = useRef(false);

  useEffect(() => {
    let cancelled = false;
    loadJSON<ThemeMode | null>(STORAGE_KEYS.themeMode, null).then((stored) => {
      if (!cancelled && (stored === 'dark' || stored === 'light')) setMode(stored);
      hydrated.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = useCallback(() => {
    setMode((m) => {
      const next = m === 'dark' ? 'light' : 'dark';
      saveJSON(STORAGE_KEYS.themeMode, next);
      return next;
    });
  }, []);

  const value = useMemo<ThemeContextValue>(() => ({ theme: THEMES[mode], mode, toggle }), [mode, toggle]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within a ThemeProvider');
  return ctx;
}
