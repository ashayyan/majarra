import type { TEAM_ROLE_PROBLEMS, TeamRole, TeamRoleProblem } from '@majarra/shared';
import { checkEngineUse, enginePolicy, holdsAccess } from '../engines/engine-policy.js';

/**
 * Which roles of a team may work. The terms row of each engine is the only source: a role that may
 * not work gets its reason and the first of its own backups that may, and nothing else is ever
 * offered in its place.
 */

export type RoleProblemCode = (typeof TEAM_ROLE_PROBLEMS)[number];
type EnginePick = { readonly engine: string; readonly model: string | null };
/** `unattended`: the run may work with nobody there. */
export interface TeamUse {
  readonly unattended: boolean;
}

/** Why an engine and model may not be used, or null. */
export function pickProblem(pick: EnginePick, use: TeamUse): RoleProblemCode | null {
  const refused = checkEngineUse(pick.engine, { unattended: use.unattended, model: pick.model });
  if (refused === 'ENGINE_UNKNOWN') return 'ENGINE_TERMS_NOT_CHECKED';
  if (refused !== null) return refused;
  return pick.model !== null && enginePolicy(pick.engine)?.modelChoice === 'none' ? 'ENGINE_MODEL_NOT_SELECTABLE' : null;
}

/** Each role that may not work as it is picked, in the team's order. */
export function checkTeam(roles: readonly TeamRole[], use: TeamUse): TeamRoleProblem[] {
  return roles.flatMap((role) => {
    const code = pickProblem(role, use);
    if (code === null) return [];
    const backup = role.backups.findIndex((b) => pickProblem(b, use) === null);
    return [{ roleId: role.id, code, backup: backup === -1 ? null : backup }];
  });
}

type RoleEngines = Pick<TeamRole, 'engine' | 'model' | 'effort' | 'backups'>;

/** What a role runs on, and what may still take over from it. */
export interface RolePick extends RoleEngines {
  /** Why it is not the role's own pick; null when it is. */
  readonly code: RoleProblemCode | null;
}

/** The role's own pick when it may work, else its first backup that may; null when none may. A backup has no effort of its own. */
export function allowedPick(role: RoleEngines, use: TeamUse): RolePick | null {
  const backups = role.backups.filter((b) => pickProblem(b, use) === null);
  const code = pickProblem(role, use);
  if (code === null) return { engine: role.engine, model: role.model, effort: role.effort, backups, code };
  const [first, ...rest] = backups;
  return first === undefined ? null : { engine: first.engine, model: first.model, effort: null, backups: rest, code };
}

/** For a turn that only reads: the first engine Majarra can hold to that, and the backups it can too. Null with none. */
export function readingPick(role: RoleEngines): RoleEngines | null {
  const backups = role.backups.filter((b) => holdsAccess(b.engine));
  if (holdsAccess(role.engine)) return { engine: role.engine, model: role.model, effort: role.effort, backups };
  const [first, ...rest] = backups;
  return first === undefined ? null : { engine: first.engine, model: first.model, effort: null, backups: rest };
}

/** The role that plans for a team: its first planner, else its first role. A sidekick is in no step and never plans. */
export function planningRole(roles: readonly TeamRole[]): TeamRole | null {
  const inOrder = roles.filter((r) => r.stage !== null).sort((a, b) => (a.stage ?? 0) - (b.stage ?? 0));
  return inOrder.find((r) => r.kind === 'planner') ?? inOrder[0] ?? null;
}

/** What plans and side questions of a team's chat run on while the person is there; null when nothing it has can be held to reading. */
export function planningPick(roles: readonly TeamRole[]): RolePick | null {
  const role = planningRole(roles);
  const reading = role === null ? null : readingPick(role);
  return reading === null ? null : allowedPick(reading, { unattended: false });
}
