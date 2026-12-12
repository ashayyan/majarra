/**
 * P3-B12: "Your plans" on the usage screen: each subscription engine's plan as its tool last
 * reported it (usage.plans). Never a live reading; never an account or a message.
 */
import type { MajarraBridge } from '../bridge';

export const PLAN_ENGINE_IDS = Object.freeze(['claude', 'codex', 'copilot'] as const);
export type PlanEngineId = (typeof PLAN_ENGINE_IDS)[number];

/** Same shape as UsagePlan in @majarra/shared (times in ms since 1970). */
export interface UsagePlanView {
  engine: PlanEngineId;
  usedPercent: number | null;
  windowMins: number | null;
  resetsAt: number | null;
  reportedAt: number | null;
  limitedAt: number | null;
  limitedUntil: number | null;
  /** Core counts the plan as out of room now. */
  full: boolean;
}

/** What one plan's line says. */
export type PlanLine =
  | { kind: 'full'; at: number; until: number | null }
  | { kind: 'window'; percent: number; window: 'fiveHour' | 'week' | 'other'; resets: number }
  | { kind: 'quiet' };

const KEYS = ['engine', 'usedPercent', 'windowMins', 'resetsAt', 'reportedAt', 'limitedAt', 'limitedUntil', 'full'] as const;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInstant = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0);

/** One usage.plans row exactly as main sends it; anything else is null. */
export function readUsagePlan(raw: unknown): UsagePlanView | null {
  if (!isRecord(raw) || Object.keys(raw).length !== KEYS.length || !KEYS.every((k) => k in raw)) return null;
  const { engine, usedPercent, windowMins, resetsAt, reportedAt, limitedAt, limitedUntil, full } = raw;
  if (typeof engine !== 'string' || !(PLAN_ENGINE_IDS as readonly string[]).includes(engine)) return null;
  if (usedPercent !== null && !(typeof usedPercent === 'number' && Number.isFinite(usedPercent) && usedPercent >= 0 && usedPercent <= 1000)) return null;
  if (windowMins !== null && !(typeof windowMins === 'number' && Number.isInteger(windowMins) && windowMins > 0)) return null;
  if (!isInstant(resetsAt) || !isInstant(reportedAt) || !isInstant(limitedAt) || !isInstant(limitedUntil)) return null;
  if (typeof full !== 'boolean') return null;
  return { engine: engine as PlanEngineId, usedPercent, windowMins, resetsAt, reportedAt, limitedAt, limitedUntil, full };
}

/**
 * The line for a plan: out of room now (with when it has room again, if the tool said); else the
 * window it last reported while that window has not reset; else nothing seen lately.
 */
export function planLine(p: UsagePlanView, now: number): PlanLine {
  if (p.full && p.limitedAt !== null) return { kind: 'full', at: p.limitedAt, until: p.limitedUntil };
  if (p.usedPercent !== null && p.resetsAt !== null && p.resetsAt > now) {
    const window = p.windowMins === 300 ? 'fiveHour' : p.windowMins === 10_080 ? 'week' : 'other';
    return { kind: 'window', percent: Math.min(100, Math.round(p.usedPercent)), window, resets: p.resetsAt };
  }
  return { kind: 'quiet' };
}

/** usage.plans; null when main has no usable answer. */
export async function fetchPlans(bridge: MajarraBridge): Promise<UsagePlanView[] | null> {
  let answer: unknown;
  try {
    answer = await bridge.invoke('usage.plans', {});
  } catch {
    return null;
  }
  if (!isRecord(answer) || answer.ok !== true || !isRecord(answer.data) || !Array.isArray(answer.data.plans)) return null;
  const plans = (answer.data.plans as unknown[]).map(readUsagePlan);
  return plans.some((p) => p === null) ? null : (plans as UsagePlanView[]);
}
