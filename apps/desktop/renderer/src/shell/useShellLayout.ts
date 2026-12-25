import { useSyncExternalStore } from 'react';

/**
 * How the window is laid out (spec, Layout). wide (from 1100 px): sidebar, chat and work panel side
 * by side. compact (760 to 1099): the open work panel takes the sidebar's place. narrow (under 760,
 * down to 360): one column; the sidebar is a drawer and the work panel covers the screen.
 * The shell carries the result as a class, so CSS and tests read one source.
 */
export type ShellLayout = 'wide' | 'compact' | 'narrow';

const WIDE = '(min-width: 1100px)';
const NARROW = '(max-width: 759.98px)';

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
