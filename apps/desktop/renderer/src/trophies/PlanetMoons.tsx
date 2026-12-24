import type { TrophySet, TrophyView } from '../bridge';
import { Planet } from '../planets/Planet';
import type { PlanetColor } from '../planets/looks';
import { moonsOf, planetOf } from './model';

const SET_COLOR: Readonly<Record<TrophySet, PlanetColor>> = { caravan: 'ember', pleiades: 'sky', loom: 'violet', well: 'oasis' };

/** The orbit, in the art's own units. */
const W = 136;
const H = 92;
const RX = 60;
const RY = 20;
const TILT = -14;

/** Where the moons sit, in degrees, the near side of the orbit being 0 to 180: the planet never hides one. */
const SPOTS: Readonly<Record<number, readonly number[]>> = { 3: [172, 68, -10], 4: [176, 118, 56, -12] };
const MOON_R: Readonly<Record<TrophyView['tier'], number>> = { bronze: 4, silver: 5, gold: 6, platinum: 6 };

/** One moon: an outline until it is earned, then full. Its size is its worth. A new one sends out one ring. */
export function Moon({ tier, lit, burst = false, size = 18 }: { tier: TrophyView['tier']; lit: boolean; burst?: boolean; size?: number }) {
  return (
    <svg
      className="trophy-moon"
      data-tier={tier}
      data-lit={lit || undefined}
      viewBox="0 0 18 18"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      {lit && burst && <circle data-part="burst" cx="9" cy="9" r={MOON_R[tier]} />}
      <circle data-part="moon" cx="9" cy="9" r={MOON_R[tier]} />
    </svg>
  );
}

/**
 * One planet and the moons around it: a moon a trophy, and the planet itself for having them all.
 * It stays in the dark until then. Decorative: the list says every one in words.
 */
export function PlanetMoons({ set, trophies, fresh }: { set: TrophySet; trophies: readonly TrophyView[]; fresh: ReadonlySet<string> }) {
  const moons = moonsOf(trophies, set);
  const spots = SPOTS[moons.length] ?? moons.map((_, i) => 176 - (i * 188) / Math.max(1, moons.length - 1));
  const turn = `translate(${W / 2} ${H / 2}) rotate(${TILT})`;
  return (
    <span className="trophy-planet-art" data-set={set} data-lit={planetOf(trophies, set)?.earnedAt != null || undefined} aria-hidden="true">
      <Planet color={SET_COLOR[set]} size={84} id={`trophy-${set}`} />
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} focusable="false">
        <g transform={turn}>
          <path data-part="orbit" d={`M${-RX} 0A${RX} ${RY} 0 0 0 ${RX} 0`} />
          {moons.map((moon, i) => {
            const at = ((spots[i] ?? 0) * Math.PI) / 180;
            const lit = moon.earnedAt !== null;
            const spot = { cx: (Math.cos(at) * RX).toFixed(1), cy: (Math.sin(at) * RY).toFixed(1), r: MOON_R[moon.tier] };
            return (
              <g key={moon.id} data-moon={moon.id} data-lit={lit || undefined}>
                {lit && fresh.has(moon.id) && <circle data-part="burst" {...spot} />}
                <circle data-part="moon" {...spot} />
              </g>
            );
          })}
        </g>
      </svg>
    </span>
  );
}
