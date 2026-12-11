import { createContext, useContext, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';

// BRAND.md §6: prefers-reduced-motion and the in-app "reduce motion" setting both stop every
// animation and show the first frame. Sprites read it from (in order) their own prop, this
// context, and the OS setting.

const QUERY = '(prefers-reduced-motion: reduce)';
const ReducedMotionContext = createContext<boolean>(false);

export function ReducedMotionProvider({ reduced, children }: { reduced: boolean; children: ReactNode }) {
  return <ReducedMotionContext.Provider value={reduced}>{children}</ReducedMotionContext.Provider>;
}

function media(): MediaQueryList | null {
  return typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia(QUERY) : null;
}

function subscribe(onChange: () => void) {
  const mql = media();
  mql?.addEventListener?.('change', onChange);
  return () => mql?.removeEventListener?.('change', onChange);
}

const osPrefersReduced = () => media()?.matches ?? false;

/** True when sprites must hold still. An explicit prop wins over the app setting and the OS. */
export function useReducedMotion(prop?: boolean): boolean {
  const app = useContext(ReducedMotionContext);
  const os = useSyncExternalStore(subscribe, osPrefersReduced, () => false);
  return prop ?? (app || os);
}

/** Inline style for an animated part: none while still, so the first frame shows. */
export const motionStyle = (still: boolean): CSSProperties | undefined =>
  still ? { animationName: 'none' } : undefined;
