import type { TeamRole, TeamRoleKind } from '@majarra/shared';

/** What each kind of role is told it does, in the words the bot reads. */
const ROLE_PART: Readonly<Record<TeamRoleKind, string>> = {
  planner: 'Turn the goal into a short, clear plan of steps for the next role. Do not do the work yourself.',
  builder: 'Do the work the plan asks for and give the whole result, not a summary.',
  executor: 'Carry out the plan step by step with the tools you have, and say what you did and how you checked it.',
  reviewer: 'Check the work against the goal and the plan: what is wrong, missing or unsafe.',
  researcher: 'Find and check the facts the work needs, and say where each one comes from.',
  merger: 'Read the answers you were given, keep what is right in each, and give one answer.',
  sidekick: 'Answer the short question you were asked, quickly and in few words.',
  custom: 'Do the part your role name says, and hand on what the next role needs.',
};

/** What a role does: the person's own words, else what its kind says. */
export const rolePart = (role: Pick<TeamRole, 'kind' | 'part'>): string => role.part ?? ROLE_PART[role.kind];
