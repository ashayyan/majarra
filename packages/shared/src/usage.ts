import { z } from 'zod';
import type { IpcIssue } from './ipc.js';

/**
 * Usage ledger IPC (P1-B5). Tokens are the run's own stream-json `result` usage, exactly; cost is
 * the CLI's per-turn cost, or Claude Code's OTel cost when the result carried none. OTel is a
 * cross-check per run and never added to the result numbers. Days are the person's local days.
 */

/** Longest series usage.daily returns. */
export const USAGE_DAILY_MAX_DAYS = 90;

/** How a run's `result` numbers compare with its OTel numbers. */
export const USAGE_RECONCILIATIONS = ['match', 'mismatch', 'result_only', 'otel_only'] as const;
export type UsageReconciliation = (typeof USAGE_RECONCILIATIONS)[number];

const tokens = z.number().int().nonnegative();
const usd = z.number().nonnegative().finite();
const MAX_ID = 128;

export const usageRequestSchemas = {
  // Today's totals for the header. No arguments: main knows the day and the cap.
  'usage.today': z.strictObject({}),
  // Per-run usage of one thread, oldest first.
  'usage.runs': z.strictObject({ threadId: z.uuid() }),
  // The last `days` local days, today included, oldest first.
  'usage.daily': z.strictObject({ days: z.number().int().min(1).max(USAGE_DAILY_MAX_DAYS) }),
} as const;

export const usageTodaySchema = z.strictObject({
  /** All tokens the models read and wrote today: input, output, cache read and cache write. */
  tokens,
  /** Foreground and background together. */
  costUsd: usd,
  /** The share of costUsd spent by background jobs (P1.5-B6). */
  backgroundCostUsd: usd,
  /** The person's daily cap; null while none is set. */
  capUsd: usd.nullable(),
});

export const usageRunSchema = z.strictObject({
  runId: z.string().min(1).max(MAX_ID),
  startedAt: z.string().max(64),
  endedAt: z.string().max(64).nullable(),
  status: z.enum(['queued', 'running', 'done', 'error', 'cancelled']),
  engine: z.string().min(1).max(64),
  model: z.string().max(128).nullable(),
  purpose: z.enum(['foreground', 'background']),
  /**
   * The bot that ran it (P2-Q1): a room thread's runs belong to different members, so the usage
   * table names each run's own bot. Null for a plain chat; absent from older mains.
   */
  botId: z.string().min(1).max(MAX_ID).nullable().optional(),
  inputTokens: tokens,
  outputTokens: tokens,
  cacheReadTokens: tokens,
  cacheWriteTokens: tokens,
  tokens,
  /** Null when neither the result nor OTel reported a cost. */
  costUsd: usd.nullable(),
  /** Where costUsd came from: the CLI's result (exact) or OTel (fallback). */
  costSource: z.enum(['result', 'otel']).nullable(),
  /** OTel's cost for the run, for the cross-check; null when OTel sent nothing. */
  otelCostUsd: usd.nullable(),
  reconciliation: z.enum(USAGE_RECONCILIATIONS),
});

export const usageDaySchema = z.strictObject({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tokens,
  inputTokens: tokens,
  outputTokens: tokens,
  cacheReadTokens: tokens,
  cacheWriteTokens: tokens,
  costUsd: usd,
  backgroundCostUsd: usd,
  runs: tokens,
});

export const usageResponseSchemas = {
  'usage.today': usageTodaySchema,
  'usage.runs': z.strictObject({ runs: z.array(usageRunSchema) }),
  'usage.daily': z.strictObject({ days: z.array(usageDaySchema).max(USAGE_DAILY_MAX_DAYS) }),
} as const;

export type UsageChannel = keyof typeof usageRequestSchemas;

export const USAGE_CHANNELS: readonly UsageChannel[] = Object.freeze(Object.keys(usageRequestSchemas) as UsageChannel[]);

export type UsageToday = z.output<typeof usageTodaySchema>;
export type UsageRun = z.output<typeof usageRunSchema>;
export type UsageDay = z.output<typeof usageDaySchema>;
export type UsageTodayResponse = z.output<(typeof usageResponseSchemas)['usage.today']>;
export type UsageRunsResponse = z.output<(typeof usageResponseSchemas)['usage.runs']>;
export type UsageDailyResponse = z.output<(typeof usageResponseSchemas)['usage.daily']>;

/** Payload of the `usage.updated` push channel: today's totals after a rollup, as usage.today answers. */
export type UsageUpdatedPayload = UsageToday;

export type UsageUpdatedParseResult =
  | { readonly ok: true; readonly payload: UsageUpdatedPayload }
  | { readonly ok: false; readonly issues: readonly IpcIssue[] };

/** Never throws; issues carry only paths and codes, never input values. */
export function parseUsageUpdatedPayload(value: unknown): UsageUpdatedParseResult {
  const r = usageTodaySchema.safeParse(value);
  if (r.success) return { ok: true, payload: r.data };
  return { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}
