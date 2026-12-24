import { useReducedMotion } from '../motion/reducedMotion';

/**
 * Loading placeholder (UX-6, docs/UX.md §4): pixel bars in the shape of what is coming, with a
 * stepped 4-frame shimmer that walks down the bars. Never a spinner. Decorative: the caller
 * says "loading" in words in its own status line.
 */
const SHAPES = {
  // A short prompt, a longer reply, another prompt.
  thread: [
    { side: 'you', bars: 1 },
    { side: 'bot', bars: 3 },
    { side: 'you', bars: 1 },
  ],
  // Thread list rows: a title and a time under it.
  list: [
    { side: 'row', bars: 2 },
    { side: 'row', bars: 2 },
    { side: 'row', bars: 2 },
  ],
} as const;

export function Skeleton({ variant }: { variant: keyof typeof SHAPES }) {
  const still = useReducedMotion();
  return (
    <div className={`skeleton skeleton--${variant}`} aria-hidden="true" data-motion={still ? 'still' : 'step'}>
      {SHAPES[variant].map((row, i) => (
        <div key={i} className="skeleton-row" data-side={row.side}>
          {Array.from({ length: row.bars }, (_, j) => (
            <span key={j} className="skeleton-bar" />
          ))}
        </div>
      ))}
    </div>
  );
}
