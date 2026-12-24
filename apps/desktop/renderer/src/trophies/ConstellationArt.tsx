import type { TrophySet, TrophyView } from '../bridge';
import { LAYOUT, SKY_H, SKY_W } from './model';
import { RAYS, STAR } from './RewardArt';

/** How wide a star is on the sky's own grid. */
const STAR_W = 6.5;

/** A little dust of faint stars behind each figure, the same every time (a fixed scatter per set). */
function dustOf(set: TrophySet): string {
  let seed = [...set].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
  const next = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed / 2 ** 32;
  };
  return Array.from({ length: 22 }, () => `M${(next() * SKY_W).toFixed(1)} ${(next() * SKY_H).toFixed(1)}h0`).join('');
}

/**
 * One constellation: its stars joined by a dotted line. A lit star shows its tier and twinkles; one
 * not yet earned is an outline. When the platinum is lit, the whole figure's line brightens. A star
 * just earned (`fresh`) plays its star-burst once. Decorative: the list under it says every trophy
 * in words.
 */
export function ConstellationArt({ set, trophies, fresh }: { set: TrophySet; trophies: readonly TrophyView[]; fresh: ReadonlySet<string> }) {
  const byId = new Map(trophies.map((t) => [t.id, t]));
  const platinumLit = trophies.some((t) => t.tier === 'platinum' && t.earnedAt !== null);
  const line = LAYOUT[set].map(([, [x, y]], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join('');
  const scale = STAR_W / 18;
  return (
    <svg
      className="trophy-sky"
      data-set={set}
      data-lit={platinumLit || undefined}
      viewBox={`0 0 ${SKY_W} ${SKY_H}`}
      width={SKY_W * 3}
      height={SKY_H * 3}
      aria-hidden="true"
      focusable="false"
    >
      <path data-part="dust" d={dustOf(set)} />
      <path data-part="line" d={line} />
      {LAYOUT[set].map(([id, [x, y]], i) => {
        const t = byId.get(id);
        const lit = t !== undefined && t.earnedAt !== null;
        return (
          <g
            key={id}
            data-star={id}
            data-tier={t?.tier}
            data-lit={lit || undefined}
            transform={`translate(${x - STAR_W / 2} ${y - STAR_W / 2}) scale(${scale})`}
            style={{ ['--twinkle-delay' as string]: `${i * 700}ms` }}
          >
            {lit && fresh.has(id) && <path data-part="burst" d={RAYS} />}
            <path data-part="star" d={STAR} />
          </g>
        );
      })}
    </svg>
  );
}
