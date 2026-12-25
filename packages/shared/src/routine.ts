import { z } from 'zod';
import { secretOk } from './paste.js';
import { isCronExpression } from './cron.js';

/**
 * Routines (P5-B1, PLAN §1 step 6): a prompt sent to a bot or a room on a schedule, through the
 * orchestrator exactly like a person's message (bot budget, room cap, approval level, audit and
 * redaction all apply), plus the routine's own daily cap (P2-B7 scope 'routine').
 *
 * Main is the only judge of a schedule: the renderer shows what parseSchedule / previewSchedule
 * answer (the echo and the next times) and keeps no cron grammar or next-run rules of its own.
 *
 * The PC must be on and awake, with Majarra running, for a routine to fire: there is no OS task
 * scheduler yet. A run missed while the app was closed or the PC asleep is caught up once
 * (`catchUp: 'run_once'`) or skipped (`'skip'`), never in a burst.
 */

export const ROUTINE_NAME_MAX = 60;
export const ROUTINE_PROMPT_MAX = 8000;
/** Most routines one bot, or one room, runs (P12-S5). */
export const MAX_ROUTINES_PER_TARGET = 50;
/** Most routines one install keeps: 50 for each bot the install can have. */
export const MAX_ROUTINES = 400;
/** Shortest interval, in minutes: a routine is not a polling loop. */
export const ROUTINE_INTERVAL_MIN_MINUTES = 5;
/** Longest interval, in minutes (31 days). */
export const ROUTINE_INTERVAL_MAX_MINUTES = 31 * 24 * 60;
/** Highest daily cap a routine may have, in US dollars (as a bot's daily budget). */
export const ROUTINE_CAP_MAX_USD = 1000;
/** Longest sentence routine.parseSchedule reads. */
export const SCHEDULE_TEXT_MAX = 200;
/** How many upcoming times routine.parseSchedule and routine.previewSchedule tell. */
export const SCHEDULE_PREVIEW_RUNS = 3;

/** What happens to a run missed while the app was closed or the PC asleep: one catch-up run, or none. */
export const ROUTINE_CATCH_UP = ['skip', 'run_once'] as const;
export type RoutineCatchUp = (typeof ROUTINE_CATCH_UP)[number];

/** Each firing reuses the routine's thread ('same'), or opens a new one ('new'). */
export const ROUTINE_THREAD_MODES = ['same', 'new'] as const;
export type RoutineThreadMode = (typeof ROUTINE_THREAD_MODES)[number];

/**
 * Which days "every workday" means. 'sun_thu': the Gulf week (Saudi Arabia, the UAE, Qatar,
 * Kuwait, Bahrain, Oman: weekend Friday and Saturday). 'mon_fri': weekend Saturday and Sunday.
 */
export const WORK_WEEKS = ['sun_thu', 'mon_fri'] as const;
export type WorkWeek = (typeof WORK_WEEKS)[number];

/** What started a routine's run: its schedule, a catch-up after a missed time, Run now, or an event (P12-S6). */
export const ROUTINE_TRIGGERS = ['schedule', 'catch_up', 'manual', 'event'] as const;
export type RoutineTrigger = (typeof ROUTINE_TRIGGERS)[number];

/**
 * How a firing went. running: its run started. done / error / cancelled: the run's outcome
 * (cancelled includes the kill switch and a cap stop). refused: a budget or cap was already
 * reached, nothing ran. skipped: the routine's previous run or another reply was still running, or
 * its bot or room is gone. missed: a time passed while the app was closed or asleep and catchUp is 'skip'.
 */
export const ROUTINE_RUN_STATUSES = ['running', 'done', 'error', 'cancelled', 'refused', 'skipped', 'missed'] as const;
export type RoutineRunStatus = (typeof ROUTINE_RUN_STATUSES)[number];

/**
 * P12-S6: where an event that starts a routine comes from. `webhook` is any local tool posting to
 * Majarra; the others are those services' own webhooks, each checked by its signature.
 */
export const EVENT_SOURCES = ['webhook', 'github', 'slack', 'teams', 'linear', 'sentry', 'pagerduty', 'gmail'] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];
/** An event's name: lower-case letters, digits and dashes, as in its address. */
export const EVENT_NAME = /^[a-z][a-z0-9-]{0,39}$/;
/** The most of an event's text a routine's bot reads, quoted as outside data. */
export const EVENT_TEXT_MAX = 4000;

/** An IANA time zone this runtime knows (e.g. Asia/Riyadh). */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const timeZoneSchema = z.string().refine(isTimeZone, { message: 'Unknown time zone' });

/**
 * When a routine fires. cron: 5 fields, read in the routine's time zone (DST-safe: a time the
 * clocks skip runs right after the jump, a time they repeat runs once). interval: every N minutes
 * of real time from the last scheduled time. once: a single instant (ISO 8601 with offset).
 */
export const scheduleSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('cron'), expr: z.string().max(100).refine(isCronExpression, { message: 'Invalid cron expression' }) }),
  z.strictObject({
    kind: z.literal('interval'),
    minutes: z.int().min(ROUTINE_INTERVAL_MIN_MINUTES).max(ROUTINE_INTERVAL_MAX_MINUTES),
  }),
  z.strictObject({ kind: z.literal('once'), at: z.iso.datetime({ offset: true }) }),
  /** P12-S6: no clock time; the routine runs each time this event comes in. */
  z.strictObject({ kind: z.literal('event'), source: z.enum(EVENT_SOURCES), name: z.string().regex(EVENT_NAME) }),
]);
export type Schedule = z.output<typeof scheduleSchema>;

/**
 * A schedule set directly (Advanced) or stored, for routine.previewSchedule: the shape only. Main
 * judges it, so a cron it cannot read or an interval out of range comes back as a SCHEDULE_* code
 * the editor can show, not as INVALID_PAYLOAD.
 */
export const scheduleDraftSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('cron'), expr: z.string().max(100) }),
  z.strictObject({ kind: z.literal('interval'), minutes: z.int().min(0).max(1_000_000) }),
  z.strictObject({ kind: z.literal('once'), at: z.iso.datetime({ offset: true }) }),
  z.strictObject({ kind: z.literal('event'), source: z.enum(EVENT_SOURCES), name: z.string().max(100) }),
]);
export type ScheduleDraft = z.output<typeof scheduleDraftSchema>;

/** C0/C1 controls and the bidi embedding, override and isolate marks, as for bot and room names. */
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

export const routineNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(ROUTINE_NAME_MAX)
  .refine((n) => !UNSAFE_NAME_CHARS.test(n), { message: 'Name has control characters' });

/** The prompt is sent as typed, like a message; it must hold something besides whitespace. */
const promptSchema = z
  .string()
  .max(ROUTINE_PROMPT_MAX)
  .refine((t) => t.trim().length > 0, { message: 'Prompt is empty' });

const routineId = z.uuid();
const capDaily = z.number().finite().min(0).max(ROUTINE_CAP_MAX_USD).nullable();

const fields = {
  name: routineNameSchema,
  /** The routine's target: a bot or a room, exactly one. */
  botId: z.uuid().optional(),
  roomId: z.uuid().optional(),
  prompt: promptSchema,
  schedule: scheduleSchema,
  /** Default: the computer's own time zone. */
  timezone: timeZoneSchema.optional(),
  /** Default true. */
  enabled: z.boolean().optional(),
  /** Daily cap in USD for the runs this routine starts (P2-B7 scope 'routine'); null: none. */
  capDaily: capDaily.optional(),
  /** Default 'run_once'. */
  catchUp: z.enum(ROUTINE_CATCH_UP).optional(),
  /** Default 'same'. */
  threadMode: z.enum(ROUTINE_THREAD_MODES).optional(),
  /** Default true: the app says each time it runs. False: only a failed or refused run is said. */
  notify: z.boolean().optional(),
};

const oneTarget = (r: { botId?: string | undefined; roomId?: string | undefined }): boolean =>
  (r.botId === undefined) !== (r.roomId === undefined);
const notBothTargets = (r: { botId?: string | undefined; roomId?: string | undefined }): boolean =>
  r.botId === undefined || r.roomId === undefined;

const ONE_TARGET = { message: 'A routine has a bot or a room', path: ['botId'] };
export const routineCreateSchema = z.strictObject(fields).refine(oneTarget, ONE_TARGET);

const patchFields = {
  name: fields.name.optional(),
  botId: fields.botId,
  roomId: fields.roomId,
  prompt: fields.prompt.optional(),
  schedule: fields.schedule.optional(),
  timezone: fields.timezone,
  enabled: fields.enabled,
  capDaily: fields.capDaily,
  catchUp: fields.catchUp,
  threadMode: fields.threadMode,
  notify: fields.notify,
};

/** The fields routine.update changes; at least one. A new bot or room replaces the target. */
export const routinePatchSchema = z
  .strictObject(patchFields)
  .refine((p) => Object.keys(p).length > 0, { message: 'Nothing to update' })
  .refine(notBothTargets, { message: 'A routine has a bot or a room, not both', path: ['botId'] });

export const routineRequestSchemas = {
  // Every routine, oldest first. No arguments.
  'routine.list': z.strictObject({}),
  'routine.get': z.strictObject({ routineId }),
  'routine.create': z.strictObject({ ...fields, secretOk }).refine(oneTarget, ONE_TARGET),
  'routine.update': z
    .strictObject({ routineId, ...patchFields, secretOk })
    .refine((p) => Object.keys(p).some((k) => k !== 'routineId' && k !== 'secretOk'), { message: 'Nothing to update' })
    .refine(notBothTargets, { message: 'A routine has a bot or a room, not both', path: ['botId'] }),
  // Removes the routine; its threads and runs stay, the audit log keeps its history.
  'routine.delete': z.strictObject({ routineId }),
  // Fire now, outside the schedule (its next scheduled time is unchanged).
  'routine.runNow': z.strictObject({ routineId }),
  // One sentence ("every weekday at 7pm") → a schedule.
  'routine.parseSchedule': z.strictObject({
    text: z.string().trim().min(1).max(SCHEDULE_TEXT_MAX),
    /** For one-shot times ("tomorrow at 10"). Default: the computer's own time zone. */
    timezone: timeZoneSchema.optional(),
    /** Which days "every workday" means. Default 'sun_thu'. */
    workWeek: z.enum(WORK_WEEKS).optional(),
  }),
  // A schedule typed in Advanced, or a stored one → its echo and next times, as main reads it.
  'routine.previewSchedule': z.strictObject({
    schedule: scheduleDraftSchema,
    /** Cron fields and one-shot times are read in it. Default: the computer's own time zone. */
    timezone: timeZoneSchema.optional(),
  }),
  // P5-B2: how often the routine fires, what a run has cost lately, and whether it would pass its cap today.
  'routine.forecast': z.strictObject({ routineId }),
} as const;

const ref = z.string().min(1).max(128);

export const routineSchema = z.strictObject({
  id: ref,
  name: z.string().min(1).max(ROUTINE_NAME_MAX),
  botId: ref.nullable(),
  roomId: ref.nullable(),
  prompt: z.string().max(ROUTINE_PROMPT_MAX),
  schedule: scheduleSchema,
  timezone: z.string().min(1).max(64),
  enabled: z.boolean(),
  capDaily,
  catchUp: z.enum(ROUTINE_CATCH_UP),
  threadMode: z.enum(ROUTINE_THREAD_MODES),
  notify: z.boolean(),
  /** The thread the last firing used ('same' reuses it); null before the first firing. */
  threadId: ref.nullable(),
  lastRunAt: z.string().max(64).nullable(),
  lastStatus: z.enum(ROUTINE_RUN_STATUSES).nullable(),
  /** Next scheduled time (ISO, UTC); null when disabled or a one-shot already ran. */
  nextRunAt: z.string().max(64).nullable(),
  createdAt: z.string().max(64),
  updatedAt: z.string().max(64),
});

/** A schedule told back in words, so the person can check what was understood. */
export const scheduleEchoSchema = z.string().max(300);

/**
 * What main read: the schedule, its echo, and its next times (ISO, UTC, soonest first, at most
 * SCHEDULE_PREVIEW_RUNS) as the scheduler would fire them from now; an interval counts from now,
 * as a new or changed schedule does. Empty for a one-shot already past.
 */
export const scheduleReadingSchema = z.strictObject({
  schedule: scheduleSchema,
  echo: scheduleEchoSchema,
  nextRuns: z.array(z.iso.datetime({ offset: true })).max(SCHEDULE_PREVIEW_RUNS),
});

/** Most firings a day can hold: a cron every minute. */
export const ROUTINE_FORECAST_RUNS_MAX = 1440;
/** How many past runs the forecast averages at most (the newest of the last 30 days). */
export const ROUTINE_FORECAST_HISTORY_MAX = 1000;
const usd = z.number().min(0).max(1e9);
const firings = z.number().int().min(0).max(ROUTINE_FORECAST_RUNS_MAX);

/**
 * P5-B2: the fair-use forecast for one routine.
 * - runsNext24h: firings in the next 24 hours; null for an event routine (no clock time).
 * - runsLeftToday: firings from now to the end of today (local), the day caps count on; null for an event routine.
 * - avgCostUsd: what one of its firings cost on average over the last 30 days (runsAveraged firings; a room
 *   firing's several runs count as one); null with none.
 * - cap: the cap that leaves less room today: the routine's own, or its bot's daily budget; null with neither.
 * - projectedUsd: today's spend plus the rest of today's firings at the average; null without an average.
 * - overCap: the projection passes the cap. passesAtRun: which firing from now would pass it (1 = the next one).
 * - onPlan: the target runs on a subscription CLI (Claude Code, Codex, Copilot), where the dollars are the
 *   vendor's estimate and the real limit is the plan's usage window.
 */
export const routineForecastSchema = z.strictObject({
  routineId: ref,
  runsNext24h: firings.nullable(),
  runsLeftToday: firings.nullable(),
  avgCostUsd: usd.nullable(),
  runsAveraged: z.number().int().min(0).max(ROUTINE_FORECAST_HISTORY_MAX),
  cap: z.strictObject({ source: z.enum(['routine', 'bot']), capUsd: usd, spentUsd: usd }).nullable(),
  projectedUsd: usd.nullable(),
  overCap: z.boolean(),
  passesAtRun: z.number().int().min(1).max(ROUTINE_FORECAST_RUNS_MAX).nullable(),
  onPlan: z.boolean(),
});
export type RoutineForecast = z.output<typeof routineForecastSchema>;

export const routineResponseSchemas = {
  'routine.list': z.strictObject({ routines: z.array(routineSchema).max(MAX_ROUTINES) }),
  'routine.get': routineSchema.nullable(),
  'routine.create': routineSchema,
  'routine.update': routineSchema,
  'routine.delete': z.strictObject({ deleted: z.literal(true) }),
  'routine.runNow': z.strictObject({ threadId: ref, runId: ref }),
  'routine.parseSchedule': scheduleReadingSchema,
  'routine.previewSchedule': scheduleReadingSchema,
  'routine.forecast': routineForecastSchema,
} as const;

export type RoutineChannel = keyof typeof routineRequestSchemas;
export const ROUTINE_CHANNELS: readonly RoutineChannel[] = Object.freeze(
  Object.keys(routineRequestSchemas) as RoutineChannel[],
);

export type Routine = z.output<typeof routineSchema>;
export type RoutineCreateInput = z.output<typeof routineCreateSchema>;
export type RoutinePatch = z.output<typeof routinePatchSchema>;
export type ScheduleEcho = z.output<typeof scheduleEchoSchema>;
export type RoutineListResponse = z.output<(typeof routineResponseSchemas)['routine.list']>;
export type RoutineDeleteResponse = z.output<(typeof routineResponseSchemas)['routine.delete']>;
export type RoutineRunNowResponse = z.output<(typeof routineResponseSchemas)['routine.runNow']>;
export type ParseScheduleResponse = z.output<(typeof routineResponseSchemas)['routine.parseSchedule']>;
export type PreviewScheduleResponse = z.output<(typeof routineResponseSchemas)['routine.previewSchedule']>;

/**
 * Error codes of routine.*, besides the shared ones (NOT_FOUND: unknown routine, bot or room;
 * BUSY: the routine or its thread is already running; INVALID_PAYLOAD; the budget and cap codes
 * on runNow). ROUTINE_LIMIT: MAX_ROUTINES reached. SCHEDULE_NOT_UNDERSTOOD: the sentence did not
 * match a known form (never guessed). SCHEDULE_OUT_OF_RANGE: understood, but impossible (25:00,
 * every 2 minutes, a one-shot time already past).
 */
export const ROUTINE_ERROR_CODES = Object.freeze(['ROUTINE_LIMIT', 'SCHEDULE_NOT_UNDERSTOOD', 'SCHEDULE_OUT_OF_RANGE'] as const);
export type RoutineErrorCode = (typeof ROUTINE_ERROR_CODES)[number];

/**
 * routine.fired push payload (AC10: the in-app notification that a routine ran unattended). Sent
 * when a firing starts (running, or refused / skipped / missed) and again when its run settles
 * (done / error / cancelled). `code` says why for refused and skipped, and a settled firing that
 * paused its routine after three runs in a row stopped at a site's human check carries SITE_BLOCKED_PAUSED. The name is the routine's
 * own (user data).
 */
export const routineFiredPayloadSchema = z.strictObject({
  routineId: ref,
  name: z.string().min(1).max(ROUTINE_NAME_MAX),
  trigger: z.enum(ROUTINE_TRIGGERS),
  status: z.enum(ROUTINE_RUN_STATUSES),
  threadId: ref.nullable(),
  runId: ref.nullable(),
  code: z.string().max(64).regex(/^[A-Z_]+$/).optional(),
  at: z.string().max(64),
});
export type RoutineFiredPayload = z.output<typeof routineFiredPayloadSchema>;

export type RoutineFiredParseResult =
  | { ok: true; payload: RoutineFiredPayload }
  | { ok: false; issues: { path: string; code: string }[] };

/** Check a routine.fired payload before main sends it. Never throws; issues carry paths and codes only. */
export function parseRoutineFiredPayload(payload: unknown): RoutineFiredParseResult {
  const r = routineFiredPayloadSchema.safeParse(payload);
  if (r.success) return { ok: true, payload: r.data };
  return { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}
