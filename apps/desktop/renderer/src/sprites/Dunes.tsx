import { useId } from 'react';
import { flatten, type Pixel } from './art';
import { patternId, ScaledPixels, wholeScale } from './Pixels';

/**
 * A pixel horizon of two dune ridges (UX-6 empty states): the far ridge in `line` with a starlit
 * crest, the near one a `surface` silhouette with a dithered edge. The tile repeats across the inline size; every ridge is
 * built from whole-period waves, so the seams meet.
 */
const W = 64;
const H = 16;
const wave = (x: number, period: number, phase: number) => Math.sin((2 * Math.PI * period * x) / W + phase);

function ridge(base: number, a: number, b: number, phase: number): number[] {
  return Array.from({ length: W }, (_, x) => Math.round(base + a * wave(x, 1, phase) + b * wave(x, 3, phase * 2)));
}

function tile(): Pixel[] {
  const far = ridge(9, 3.2, 1.4, 0.6);
  const near = ridge(4, 2.2, 0.9, 2.4);
  const out: Pixel[] = [];
  for (let x = 0; x < W; x++) {
    const farTop = H - (far[x] ?? 0);
    const nearTop = H - (near[x] ?? 0);
    for (let y = farTop; y < H; y++) {
      if (y >= nearTop) out.push({ x, y, fill: 'var(--dune-near)' });
      else if (y === farTop) out.push({ x, y, fill: 'var(--gold)', o: 0.3 });
      else out.push({ x, y, fill: 'var(--line)', o: (x + y) % 2 === 0 && y === farTop + 1 ? 0.6 : 1 });
    }
    // The near ridge is a silhouette; its crest catches a little light every other pixel.
    if (x % 2 === 0) out.push({ x, y: nearTop, fill: 'var(--line)' });
  }
  return out;
}

const TILE = flatten(tile());

export function Dunes({ scale = 4, className }: { scale?: number; className?: string }) {
  const s = wholeScale(scale);
  const id = patternId('dunes', useId());
  return (
    <svg
      className={['sprite', 'sprite-dunes', className ?? ''].filter(Boolean).join(' ')}
      width="100%"
      height={H * s}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <pattern id={id} width={W * s} height={H * s} patternUnits="userSpaceOnUse">
          <ScaledPixels pixels={TILE} scale={s} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
