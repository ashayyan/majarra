import type { CSSProperties } from 'react';
import { BOT_AVATARS } from '../bridge';
import { PLANET_LOOKS } from '../planets/looks';
import type { TeamRoleKind } from './model';

/**
 * The team as a small sky: a sun in the middle and one planet per role on its own ring, each
 * turning at its own pace (STYLE §5: alive at rest). The turning is in styles/motion.css, so under
 * reduced motion (OS or in-app) every planet rests where it starts. Decoration only: the roles are
 * named in the rows beside it.
 */
export function TeamOrbit({ roles, busy }: { roles: readonly TeamRoleKind[]; busy: boolean }) {
  return (
    <span className="team-orbit" aria-hidden="true" data-busy={busy || undefined}>
      <span className="team-orbit-sun" />
      {roles.map((kind, i) => (
        <span
          key={i}
          className="team-orbit-arm"
          data-kind={kind}
          style={
            {
              '--start': `${String(Math.round((360 / roles.length) * i))}deg`,
              '--reach': `${String(22 + i * 9)}px`,
              '--period': `${String(9 + i * 4)}s`,
              '--color': PLANET_LOOKS[BOT_AVATARS[i % BOT_AVATARS.length] ?? 'sky'].hue,
            } as CSSProperties
          }
        >
          <span className="team-orbit-planet" />
        </span>
      ))}
    </span>
  );
}
