import type { SeasonRewardId, TrophyView } from '../bridge';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import type { PlanetSkin } from '../planets/looks';

/** A star as a path 18 wide, its points rounded by the stroke; TrophyStar and the constellations share it. */
export const STAR = 'M9 2.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L9 12.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z';

/** The rays of a star that was only just earned. */
export const RAYS = Array.from({ length: 8 }, (_, i) => {
  const [x, y] = [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)];
  return `M${(9 + x * 9.5).toFixed(1)} ${(9 + y * 9.5).toFixed(1)}L${(9 + x * 13).toFixed(1)} ${(9 + y * 13).toFixed(1)}`;
}).join('');

export interface TrophyStarProps {
  tier: TrophyView['tier'];
  /** Earned: the star in its tier's colour; else its outline. */
  lit: boolean;
  size?: number;
  /** Play the one star-burst (only just earned and not yet seen). */
  burst?: boolean;
  className?: string;
}

/** One trophy as a star. Decorative: the row beside it says the trophy in words. */
export function TrophyStar({ tier, lit, size = 24, burst = false, className }: TrophyStarProps) {
  return (
    <svg
      className={className ? `trophy-star ${className}` : 'trophy-star'}
      data-tier={tier}
      data-lit={lit || undefined}
      data-burst={(lit && burst) || undefined}
      viewBox="0 0 18 18"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      {lit && burst && <path data-part="burst" d={RAYS} />}
      <path data-part="star" d={STAR} />
    </svg>
  );
}

export type BadgeId = Extract<SeasonRewardId, `badge_${string}`>;
type ThemeId = Extract<SeasonRewardId, `theme_${string}`>;

const BADGE: Readonly<Record<BadgeId, LineIconName>> = {
  badge_comet: 'comet',
  badge_palm: 'palm',
  badge_lantern: 'lantern',
  badge_falcon: 'falcon',
};

/** A badge worn beside a bot's planet. Decorative. */
export function Badge({ id, size = 20, className }: { id: BadgeId; size?: number; className?: string }) {
  return (
    <span className={className ? `trophy-badge ${className}` : 'trophy-badge'} data-badge={id} aria-hidden="true">
      <LineIcon name={BADGE[id]} size={size} />
    </span>
  );
}

/** A reward as the season track shows it: the badge, a planet wearing the skin, or the theme's sky. */
export function RewardArt({ id }: { id: SeasonRewardId }) {
  if (id.startsWith('badge_')) return <Badge id={id as BadgeId} size={28} />;
  if (id.startsWith('skin_')) return <Planet color="sky" skin={id as PlanetSkin} size={56} />;
  return (
    <svg className="trophy-theme" data-sky={id as ThemeId} viewBox="0 0 48 32" width={48} height={32} aria-hidden="true" focusable="false">
      <path d="M7 25h0M13 20h0M17 24h0M21 16h0M25 19h0M29 13h0M31 17h0M36 10h0M39 14h0M43 7h0M10 9h0M40 25h0" />
    </svg>
  );
}
