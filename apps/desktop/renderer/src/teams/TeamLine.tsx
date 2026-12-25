import type { BotSummary } from '../bridge';
import type { TeamRoleDraft, TeamRoleView } from './model';
import { RoleMark } from './RoleMark';
import { stepsOf } from './teamDraft';

interface TeamLineProps {
  roles: readonly (Pick<TeamRoleView, 'id' | 'kind' | 'stage' | 'botId'> | TeamRoleDraft)[];
  bots: readonly BotSummary[];
  size?: number;
}

/**
 * A picture of a team in one small line: its steps in order, side by side roles above each other, the
 * sidekick apart at the end. A role that a bot plays is that bot's planet, any other the icon of its
 * work. The words stand beside it.
 */
export function TeamLine({ roles, bots, size = 34 }: TeamLineProps) {
  const steps = stepsOf(roles);
  const sidekick = roles.find((r) => r.stage === null);
  const mark = (r: (typeof roles)[number]) => <RoleMark key={r.id} kind={r.kind} color={bots.find((b) => b.id === r.botId)?.avatar ?? null} size={size} />;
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
