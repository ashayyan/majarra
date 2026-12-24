import { flushSync } from 'react-dom';
import { readMotionStill } from '../motion/motionSetting';

/** A change this soon after a press came from it. */
const PRESS_MS = 600;
let pressedAt = Number.NEGATIVE_INFINITY;

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => (pressedAt = performance.now()), { capture: true, passive: true });
  // The keyboard is faster than any animation: what it opens is there at once.
  window.addEventListener('keydown', () => (pressedAt = Number.NEGATIVE_INFINITY), { capture: true, passive: true });
}

const still = () => readMotionStill() || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

/**
 * Changes what the main surface shows: the old view fades out and the new one rises in (app.css).
 * Only for a press of the pointer, and never when the person asked for less motion. Not from the
 * drawer either: its own slide is the change.
 */
export function changeView(update: () => void): void {
  if (typeof document.startViewTransition !== 'function' || performance.now() - pressedAt > PRESS_MS || document.querySelector('.side-veil') || still()) {
    update();
    return;
  }
  const change = document.startViewTransition(() => flushSync(update));
  // A second change cuts the first one short; the view is right either way.
  change.ready.catch(() => undefined);
  change.finished.catch(() => undefined);
}
