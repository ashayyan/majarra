import type { SeasonRewardId } from '../bridge';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import type { PlanetSkin } from '../planets/looks';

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

/** A reward as the season's list shows it: the badge, a planet wearing the skin, or the theme's sky. */
export function RewardArt({ id }: { id: SeasonRewardId }) {
  if (id.startsWith('badge_')) return <Badge id={id as BadgeId} size={24} />;
  if (id.startsWith('skin_')) return <Planet color="sky" skin={id as PlanetSkin} size={44} />;
  return (
    <svg className="trophy-theme" data-sky={id as ThemeId} viewBox="0 0 48 32" width={39} height={26} aria-hidden="true" focusable="false">
      <path d="M7 25h0M13 20h0M17 24h0M21 16h0M25 19h0M29 13h0M31 17h0M36 10h0M39 14h0M43 7h0M10 9h0M40 25h0" />
    </svg>
  );
}
