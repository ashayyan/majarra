import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from './reducedMotion';

/** How long a number takes to roll to its new value. */
export const COUNT_UP_MS = 450;

const ease = (p: number) => 1 - (1 - p) ** 3;

/**
 * STYLE.md §5: a number (cost, tokens, speed) rolls from its last value to the new one. The first
 * value shows at once (nothing counts up from zero on open), and under reduced motion every value
 * shows at once. Only the text changes; screen readers get the final value from the caller.
 */
export function useCountUp(value: number, duration: number = COUNT_UP_MS): number {
  const still = useReducedMotion();
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  const frame = useRef<number | null>(null);

  useEffect(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    const start = from.current;
    if (still || !Number.isFinite(value) || !Number.isFinite(start) || start === value || typeof requestAnimationFrame !== 'function') {
      from.current = value;
      frame.current = requestAnimationFrame?.(() => setShown(value)) ?? null;
      return () => {
        if (frame.current !== null) cancelAnimationFrame(frame.current);
      };
    }
    const began = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - began) / duration);
      const next = start + (value - start) * ease(p);
      from.current = next;
      setShown(p >= 1 ? value : next);
      frame.current = p >= 1 ? null : requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    // A hidden window gets no frames: the number still settles on its value.
    const settle = setTimeout(() => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      from.current = value;
      setShown(value);
    }, duration + 50);
    return () => {
      clearTimeout(settle);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, [value, duration, still]);

  return still ? value : shown;
}
