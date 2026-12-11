import { useSyncExternalStore } from 'react';

/**
 * UX.md §2: wide (>= 1024 px) has three zones; compact (< 1024) shows the rail as planets only;
 * narrow (< 600, the 360 px case) is one column with a top strip of planets.
 * The shell carries the result as a class, so CSS and tests read one source.
 */
export type ShellLayout = 'wide' | 'compact' | 'narrow';

const WIDE = '(min-width: 1024px)';
const NARROW = '(max-width: 599.98px)';

function query(q: string): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(q) : null;
}

function subscribe(onChange: () => void) {
  const lists = [query(WIDE), query(NARROW)];
  for (const l of lists) l?.addEventListener?.('change', onChange);
  return () => {
    for (const l of lists) l?.removeEventListener?.('change', onChange);
  };
}

function read(): ShellLayout {
  // No matchMedia (old test DOMs): assume the desktop window.
  if (query(WIDE)?.matches ?? true) return 'wide';
  return query(NARROW)?.matches ? 'narrow' : 'compact';
}

export function useShellLayout(): ShellLayout {
  return useSyncExternalStore(subscribe, read, () => 'wide');
}
