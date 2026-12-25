import type { BotSummary } from '../bridge';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import type { TeamRoleDraft, TeamRoleKind, TeamRoleView } from './model';
import { stepsOf } from './teamDraft';

interface TeamLineProps {
  roles: readonly (Pick<TeamRoleView, 'id' | 'kind' | 'stage' | 'botId'> | TeamRoleDraft)[];
  bots: readonly BotSummary[];
  size?: number;
}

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

/**
 * A picture of a team in one small line: its steps in order, side by side roles above each other, the
 * sidekick apart at the end. A role that a bot plays is that bot's planet, any other the icon of its
 * work. The words stand beside it.
 */
export function TeamLine({ roles, bots, size = 34 }: TeamLineProps) {
  const steps = stepsOf(roles);
  const sidekick = roles.find((r) => r.stage === null);
  const mark = (r: (typeof roles)[number]) => {
    const bot = bots.find((b) => b.id === r.botId);
    if (bot) return <Planet key={r.id} color={bot.avatar} size={size} />;
    return (
      <span key={r.id} className="team-line-role">
        <LineIcon name={KIND_ICON[r.kind]} size={16} />
      </span>
    );
  };
  return (
    <span className="team-line" aria-hidden="true">
      {steps.map((step) => (
        <span key={step[0]?.id} className="team-line-step">
          {step.map(mark)}
        </span>
      ))}
      {sidekick && <span className="team-line-side">{mark(sidekick)}</span>}
    </span>
  );
}
