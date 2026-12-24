import type { BotSummary } from '../bridge';
import { Planet } from '../planets/Planet';
import type { TeamRoleDraft, TeamRoleView } from './model';
import { stepsOf } from './teamDraft';

interface TeamLineProps {
  roles: readonly (Pick<TeamRoleView, 'id' | 'stage' | 'botId'> | TeamRoleDraft)[];
  /** The bot the team works as. */
  botId: string | null;
  bots: readonly BotSummary[];
  size?: number;
}

/** A picture of a team in one small line: its steps in order, side by side roles above each other, the sidekick apart at the end. The words stand beside it. */
export function TeamLine({ roles, botId, bots, size = 34 }: TeamLineProps) {
  const steps = stepsOf(roles);
  const sidekick = roles.find((r) => r.stage === null);
  const planet = (r: (typeof roles)[number]) => <Planet key={r.id} color={(bots.find((b) => b.id === (r.botId ?? botId)) ?? bots[0])?.avatar ?? 'sky'} size={size} />;
  return (
    <span className="team-line" aria-hidden="true">
      {steps.map((step) => (
        <span key={step[0]?.id} className="team-line-step">
          {step.map(planet)}
        </span>
      ))}
      {sidekick && <span className="team-line-side">{planet(sidekick)}</span>}
    </span>
  );
}
