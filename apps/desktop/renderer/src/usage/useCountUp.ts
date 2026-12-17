import { useEffect, useRef, useState } from 'react';

/** How long a figure takes to roll to its value. */
export const COUNT_UP_MS = 900;

const easeOut = (x: number): number => 1 - (1 - x) ** 3;

/**
 * Plan value: a figure that rolls up to its value (from 0 the first time, then from where it
 * was), so the page feels alive. Only the text changes, in tabular digits, so nothing reflows.
 * Under reduced motion (OS or in-app) it shows the value from the first frame.
 */
export function useCountUp(target: number, still: boolean): number {
  const [shown, setShown] = useState(0);
  // Where the figure last stood, so a new value rolls on from there.
  const last = useRef(0);
  const animate = !still && typeof globalThis.requestAnimationFrame === 'function';

  useEffect(() => {
    if (!animate) return;
    const from = last.current;
    if (from === target) return;
    let start: number | null = null;
    let frame = 0;
    // A frame queued before this effect was cleaned up must never move the figure.
    let live = true;
    const step = (at: number) => {
      if (!live) return;
      start ??= at;
      const progress = Math.min(1, (at - start) / COUNT_UP_MS);
      const value = progress >= 1 ? target : from + (target - from) * easeOut(progress);
      last.current = value;
      setShown(value);
      if (progress < 1) frame = globalThis.requestAnimationFrame(step);
    };
    frame = globalThis.requestAnimationFrame(step);
    return () => {
      live = false;
      globalThis.cancelAnimationFrame(frame);
    };
  }, [target, animate]);

  return animate ? shown : target;
}
