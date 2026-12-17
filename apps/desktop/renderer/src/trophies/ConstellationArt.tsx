import { flatten, type Pixel } from '../sprites/art';
import { Pixels, wholeScale } from '../sprites/Pixels';
import { BURST_FRAME, burstRays, STAR_FRAME, starSocket, trophyStar } from '../sprites/trophyArt';
import type { TrophySet, TrophyView } from '../bridge';
import { LAYOUT, SKY_H, SKY_W } from './model';

type Spot = readonly [number, number];

/** Dotted pixel line between two stars, every other pixel, leaving room round each star. */
function link(a: Spot, b: Spot): Pixel[] {
  const out: Pixel[] = [];
  const steps = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  for (let i = 5; i < steps - 4; i += 2) {
    out.push({
      x: Math.round(a[0] + ((b[0] - a[0]) * i) / steps),
      y: Math.round(a[1] + ((b[1] - a[1]) * i) / steps),
      fill: 'var(--muted)',
    });
  }
  return out;
}

const lines = new Map<TrophySet, Pixel[]>();
function linesOf(set: TrophySet): Pixel[] {
  let got = lines.get(set);
  if (!got) {
    const spots = LAYOUT[set].map(([, spot]) => spot);
    got = flatten(spots.flatMap((spot, i) => (i === 0 ? [] : link(spots[i - 1] ?? spot, spot))));
    lines.set(set, got);
  }
  return got;
}

/** A little dust of faint stars behind each figure, the same every time (a fixed scatter per set). */
const dust = new Map<TrophySet, Pixel[]>();
function dustOf(set: TrophySet): Pixel[] {
  let got = dust.get(set);
  if (!got) {
    let seed = [...set].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
    const next = () => {
      seed = (seed * 1103515245 + 12345) >>> 0;
      return seed / 2 ** 32;
    };
    got = Array.from({ length: 12 }, (_, i) => ({
      x: Math.floor(next() * SKY_W),
      y: Math.floor(next() * SKY_H),
      fill: i % 5 === 0 ? ('var(--art-gold-hi)' as const) : ('var(--art-canopus)' as const),
      o: 0.08 + next() * 0.14,
    }));
    got = flatten(got);
    dust.set(set, got);
  }
  return got;
}

const STAR = {
  bronze: flatten(trophyStar('bronze')),
  silver: flatten(trophyStar('silver')),
  gold: flatten(trophyStar('gold')),
  platinum: flatten(trophyStar('platinum')),
};
const SOCKET = flatten(starSocket());
const RAYS = flatten(burstRays());

/**
 * One constellation: its stars joined by a dotted line. A lit star shows its tier and twinkles;
 * one not yet earned is a dim socket. When the platinum is lit, the line turns gold and the whole
 * figure glows. A star just earned (`fresh`) plays its star-burst once. Decorative: the list under
 * it says every trophy in words.
 */
export function ConstellationArt({
  set,
  trophies,
  fresh,
  scale = 3,
}: {
  set: TrophySet;
  trophies: readonly TrophyView[];
  fresh: ReadonlySet<string>;
  scale?: number;
}) {
  const s = wholeScale(scale);
  const byId = new Map(trophies.map((t) => [t.id, t]));
  const platinumLit = trophies.some((t) => t.tier === 'platinum' && t.earnedAt !== null);
  return (
    <svg
      className="sprite trophy-sky"
      data-set={set}
      data-lit={platinumLit || undefined}
      width={SKY_W * s}
      height={SKY_H * s}
      viewBox={`0 0 ${SKY_W} ${SKY_H}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <g data-part="dust">
        <Pixels pixels={dustOf(set)} />
      </g>
      <g data-part="line">
        <Pixels pixels={linesOf(set)} />
      </g>
      {LAYOUT[set].map(([id, [x, y]], i) => {
        const t = byId.get(id);
        const lit = t?.earnedAt !== null && t !== undefined;
        return (
          <g key={id} data-star={id} data-lit={lit || undefined} style={{ ['--twinkle-delay' as string]: `${i * 700}ms` }}>
            {lit && fresh.has(id) && (
              <g transform={`translate(${x - (BURST_FRAME - 1) / 2} ${y - (BURST_FRAME - 1) / 2})`}>
                <g data-part="burst">
                  <Pixels pixels={RAYS} />
                </g>
              </g>
            )}
            <g transform={`translate(${x - (STAR_FRAME - 1) / 2} ${y - (STAR_FRAME - 1) / 2})`}>
              <g data-part="twinkle">
                <Pixels pixels={lit && t ? STAR[t.tier] : SOCKET} />
              </g>
            </g>
          </g>
        );
      })}
    </svg>
  );
}
