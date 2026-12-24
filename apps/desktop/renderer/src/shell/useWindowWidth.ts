import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void) {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

/** The window's width in CSS pixels, scroll bar included, as media queries count it. */
export const useWindowWidth = (): number => useSyncExternalStore(subscribe, () => window.innerWidth);

/** The window's height in CSS pixels. */
export const useWindowHeight = (): number => useSyncExternalStore(subscribe, () => window.innerHeight);
