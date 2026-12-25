import { useEffect, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { checkDraft, type RoleProblemCode, type RoleRefusal } from './api';
import { TEAM_ROLES_MAX } from './teamDraft';
import { type TeamDraft, type TeamRoleView } from './model';
import { pickKey } from './roleWords';

/** How long the check and the estimate wait after the last change before they ask main. */
export const ASK_DELAY_MS = 300;

export interface TeamChecks {
  /** The roles that may not work at all. */
  here: readonly RoleRefusal[];
  /** The roles that may not work with nobody there. */
  away: readonly RoleRefusal[];
  /** The backups that may not be used, by engine and model. */
  backups: ReadonlyMap<string, RoleProblemCode>;
}
export const NO_REFUSALS: TeamChecks = Object.freeze({ here: [], away: [], backups: new Map<string, RoleProblemCode>() });

/** Asks main which roles of a draft may work, with the person there and without. The backups are asked about as roles of their own. */
export async function readTeamChecks(bridge: MajarraBridge, draft: TeamDraft, roles: TeamRoleView[]): Promise<TeamChecks> {
  const spare = [...new Map(roles.flatMap((r) => r.backups).map((b) => [pickKey(b), b])).values()].slice(0, TEAM_ROLES_MAX);
  const asked = spare.map((b, i): TeamRoleView => ({ id: `r${String(i)}`, kind: 'custom', label: String(i), part: null, botId: null, ...b, effort: null, stage: i, reviews: null, backups: [], capUsd: null, minutes: null }));
  const [here, away, backups] = await Promise.all([checkDraft(bridge, draft, roles, false), checkDraft(bridge, draft, roles, true), asked.length > 0 ? checkDraft(bridge, draft, asked, false) : null]);
  return {
    here: here.ok ? here.value : [],
    away: away.ok ? away.value : [],
    backups: new Map(backups?.ok ? backups.value.flatMap(({ roleId, code }) => {
      const b = spare[Number(roleId.slice(1))];
      return b ? [[pickKey(b), code] as const] : [];
    }) : []),
  };
}

/** The same, a moment after each change. `roles` is null while the draft has something to put right. */
export function useTeamCheck(bridge: MajarraBridge, draft: TeamDraft, roles: TeamRoleView[] | null): TeamChecks {
  const [checks, setChecks] = useState(NO_REFUSALS);
  const key = JSON.stringify(roles);
  useEffect(() => {
    if (roles === null) return;
    let live = true;
    const timer = setTimeout(() => {
      void readTeamChecks(bridge, draft, roles).then((now) => {
        if (live) setChecks(now);
      });
    }, ASK_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands for roles, all a check looks at
  }, [bridge, key]);
  return checks;
}
