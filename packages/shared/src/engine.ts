import { z } from 'zod';
import { BOT_ENGINES } from './bot.js';
import { runStopSchema } from './budget.js';

/**
 * Engine event contract (P1-B1). Every engine adapter (FakeEngine, Claude, Codex, API
 * adapters) turns its native stream into these events. Objects are strict: unknown
 * keys and unknown event types are rejected, never passed through to the renderer.
 */
const MAX_ID = 128;
const MAX_TEXT = 64_000;
const MAX_NAME = 200;
const MAX_SUMMARY = 4_000;
const MAX_ERROR = 2_000;

const id = z.string().min(1).max(MAX_ID);
const tokens = z.number().int().nonnegative();
const envelope = { runId: id, seq: z.number().int().nonnegative() };

/** P3-B11: plan units an engine can report instead of dollars. */
export const PLAN_UNITS = ['premium_request', 'acu', 'credit'] as const;
export type PlanUnit = (typeof PLAN_UNITS)[number];

export const ENGINE_EVENT_TYPES = [
  'text_delta',
  'tool_call',
  'approval_request',
  'usage',
  'result',
  'error',
] as const;

/**
 * Why a run ended in an error. TEAM_LIMIT and TEAM_REFUSED are a team's own ends: a limit the
 * person set stopped a role, or an engine's terms did not let a role work. No backup takes those over.
 */
export const ENGINE_ERROR_CODES = [
  'AUTH_REQUIRED',
  'RATE_LIMITED',
  'NETWORK',
  'ENGINE_CRASHED',
  'INVALID_OUTPUT',
  'TEAM_LIMIT',
  'TEAM_REFUSED',
  'UNKNOWN',
] as const;

export const APPROVAL_RISKS = ['low', 'medium', 'high'] as const;

/**
 * P3-B7: why a bot's backup took a turn over: the bot's own engine was not signed in, hit a
 * limit, could not be reached, crashed, or is not available here (UNKNOWN). P3-B12: PLAN_FULL,
 * the bot's own plan was known to be out of room, so the backup took the turn before it started.
 */
export const FALLBACK_REASONS = ['AUTH_REQUIRED', 'RATE_LIMITED', 'NETWORK', 'ENGINE_CRASHED', 'UNKNOWN', 'PLAN_FULL'] as const;
export type FallbackReason = (typeof FALLBACK_REASONS)[number];

/** P3-B7: the backup engine that answered the turn, and why. */
export const runFallbackSchema = z.strictObject({
  engine: z.string().min(1).max(MAX_NAME),
  reason: z.enum(FALLBACK_REASONS),
  /** P3-B12: the engine whose plan was out of room (PLAN_FULL only). */
  from: z.string().min(1).max(MAX_NAME).optional(),
  /** P3-B12: when that plan has room again, as the tool last said (ms since 1970); absent: not said. */
  until: z.number().int().nonnegative().optional(),
});
export type RunFallback = z.output<typeof runFallbackSchema>;

export const textDeltaEventSchema = z.strictObject({
  ...envelope,
  type: z.literal('text_delta'),
  text: z.string().max(MAX_TEXT),
});

export const toolCallEventSchema = z.strictObject({
  ...envelope,
  type: z.literal('tool_call'),
  toolCallId: id,
  name: z.string().min(1).max(MAX_NAME),
  input: z.unknown(),
});

export const approvalRequestEventSchema = z.strictObject({
  ...envelope,
  type: z.literal('approval_request'),
  approvalId: id,
  toolCallId: id,
  tool: z.string().min(1).max(MAX_NAME),
  summary: z.string().max(MAX_SUMMARY),
  risk: z.enum(APPROVAL_RISKS),
});

export const usageEventSchema = z.strictObject({
  ...envelope,
  type: z.literal('usage'),
  inputTokens: tokens,
  outputTokens: tokens,
  cacheReadTokens: tokens.optional(),
  cacheWriteTokens: tokens.optional(),
  costUsd: z.number().nonnegative().optional(),
  /**
   * P3-B11: true when costUsd is the engine's own estimate (a price table, not a bill), so the
   * app never shows it as exact. Only with costUsd.
   */
  costEstimated: z.literal(true).optional(),
  /**
   * P3-B11: what the turn used of a plan that bills in its own units, for engines that report no
   * dollars (Copilot premium requests, Devin ACUs, credits). Never turned into dollars.
   */
  planUnits: z.strictObject({ unit: z.enum(PLAN_UNITS), amount: z.number().nonnegative().finite() }).optional(),
  /**
   * P5-B5: the model the engine itself picked for this turn, when the run asked for none (Codex's
   * default). Used only to look up a list price; a model the run asked for always wins.
   */
  model: z.string().min(1).max(MAX_NAME).optional(),
}).refine((e) => e.costEstimated === undefined || e.costUsd !== undefined, {
  message: 'An estimate needs a cost',
  path: ['costEstimated'],
});

/** Terminal: the run finished, or was cancelled through its AbortSignal. */
export const resultEventSchema = z
  .strictObject({
    ...envelope,
    type: z.literal('result'),
    status: z.enum(['completed', 'cancelled']),
    /**
     * Set by the orchestrator, never by an engine: the app stopped this run (P2-B5: the bot's
     * daily budget; P2-B7: a room's or routine's cap). Only on a cancelled run.
     */
    stop: runStopSchema.optional(),
    /** Set by the orchestrator, never by an engine (P3-B7): a backup engine answered this turn. */
    fallback: runFallbackSchema.optional(),
  })
  .refine((e) => e.stop === undefined || e.status === 'cancelled', { message: 'Only a cancelled run is stopped', path: ['stop'] });

/** Terminal: the run failed. `message` is for logs; the UI maps `code` to its own words. */
export const errorEventSchema = z.strictObject({
  ...envelope,
  type: z.literal('error'),
  code: z.enum(ENGINE_ERROR_CODES),
  message: z.string().max(MAX_ERROR),
  retryable: z.boolean(),
});

export const engineEventSchema = z.discriminatedUnion('type', [
  textDeltaEventSchema,
  toolCallEventSchema,
  approvalRequestEventSchema,
  usageEventSchema,
  resultEventSchema,
  errorEventSchema,
]);

export type EngineEvent = z.output<typeof engineEventSchema>;
export type EngineEventType = EngineEvent['type'];
export type EngineErrorCode = (typeof ENGINE_ERROR_CODES)[number];
/** An event body before the adapter stamps runId and seq. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type EngineEventBody = DistributiveOmit<EngineEvent, 'runId' | 'seq'>;

export type EngineEventParseResult =
  | { readonly ok: true; readonly event: EngineEvent }
  | { readonly ok: false; readonly issues: readonly z.core.$ZodIssue[] };

export function parseEngineEvent(value: unknown): EngineEventParseResult {
  const r = engineEventSchema.safeParse(value);
  return r.success ? { ok: true, event: r.data } : { ok: false, issues: r.error.issues };
}

export function isTerminalEvent(event: EngineEvent): boolean {
  return event.type === 'result' || event.type === 'error';
}

export const ENGINE_DETECT_STATES = ['not_installed', 'signed_out', 'ready', 'unsupported_version'] as const;

/** detect() result. Strict: no field can carry a token or credential. */
export const engineDetectSchema = z.strictObject({
  state: z.enum(ENGINE_DETECT_STATES),
  version: z.string().min(1).max(64).optional(),
});
export type EngineDetectResult = z.output<typeof engineDetectSchema>;

/**
 * engine.installed (P3-B6): which engine CLIs that are offered only once installed main found on
 * PATH. Engine ids only: never a path, a version or anything read from the CLI's own files.
 */
export const engineInstalledResponseSchema = z.strictObject({
  engines: z.array(z.enum(BOT_ENGINES)).max(BOT_ENGINES.length),
});
export type EngineInstalledResponse = z.output<typeof engineInstalledResponseSchema>;

/** Input sent into a live run: an approval decision or a follow-up message. */
export const engineInputSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('approval_decision'), approvalId: id, decision: z.enum(['approve', 'deny']), note: z.string().min(1).max(500).optional() }),
  z.strictObject({
    type: z.literal('user_text'),
    text: z.string().max(MAX_TEXT).refine((t) => t.trim().length > 0, { message: 'Message is empty' }),
  }),
]);
export type EngineInput = z.output<typeof engineInputSchema>;
