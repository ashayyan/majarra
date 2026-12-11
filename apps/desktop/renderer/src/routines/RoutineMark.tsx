import type { Pixel, PlanetColor, Token } from '../sprites/art';
import { pixelCircle } from '../sprites/art';
import { Pixels, wholeScale } from '../sprites/Pixels';

/**
 * A routine's mark (P5-F4): a small pixel comet on a dotted orbit round its target, the bot's
 * planet or the room's stars, so a routine reads as "this comes back round to that". 16x16 art,
 * still (the rail never animates). The comet's tail trails against the reading direction; CSS
 * mirrors the art in RTL. A paused routine dims and its comet goes grey (CSS, data-enabled).
 */

/** Dotted ring, leaving room for the comet and its tail on the upper inline-end arc. */
const RING: Pixel[] = pixelCircle(7.5, 7.5, 6.5, 'var(--muted)', 30).map((p) => ({ ...p, o: 0.6 })).filter((p) => !(p.y <= 4 && p.x >= 8));

/** Head on the ring's upper inline-end, the tail fading back along the ring in three steps. */
const COMET: Pixel[] = [
  { x: 6, y: 1, fill: 'var(--routine-head)', o: 0.3 },
  { x: 7, y: 1, fill: 'var(--routine-head)', o: 0.3 },
  { x: 8, y: 1, fill: 'var(--routine-head)', o: 0.5 },
  { x: 9, y: 1, fill: 'var(--routine-head)', o: 0.7 },
  { x: 10, y: 2, fill: 'var(--routine-head)', o: 0.85 },
  { x: 11, y: 2, fill: 'var(--routine-head)' },
  { x: 12, y: 2, fill: 'var(--routine-head)' },
  { x: 11, y: 3, fill: 'var(--routine-head)' },
  { x: 12, y: 3, fill: 'var(--routine-head)' },
  { x: 13, y: 3, fill: 'var(--routine-spark)' },
];

/** A 4x4 planet, lit from the top-left like the planet sprites, in its own colour. */
function planet(color: PlanetColor): Pixel[] {
  const base: Token = `var(--art-${color})`;
  const hi: Token = `var(--art-${color}-hi)`;
  const lo: Token = `var(--art-${color}-lo)`;
  return [
    { x: 7, y: 6, fill: hi },
    { x: 8, y: 6, fill: base },
    { x: 6, y: 7, fill: hi },
    { x: 7, y: 7, fill: base },
    { x: 8, y: 7, fill: base },
    { x: 9, y: 7, fill: base },
    { x: 6, y: 8, fill: base },
    { x: 7, y: 8, fill: base },
    { x: 8, y: 8, fill: base },
    { x: 9, y: 8, fill: lo },
    { x: 7, y: 9, fill: base },
    { x: 8, y: 9, fill: lo },
  ];
}

/** Three member stars joined by a dotted step: a constellation in miniature. */
function stars(colors: readonly Token[]): Pixel[] {
  const fills = [...colors.slice(0, 3)];
  while (fills.length < 3) fills.push('var(--art-canopus)');
  return [
    { x: 5, y: 9, fill: fills[0] ?? 'var(--art-canopus)' },
    { x: 7, y: 7, fill: 'var(--muted)', o: 0.6 },
    { x: 8, y: 5, fill: fills[1] ?? 'var(--art-canopus)' },
    { x: 9, y: 7, fill: 'var(--muted)', o: 0.6 },
    { x: 10, y: 9, fill: fills[2] ?? 'var(--art-canopus)' },
  ];
}

export type RoutineTarget = { kind: 'bot'; color: PlanetColor } | { kind: 'room'; colors: readonly Token[] } | { kind: 'none' };

export function RoutineMark({
  target,
  enabled = true,
  scale = 2,
  className,
}: {
  target: RoutineTarget;
  enabled?: boolean;
  scale?: number;
  className?: string;
}) {
  const s = wholeScale(scale);
  const middle = target.kind === 'bot' ? planet(target.color) : target.kind === 'room' ? stars(target.colors) : [];
  return (
    <svg
      className={['sprite', 'routine-mark', className ?? ''].filter(Boolean).join(' ')}
      data-enabled={enabled}
      data-target={target.kind}
      width={16 * s}
      height={16 * s}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <Pixels pixels={RING} />
      <Pixels pixels={middle} />
      <Pixels pixels={COMET} />
    </svg>
  );
}
