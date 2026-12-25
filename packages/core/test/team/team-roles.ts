import type { TeamDraft, TeamRole } from '@majarra/shared';

/** A role for a test; `draftOf` gives it the id and step it leaves out. */
export const role = (over: Partial<TeamRole> = {}): TeamRole => {
  const kind = over.kind ?? 'planner';
  return {
    id: '',
    kind,
    label: `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`,
    part: null,
    botId: null,
    engine: 'openai',
    model: 'gpt-x',
    effort: 'high',
    stage: kind === 'sidekick' ? null : -1,
    reviews: null,
    backups: [],
    capUsd: null,
    minutes: null,
    ...over,
  };
};

/** Roles one after the other unless they name their step, with an id of their own. */
export const rolesOf = (roles: readonly TeamRole[]): TeamRole[] =>
  roles.map((r, i) => ({ ...r, id: r.id === '' ? `r${String(i + 1)}` : r.id, stage: r.stage === -1 ? i : r.stage }));

export const draftOf = (botId: string, name: string, roles: readonly TeamRole[], over: Partial<TeamDraft> = {}): TeamDraft => ({
  name,
  botId,
  style: 'work',
  quick: false,
  asks: 10,
  roles: rolesOf(roles),
  ...over,
});
