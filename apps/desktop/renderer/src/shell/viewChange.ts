import { flushSync } from 'react-dom';
import { readMotionStill } from '../motion/motionSetting';

/** A change this soon after a press came from it. */
const PRESS_MS = 600;
let pressedAt = Number.NEGATIVE_INFINITY;
/** A change the browser has not run yet: it takes its picture of the old view first. */
let waiting: (() => void) | null = null;

if (typeof window !== 'undefined') {
  // A second press, too, is for the new view.
  window.addEventListener(
    'pointerdown',
    () => {
      waiting?.();
      pressedAt = performance.now();
    },
    { capture: true, passive: true },
  );
  // The keyboard is faster than any animation: what it opens is there at once, and a key pressed right
  // after a press of the pointer goes to the new view, never to the one before it.
  window.addEventListener(
    'keydown',
    () => {
      pressedAt = Number.NEGATIVE_INFINITY;
      waiting?.();
    },
    { capture: true, passive: true },
  );
  // Pasted, spoken or composed words come without a key: a box of the old view that takes the focus
  // brings the new view, and the words go to its box instead.
  window.addEventListener(
    'focusin',
    (event) => {
      if (event.target instanceof HTMLElement && event.target.matches('input, textarea, [contenteditable]')) waiting?.();
    },
    { capture: true, passive: true },
  );
}

const still = () => readMotionStill() || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

/**
 * Changes what the main surface shows: the old view fades out and the new one rises in (app.css).
 * Only for a press of the pointer, and never when the person asked for less motion. Not from the
 * drawer either: its own slide is the change.
 */
export function changeView(update: () => void): void {
  // One at a time, in the order they were asked for.
  waiting?.();
  if (typeof document.startViewTransition !== 'function' || performance.now() - pressedAt > PRESS_MS || document.querySelector('.side-veil') || still()) {
    update();
    return;
  }
  const now = () => {
    if (waiting !== now) return;
    waiting = null;
    flushSync(update);
  };
  waiting = now;
  const change = document.startViewTransition(now);
  // A second change cuts the first one short; the view is right either way.
  change.ready.catch(() => undefined);
  change.finished.catch(() => undefined);
}
