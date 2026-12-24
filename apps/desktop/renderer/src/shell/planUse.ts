import { useEffect, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { budgetUse, type TodayUsage } from '../galaxy/model';
import { fetchPlans, planLine, type PlanEngineId, type UsagePlanView } from '../usage/plans';

/** The limit the sidebar shows: the plan, or the daily cap, that is most used up. Never an amount of money. */
export type PlanUse =
  | { kind: 'plan'; engine: PlanEngineId; percent: number; full: boolean; resetsAt: number | null }
  | { kind: 'cap'; percent: number; full: boolean; resetsAt: null };

/** A plan with nothing left comes first, then the most used one. Null: nothing has reported yet. */
export function planInUse(plans: readonly UsagePlanView[], today: TodayUsage, now: number): PlanUse | null {
  const uses = plans.flatMap((p): PlanUse[] => {
    const line = planLine(p, now);
    if (line.kind === 'full') return [{ kind: 'plan', engine: p.engine, percent: 100, full: true, resetsAt: line.until }];
    if (line.kind === 'window') return [{ kind: 'plan', engine: p.engine, percent: line.percent, full: line.percent >= 100, resetsAt: line.resets }];
    return [];
  });
  const cap = budgetUse(today);
  if (cap) uses.push({ kind: 'cap', percent: cap.percent, full: cap.percent >= 100, resetsAt: null });
  return uses.reduce<PlanUse | null>((top, use) => (!top || Number(use.full) > Number(top.full) || (use.full === top.full && use.percent > top.percent) ? use : top), null);
}

const NONE: readonly UsagePlanView[] = [];

/** The plans as their tools last reported them, read again whenever today's usage moves. */
export function usePlans(bridge: MajarraBridge | null, today: TodayUsage): readonly UsagePlanView[] {
  const [plans, setPlans] = useState(NONE);
  useEffect(() => {
    if (!bridge) return undefined;
    let live = true;
    void fetchPlans(bridge).then((next) => {
      if (live && next) setPlans(next);
    });
    return () => {
      live = false;
    };
  }, [bridge, today]);
  return bridge ? plans : NONE;
}
