import type { ReactNode } from 'react';
import { ReducedMotionProvider } from './reducedMotion';
import { useMotionStill } from './motionSetting';

/** Hands the in-app "Reduce motion" setting to every planet and count (STYLE.md §5). */
export function MotionRoot({ children }: { children: ReactNode }) {
  return <ReducedMotionProvider reduced={useMotionStill()}>{children}</ReducedMotionProvider>;
}
