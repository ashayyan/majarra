import { useSyncExternalStore } from 'react';

/**
 * The in-app "Reduce motion" setting (STYLE.md §5). Kept in this window's storage and mirrored on
 * <html data-motion>, so CSS (motion.css) and planets (ReducedMotionProvider) both hold still with
 * it, as they do with the OS setting.
 */
const KEY = 'majarra.motion';
const EVENT = 'majarra-motion';

export function readMotionStill(): boolean {
  try {
    return localStorage.getItem(KEY) === 'still';
  } catch {
    return false;
  }
}

/** Puts the saved choice on <html>; main.tsx calls it before the first paint. */
export function applyMotionSetting(still: boolean = readMotionStill()): void {
  if (typeof document === 'undefined') return;
  if (still) document.documentElement.dataset['motion'] = 'still';
  else delete document.documentElement.dataset['motion'];
}

export function setMotionStill(still: boolean): void {
  try {
    if (still) localStorage.setItem(KEY, 'still');
    else localStorage.removeItem(KEY);
  } catch {
    // A blocked store keeps the choice for this window only.
  }
  applyMotionSetting(still);
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** Whether the person asked Majarra to hold still. */
export function useMotionStill(): boolean {
  return useSyncExternalStore(subscribe, readMotionStill, () => false);
}
