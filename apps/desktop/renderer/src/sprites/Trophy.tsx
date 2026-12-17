import { flatten, type Pixel, type PlanetColor } from './art';
import { Pixels, wholeScale } from './Pixels';
import { Planet } from './Planet';
import {
  BADGE_FRAME,
  badgeArt,
  BURST_FRAME,
  burstRays,
  STAR_FRAME,
  starSocket,
  themeSwatch,
  trophyStar,
  type BadgeArt,
  type SkinArt,
  type StarTier,
  type ThemeArt,
} from './trophyArt';

const cache = new Map<string, Pixel[]>();
const memo = (key: string, make: () => Pixel[]) => {
  let got = cache.get(key);
  if (!got) {
    got = flatten(make());
    cache.set(key, got);
  }
  return got;
};

export interface TrophyStarProps {
  tier: StarTier;
  /** Earned: the star in its tier's colours; else a dim socket. */
  lit: boolean;
  scale?: number;
  /** Play the one star-burst (only just earned and not yet seen). */
  burst?: boolean;
  className?: string;
}

/** One trophy as a pixel star. Decorative: the row beside it says the trophy in words. */
export function TrophyStar({ tier, lit, scale = 2, burst = false, className }: TrophyStarProps) {
  const s = wholeScale(scale);
  const pad = (BURST_FRAME - STAR_FRAME) / 2;
  return (
    <svg
      className={['sprite', 'trophy-star', className ?? ''].filter(Boolean).join(' ')}
      data-tier={tier}
      data-lit={lit || undefined}
      data-burst={(lit && burst) || undefined}
      width={BURST_FRAME * s}
      height={BURST_FRAME * s}
      viewBox={`0 0 ${BURST_FRAME} ${BURST_FRAME}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      {lit && burst && (
        <g data-part="burst">
          <Pixels pixels={memo('burst', burstRays)} />
        </g>
      )}
      <g transform={`translate(${pad} ${pad})`}>
        <g data-part="star">
          <Pixels pixels={lit ? memo(`star:${tier}`, () => trophyStar(tier)) : memo('socket', starSocket)} />
        </g>
      </g>
    </svg>
  );
}

export type RewardArtId = BadgeArt | SkinArt | ThemeArt;

/** A badge worn beside a bot's planet. Decorative. */
export function Badge({ id, scale = 2, className }: { id: BadgeArt; scale?: number; className?: string }) {
  const s = wholeScale(scale);
  return (
    <svg
      className={['sprite', 'trophy-badge', className ?? ''].filter(Boolean).join(' ')}
      data-badge={id}
      width={BADGE_FRAME * s}
      height={BADGE_FRAME * s}
      viewBox={`0 0 ${BADGE_FRAME} ${BADGE_FRAME}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <Pixels pixels={memo(`badge:${id}`, () => badgeArt(id))} />
    </svg>
  );
}

/** A reward as the season track shows it: the badge, a planet wearing the skin, or the theme's sky. */
export function RewardArt({ id, scale = 2, color = 'sky' }: { id: RewardArtId; scale?: number; color?: PlanetColor }) {
  const s = wholeScale(scale);
  if (id.startsWith('badge_')) return <Badge id={id as BadgeArt} scale={s + 1} />;
  if (id.startsWith('skin_')) return <Planet color={color} skin={id as SkinArt} scale={2} />;
  return (
    <svg
      className="sprite trophy-theme"
      data-theme-art={id}
      width={12 * (s + 1)}
      height={8 * (s + 1)}
      viewBox="0 0 12 8"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <Pixels pixels={memo(`theme:${id}`, () => themeSwatch(id as ThemeArt))} />
    </svg>
  );
}
