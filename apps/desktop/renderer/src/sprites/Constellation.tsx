import type { Pixel, Token } from './art';
import { Pixels, wholeScale } from './Pixels';

type Spot = readonly [number, number];

/** Star spots on a 16x16 grid for 2-6 stars, drawn so no two layouts look alike. */
const LAYOUTS: Record<2 | 3 | 4 | 5 | 6, readonly Spot[]> = {
  2: [[2, 11], [12, 3]],
  3: [[1, 12], [7, 3], [13, 9]],
  4: [[1, 8], [6, 2], [12, 5], [12, 13]],
  5: [[1, 12], [3, 3], [8, 8], [13, 2], [13, 13]],
  6: [[0, 7], [4, 1], [8, 7], [12, 1], [14, 10], [6, 13]],
};

/** Dotted pixel line between two stars (every other pixel), like the brand's orbit rings. */
function link(a: Spot, b: Spot): Pixel[] {
  const out: Pixel[] = [];
  const [x0, y0] = [a[0] + 0.5, a[1] + 0.5];
  const [x1, y1] = [b[0] + 0.5, b[1] + 0.5];
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 2; i < steps - 1; i += 2) {
    const x = Math.round(x0 + ((x1 - x0) * i) / steps);
    const y = Math.round(y0 + ((y1 - y0) * i) / steps);
    out.push({ x, y, fill: 'var(--muted)', o: 0.55 });
  }
  return out;
}

export interface ConstellationProps {
  /** One fill per star: the member bots' planet colours. Padded to 2 and cut at 6 (UX.md §2). */
  stars: readonly Token[];
  /** CSS px per art px; the 16x16 grid is 32 px at 2. */
  scale?: number;
  className?: string;
}

/** A room as a small constellation: 2-6 two-pixel stars joined by a dotted line. Decorative. */
export function Constellation({ stars, scale = 2, className }: ConstellationProps) {
  const s = wholeScale(scale);
  const fills = [...stars.slice(0, 6)];
  while (fills.length < 2) fills.push('var(--art-canopus)');
  const spots = LAYOUTS[fills.length as keyof typeof LAYOUTS];
  const lines = spots.flatMap((spot, i) => (i === 0 ? [] : link(spots[i - 1] ?? spot, spot)));

  return (
    <svg
      className={['sprite', 'constellation', className ?? ''].filter(Boolean).join(' ')}
      width={16 * s}
      height={16 * s}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <Pixels pixels={lines} />
      {spots.map(([x, y], i) => (
        <rect key={i} data-star="" x={x} y={y} width={2} height={2} fill={fills[i]} />
      ))}
    </svg>
  );
}
