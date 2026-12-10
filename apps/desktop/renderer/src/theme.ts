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
  const [theme, setTheme] = useState<Theme>(() =>
    // Read localStorage inside the getter: touching the property itself can throw when storage is blocked.
    readInitialTheme({ getItem: (key) => window.localStorage.getItem(key) }),
  );

  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Storage can be unavailable; the theme still applies for this session.
    }
  }, [theme]);

  const toggle = useCallback(() => setTheme((t) => (t === 'dark' ? 'light' : 'dark')), []);
  return [theme, toggle];
}
