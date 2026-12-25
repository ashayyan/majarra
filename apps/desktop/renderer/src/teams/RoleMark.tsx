import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import type { PlanetState } from '../planets/engine';
import type { PlanetColor } from '../planets/looks';
import { WorkMark, type WorkState } from '../states/WorkMark';
import type { TeamRoleKind } from './model';

const KIND_ICON: Readonly<Record<TeamRoleKind, LineIconName>> = {
  planner: 'plan',
  builder: 'edit',
  executor: 'play',
  reviewer: 'eye',
  researcher: 'search',
  merger: 'branch',
  sidekick: 'help',
  custom: 'person',
};

const AT_WORK: Partial<Record<PlanetState, WorkState>> = { thinking: 'working', waiting: 'waiting' };

interface RoleMarkProps {
  kind: TeamRoleKind;
  /** The colour of the bot that plays this role; null when no bot of its own does. */
  color: PlanetColor | null;
  size: number;
  /** How the role stands, and what that is called. Without it the mark is decoration. */
  now?: { readonly state: PlanetState; readonly label: string } | undefined;
}

/** A role in a picture: the planet of the bot that plays it, or the icon of its work when none does. */
export function RoleMark({ kind, color, size, now }: RoleMarkProps) {
  if (color !== null) return now ? <Planet color={color} size={size} state={now.state} label={now.label} /> : <Planet color={color} size={size} />;
  const work = now && AT_WORK[now.state];
  return (
    <span className="role-mark" style={{ inlineSize: size, blockSize: size }} {...(now ? { role: 'img', 'aria-label': now.label } : { 'aria-hidden': true })}>
      <LineIcon name={KIND_ICON[kind]} size={Math.max(12, Math.round(size * 0.42))} />
      {work && <WorkMark state={work} size={size >= 40 ? 16 : 12} />}
    </span>
  );
}
