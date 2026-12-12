/**
 * Routines over the bridge (P5-F4, backend P5-B1). Checked and never throws, like rooms/api.ts.
 * Codes are main's (ROUTINE_LIMIT, SCHEDULE_NOT_UNDERSTOOD, SCHEDULE_OUT_OF_RANGE, NOT_FOUND,
 * BUSY, the budget and cap codes, ...) or UNAVAILABLE / BAD_RESPONSE.
 */
import {
  EVENT_NAME,
  EVENT_SOURCES,
  ROUTINE_CAP_MAX_USD,
  ROUTINE_CATCH_UP,
  ROUTINE_NAME_MAX,
  ROUTINE_PROMPT_MAX,
  ROUTINE_RUN_STATUSES,
  ROUTINE_THREAD_MODES,
  SCHEDULE_PREVIEW_RUNS,
  type BridgeChannel,
  type BridgeRequests,
  type EventSource,
  type MajarraBridge,
  type RoutineRunStatus,
  type RoutineSchedule,
  type RoutineSummary,
} from '../bridge';

export type RoutineResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 128;
const isNullableId = (v: unknown): v is string | null => v === null || isId(v);
const isTime = (v: unknown): v is string => typeof v === 'string' && v.length <= 64;
const isNullableTime = (v: unknown): v is string | null => v === null || isTime(v);

/** A schedule as main sends it; the strings are checked for shape only (main validated them). */
export function readSchedule(raw: unknown): RoutineSchedule | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'cron' && typeof raw.expr === 'string' && raw.expr.length <= 100) return { kind: 'cron', expr: raw.expr };
  if (raw.kind === 'interval' && Number.isInteger(raw.minutes)) return { kind: 'interval', minutes: raw.minutes as number };
  if (raw.kind === 'once' && typeof raw.at === 'string' && raw.at.length <= 64) return { kind: 'once', at: raw.at };
  if (
    raw.kind === 'event' &&
    typeof raw.source === 'string' &&
    (EVENT_SOURCES as readonly string[]).includes(raw.source) &&
    typeof raw.name === 'string' &&
    EVENT_NAME.test(raw.name)
  ) {
    return { kind: 'event', source: raw.source as EventSource, name: raw.name };
  }
  return null;
}

/** One routine as routineSchema in shared describes it, or null when the answer is off. */
export function readRoutine(raw: unknown): RoutineSummary | null {
  if (!isRecord(raw)) return null;
  const r = raw;
  const schedule = readSchedule(r.schedule);
  if (!isId(r.id) || !schedule) return null;
  if (typeof r.name !== 'string' || r.name === '' || r.name.length > ROUTINE_NAME_MAX) return null;
  if (!isNullableId(r.botId) || !isNullableId(r.roomId)) return null;
  if (typeof r.prompt !== 'string' || r.prompt.length > ROUTINE_PROMPT_MAX) return null;
  if (typeof r.timezone !== 'string' || r.timezone === '' || r.timezone.length > 64) return null;
  if (typeof r.enabled !== 'boolean') return null;
  const cap = r.capDaily;
  if (!(cap === null || (typeof cap === 'number' && Number.isFinite(cap) && cap >= 0 && cap <= ROUTINE_CAP_MAX_USD))) return null;
  if (!(ROUTINE_CATCH_UP as readonly unknown[]).includes(r.catchUp)) return null;
  if (!(ROUTINE_THREAD_MODES as readonly unknown[]).includes(r.threadMode)) return null;
  if (!isNullableId(r.threadId) || !isNullableTime(r.lastRunAt) || !isNullableTime(r.nextRunAt)) return null;
  if (!(r.lastStatus === null || (ROUTINE_RUN_STATUSES as readonly unknown[]).includes(r.lastStatus))) return null;
  if (!isTime(r.createdAt) || !isTime(r.updatedAt)) return null;
  return {
    id: r.id,
    name: r.name,
    botId: r.botId,
    roomId: r.roomId,
    prompt: r.prompt,
    schedule,
    timezone: r.timezone,
    enabled: r.enabled,
    capDaily: cap,
    catchUp: r.catchUp as RoutineSummary['catchUp'],
    threadMode: r.threadMode as RoutineSummary['threadMode'],
    threadId: r.threadId,
    lastRunAt: r.lastRunAt,
    lastStatus: r.lastStatus as RoutineRunStatus | null,
    nextRunAt: r.nextRunAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

async function call<C extends BridgeChannel, T>(
  bridge: MajarraBridge,
  channel: C,
  payload: BridgeRequests[C],
  read: (data: unknown) => T | null,
): Promise<RoutineResult<T>> {
  let answer: unknown;
  try {
    answer = await bridge.invoke(channel, payload);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const listRoutines = (bridge: MajarraBridge) =>
  call(bridge, 'routine.list', {}, (data) => {
    if (!isRecord(data) || !Array.isArray(data.routines)) return null;
    const routines = data.routines.map(readRoutine);
    return routines.some((r) => r === null) ? null : (routines as RoutineSummary[]);
  });

export const createRoutine = (bridge: MajarraBridge, input: BridgeRequests['routine.create']) =>
  call(bridge, 'routine.create', input, readRoutine);

export const updateRoutine = (bridge: MajarraBridge, patch: BridgeRequests['routine.update']) =>
  call(bridge, 'routine.update', patch, readRoutine);

export const deleteRoutine = (bridge: MajarraBridge, routineId: string) =>
  call(bridge, 'routine.delete', { routineId }, (data) => (isRecord(data) && data.deleted === true ? { deleted: true as const } : null));

export const runRoutineNow = (bridge: MajarraBridge, routineId: string) =>
  call(bridge, 'routine.runNow', { routineId }, (data) =>
    isRecord(data) && isId(data.threadId) && isId(data.runId) ? { threadId: data.threadId, runId: data.runId } : null,
  );

export interface ParsedSchedule {
  schedule: RoutineSchedule;
  echo: { ar: string; en: string };
  /** The next times main would fire it, ms, soonest first (at most SCHEDULE_PREVIEW_RUNS). */
  nextRuns: number[];
}

/** parseSchedule's and previewSchedule's answer: the schedule, its echo and its next times. */
function readReading(data: unknown): ParsedSchedule | null {
  if (!isRecord(data) || !isRecord(data.echo) || !Array.isArray(data.nextRuns)) return null;
  const schedule = readSchedule(data.schedule);
  const { ar, en } = data.echo;
  if (!schedule || typeof ar !== 'string' || typeof en !== 'string' || ar.length > 300 || en.length > 300) return null;
  if (data.nextRuns.length > SCHEDULE_PREVIEW_RUNS) return null;
  const nextRuns = data.nextRuns.map((at) => (isTime(at) ? Date.parse(at) : NaN));
  if (nextRuns.some((at) => !Number.isFinite(at))) return null;
  return { schedule, echo: { ar, en }, nextRuns };
}

export const parseSchedule = (bridge: MajarraBridge, input: BridgeRequests['routine.parseSchedule']) =>
  call(bridge, 'routine.parseSchedule', input, readReading);

export const previewSchedule = (bridge: MajarraBridge, input: BridgeRequests['routine.previewSchedule']) =>
  call(bridge, 'routine.previewSchedule', input, readReading);
