import { useCallback, useLayoutEffect, useState } from 'react';

export type Theme = 'dark' | 'light';
export const THEME_KEY = 'majarra.theme';

/** Dark is the brand default (BRAND.md §3). Bad or unreadable storage falls back to dark. */
export function readInitialTheme(storage: Pick<Storage, 'getItem'>): Theme {
  try {
    const saved = storage.getItem(THEME_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'dark';
  } catch {
    return 'dark';
  }
}

export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => readInitialTheme(localStorage));

  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Storage can be unavailable; the theme still applies for this session.
    }
  }, [theme]);

  const toggle = useCallback(() => setTheme((t) => (t === 'dark' ? 'light' : 'dark')), []);
  return [theme, toggle];
}
