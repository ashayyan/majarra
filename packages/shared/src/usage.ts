import { z } from 'zod';
import { PLAN_UNITS } from './engine.js';
import type { IpcIssue } from './ipc.js';

/**
 * Usage ledger IPC (P1-B5). Tokens are the run's own stream-json `result` usage, exactly; cost is
 * the CLI's per-turn cost, or Claude Code's OTel cost when the result carried none. OTel is a
 * cross-check per run and never added to the result numbers. Days are the person's local days.
 */

/** Plan value: an engine (account) name as the ledger keeps it. */
export const PLAN_VALUE_ENGINE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** Plan value: longest plan name the person can type. */
export const PLAN_NAME_MAX = 60;
/** Plan value: highest monthly plan price accepted, in US dollars. */
export const PLAN_MONTHLY_USD_MAX = 100_000;

/** Longest series usage.daily returns. */
export const USAGE_DAILY_MAX_DAYS = 90;

/** How a run's `result` numbers compare with its OTel numbers. */
export const USAGE_RECONCILIATIONS = ['match', 'mismatch', 'result_only', 'otel_only'] as const;
export type UsageReconciliation = (typeof USAGE_RECONCILIATIONS)[number];

const tokens = z.number().int().nonnegative();
const usd = z.number().nonnegative().finite();
const MAX_ID = 128;

/**
 * P3-B11: how far a run's cost can be trusted. `reported`: the engine's own bill for the run.
 * `estimated`: OTel's figure or the engine's price-table estimate, shown with a mark. `unknown`:
 * nothing reported a cost, which is never shown as $0.
 */
export const COST_STATUSES = ['reported', 'estimated', 'unknown'] as const;
export type CostStatus = (typeof COST_STATUSES)[number];

/** Most distinct plan units one answer carries (engines × units). */
export const PLAN_UNIT_ROWS_MAX = 64;

const planUnitAmount = z.strictObject({ unit: z.enum(PLAN_UNITS), amount: z.number().nonnegative().finite() });
const enginePlanUnits = z.strictObject({
  engine: z.string().min(1).max(64),
  unit: z.enum(PLAN_UNITS),
  amount: z.number().nonnegative().finite(),
});

export const usageRequestSchemas = {
  // Today's totals for the header. No arguments: main knows the day and the cap.
  'usage.today': z.strictObject({}),
  // Per-run usage of one thread, oldest first.
  'usage.runs': z.strictObject({ threadId: z.uuid() }),
  // The last `days` local days, today included, oldest first.
  'usage.daily': z.strictObject({ days: z.number().int().min(1).max(USAGE_DAILY_MAX_DAYS) }),
  // P12-O4: totals per bot over the last `days` local days, today included.
  'usage.bots': z.strictObject({ days: z.number().int().min(1).max(USAGE_DAILY_MAX_DAYS) }),
  // P12-O4: the weekly meter, this week (today and the 6 days before) against the week before.
  'usage.week': z.strictObject({}),
  // P3-F1: runs and cost per engine and model over the last `days` local days, for the model picker.
  'usage.engines': z.strictObject({ days: z.number().int().min(1).max(USAGE_DAILY_MAX_DAYS) }),
  // P3-B12: what each subscription tool last said about its plan's room. No arguments.
  'usage.plans': z.strictObject({}),
  // P5-F1: the dashboard's series over the last `days` local days, today included, oldest first.
  'usage.series': z.strictObject({ days: z.number().int().min(1).max(USAGE_DAILY_MAX_DAYS) }),
  // P9-F1: cache share per thread over the last `days` local days, today included, most tokens first.
  'usage.threads': z.strictObject({ days: z.number().int().min(1).max(USAGE_DAILY_MAX_DAYS) }),
  // Plan value: this month's usage per account and model at the API list prices. No arguments.
  'usage.planValue': z.strictObject({}),
  // Plan value: the plan's name and monthly price for one account, typed once; null clears.
  'usage.setPlanPrice': z.strictObject({
    engine: z.string().regex(PLAN_VALUE_ENGINE),
    planName: z.string().trim().min(1).max(PLAN_NAME_MAX).nullable(),
    monthlyUsd: z.number().min(0).max(PLAN_MONTHLY_USD_MAX).finite().nullable(),
  }),
  // Plan value: fetch the latest list prices now, only when the person presses Refresh prices.
  'usage.refreshPrices': z.strictObject({}),
} as const;

/** Most bots one usage.bots answer lists. */
export const USAGE_BOTS_MAX = 500;
/** Days in the weekly meter's week. */
export const USAGE_WEEK_DAYS = 7;
/** Most engine and model rows one usage.engines answer lists. */
export const USAGE_ENGINES_MAX = 200;

export const usageTodaySchema = z.strictObject({
  /** All tokens the models read and wrote today: input, output, cache read and cache write. */
  tokens,
  /** Foreground and background together. */
  costUsd: usd,
  /** The share of costUsd spent by background jobs (P1.5-B6). */
  backgroundCostUsd: usd,
  /** The person's daily cap; null while none is set. */
  capUsd: usd.nullable(),
  /** P3-B11: part of costUsd is an estimate, so it is shown as approximate. Absent from older mains. */
  costEstimated: z.boolean().optional(),
  /** P3-B11: today's runs that reported no cost at all; costUsd leaves them out. */
  uncostedRuns: tokens.optional(),
  /** P3-B11: plan units used today, summed per engine. */
  planUnits: z.array(enginePlanUnits).max(PLAN_UNIT_ROWS_MAX).optional(),
  /**
   * P5-B5: today's runs that reported no cost, at the model's list price. Not a bill and not part
   * of costUsd: a subscription engine costs nothing per run. Absent when no such run's model is
   * on the price list.
   */
  listPriceUsd: usd.optional(),
  /** P5-B5: how many runs listPriceUsd covers (some uncosted runs may use a model the list lacks). */
  listPricedRuns: tokens.optional(),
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
  /** P3-B11: whether costUsd is the engine's bill, an estimate, or missing. Absent from older mains. */
  costStatus: z.enum(COST_STATUSES).optional(),
  /** P3-B11: plan units the run used, one entry per unit. */
  planUnits: z.array(planUnitAmount).max(PLAN_UNITS.length).optional(),
  /** P5-B5: a run that reported no cost, at its model's list price. Never its bill. */
  listPriceUsd: usd.optional(),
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
  /** P3-B11: as on usage.today. Absent from older mains. */
  costEstimated: z.boolean().optional(),
  uncostedRuns: tokens.optional(),
});

/**
 * P12-O4: one bot's totals over a period, straight from the ledger's rollup, so the rows add up to
 * usage.daily over the same days. botId null is everything no bot ran: plain chats and loose
 * background rows.
 */
export const usageBotSchema = z.strictObject({
  botId: z.string().min(1).max(MAX_ID).nullable(),
  runs: tokens,
  tokens,
  inputTokens: tokens,
  outputTokens: tokens,
  cacheReadTokens: tokens,
  cacheWriteTokens: tokens,
  costUsd: usd,
  backgroundCostUsd: usd,
  costEstimated: z.boolean(),
  uncostedRuns: tokens,
});

/** P12-O4: the weekly meter. */
export const usageWeekSchema = z.strictObject({
  /** First local day of this week, YYYY-MM-DD; the week ends today. */
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  costUsd: usd,
  tokens,
  runs: tokens,
  costEstimated: z.boolean(),
  uncostedRuns: tokens,
  /** The 7 days before, for the comparison. */
  previousCostUsd: usd,
  previousTokens: tokens,
  /** Seven times the daily cap, as a guide; null while no daily cap is set. */
  capUsd: usd.nullable(),
});

/**
 * P3-F1: one engine and model's runs over a period, from the ledger's rollup, so the model picker
 * can show what a run really cost. costUsd sums only the runs that reported a cost (costedRuns);
 * a run with no cost is never counted as $0. model is '' when the engine named none.
 */
export const usageEngineSchema = z.strictObject({
  engine: z.string().min(1).max(64),
  model: z.string().max(128),
  runs: tokens,
  costedRuns: tokens,
  costUsd: usd,
  costEstimated: z.boolean(),
});

/** P3-B12: the subscription engines whose plans Majarra reads (each the person's own sign-in). */
export const PLAN_ENGINES = Object.freeze(['claude', 'codex', 'copilot'] as const);
export type PlanEngine = (typeof PLAN_ENGINES)[number];
/** Most plans one usage.plans answer lists. */
export const USAGE_PLANS_MAX = 8;

const instant = z.number().int().nonnegative();

/**
 * P3-B12: one subscription engine's plan as its tool last reported it; never a live reading, and
 * never an account, a token or a message. Times are ms since 1970. `full`: core counts the plan
 * as out of room now (the tool said so, or it hit its limit lately and the reset has not passed).
 */
export const usagePlanSchema = z.strictObject({
  engine: z.enum(PLAN_ENGINES),
  /** Share of the reported window used, 0 to 100 (a tool may report a little over 100). */
  usedPercent: z.number().min(0).max(1000).finite().nullable(),
  windowMins: z.number().int().positive().max(527_040).nullable(),
  resetsAt: instant.nullable(),
  reportedAt: instant.nullable(),
  limitedAt: instant.nullable(),
  limitedUntil: instant.nullable(),
  full: z.boolean(),
});

/**
 * P5-F1: one local day of the usage dashboard. The token and cost figures are usage.daily's own
 * (the same rollup); cacheShare is cache read tokens over all input tokens (input + cache read +
 * cache write), null on a day with no input at all; failedRuns counts the runs that started that
 * day and ended in error, from the run table, usage or not.
 */
export const usageSeriesDaySchema = z.strictObject({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tokens,
  inputTokens: tokens,
  outputTokens: tokens,
  cacheReadTokens: tokens,
  cacheWriteTokens: tokens,
  costUsd: usd,
  costEstimated: z.boolean(),
  uncostedRuns: tokens,
  runs: tokens,
  failedRuns: tokens,
  cacheShare: z.number().min(0).max(1).nullable(),
});

/** P9-F1: most threads one usage.threads answer lists (the ones that used the most tokens). */
export const USAGE_THREADS_MAX = 20;

/**
 * P9-F1: one thread's tokens over a period, by the start of each run, each run's reconciled usage
 * (its result numbers, OTel only when no result came). cacheShare is cache read tokens over all
 * input tokens (input + cache read + cache write), null with no input at all, as in usage.series.
 * The title is the person's own, shown as is.
 */
export const usageThreadSchema = z.strictObject({
  threadId: z.string().min(1).max(MAX_ID),
  title: z.string().max(200),
  runs: tokens,
  tokens,
  inputTokens: tokens,
  cacheReadTokens: tokens,
  cacheWriteTokens: tokens,
  cacheShare: z.number().min(0).max(1).nullable(),
});

/**
 * Plan value: where a list price came from. `pinned`: the LiteLLM copy shipped with Majarra
 * (P5-B5). `fetched`: the models.dev list the person last refreshed by hand. `date` is the day
 * the list was taken.
 */
export const PRICE_SOURCE_KINDS = ['pinned', 'fetched'] as const;
export type PriceSourceKind = (typeof PRICE_SOURCE_KINDS)[number];
const localDayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const priceSourceSchema = z.strictObject({
  kind: z.enum(PRICE_SOURCE_KINDS),
  name: z.string().min(1).max(64),
  date: localDayString,
});

/** Plan value: one model's list price, US dollars per million tokens. */
export const listPriceSchema = z.strictObject({
  input: usd,
  output: usd,
  cacheRead: usd.optional(),
  cacheWrite: usd.optional(),
});

/** Most models one account lists in usage.planValue (most expensive first). */
export const PLAN_VALUE_MODELS_MAX = 50;
/** Most accounts one usage.planValue answer lists. */
export const PLAN_VALUE_ACCOUNTS_MAX = 16;

/**
 * Plan value: one model's tokens this month, each kind at its list price. The dollar figures are
 * null together when no list names the model (never shown as $0). An estimate, never a bill.
 */
export const planValueModelSchema = z.strictObject({
  model: z.string().max(128),
  inputTokens: tokens,
  outputTokens: tokens,
  cacheReadTokens: tokens,
  cacheWriteTokens: tokens,
  inputUsd: usd.nullable(),
  outputUsd: usd.nullable(),
  cacheReadUsd: usd.nullable(),
  cacheWriteUsd: usd.nullable(),
  listUsd: usd.nullable(),
  priceSource: z.enum(PRICE_SOURCE_KINDS).nullable(),
});

/**
 * Plan value: one account (an engine: Claude Code, Codex, an API key...) this month. costUsd is
 * what the runs themselves reported (a subscription reports little or nothing); listUsd sums the
 * priced models; unpricedTokens counts tokens of models no list names. The plan's name and
 * monthly price are the person's own, null until typed.
 */
export const planValueAccountSchema = z.strictObject({
  engine: z.string().regex(PLAN_VALUE_ENGINE),
  planName: z.string().min(1).max(PLAN_NAME_MAX).nullable(),
  monthlyUsd: z.number().min(0).max(PLAN_MONTHLY_USD_MAX).finite().nullable(),
  runs: tokens,
  costUsd: usd,
  listUsd: usd,
  unpricedTokens: tokens,
  models: z.array(planValueModelSchema).max(PLAN_VALUE_MODELS_MAX),
});

/** Most changed prices one usage.refreshPrices answer lists; the count says how many in all. */
export const PRICE_CHANGES_MAX = 50;
export const PRICE_REFRESH_FAILURES = ['network', 'status', 'tooLarge', 'invalid'] as const;
export type PriceRefreshFailure = (typeof PRICE_REFRESH_FAILURES)[number];

export const priceChangeSchema = z.strictObject({
  model: z.string().min(1).max(128),
  before: listPriceSchema,
  after: listPriceSchema,
});

export const usageResponseSchemas = {
  'usage.today': usageTodaySchema,
  'usage.runs': z.strictObject({ runs: z.array(usageRunSchema) }),
  'usage.daily': z.strictObject({ days: z.array(usageDaySchema).max(USAGE_DAILY_MAX_DAYS) }),
  'usage.bots': z.strictObject({ bots: z.array(usageBotSchema).max(USAGE_BOTS_MAX) }),
  'usage.week': usageWeekSchema,
  'usage.engines': z.strictObject({ engines: z.array(usageEngineSchema).max(USAGE_ENGINES_MAX) }),
  'usage.plans': z.strictObject({ plans: z.array(usagePlanSchema).max(USAGE_PLANS_MAX) }),
  'usage.series': z.strictObject({ days: z.array(usageSeriesDaySchema).max(USAGE_DAILY_MAX_DAYS) }),
  'usage.threads': z.strictObject({ threads: z.array(usageThreadSchema).max(USAGE_THREADS_MAX) }),
  'usage.planValue': z.strictObject({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    from: localDayString,
    to: localDayString,
    source: priceSourceSchema,
    accounts: z.array(planValueAccountSchema).max(PLAN_VALUE_ACCOUNTS_MAX),
  }),
  'usage.setPlanPrice': z.strictObject({ ok: z.literal(true) }),
  // The old list stays whenever a refresh fails; `changes` lists prices that moved for models
  // priced before, `added` counts models priced now that had no price before.
  'usage.refreshPrices': z.discriminatedUnion('ok', [
    z.strictObject({
      ok: z.literal(true),
      source: priceSourceSchema,
      changes: z.array(priceChangeSchema).max(PRICE_CHANGES_MAX),
      changedCount: tokens,
      addedCount: tokens,
      modelCount: tokens,
    }),
    z.strictObject({ ok: z.literal(false), reason: z.enum(PRICE_REFRESH_FAILURES) }),
  ]),
} as const;

export type UsageChannel = keyof typeof usageRequestSchemas;

export const USAGE_CHANNELS: readonly UsageChannel[] = Object.freeze(Object.keys(usageRequestSchemas) as UsageChannel[]);

export type UsageToday = z.output<typeof usageTodaySchema>;
export type UsageRun = z.output<typeof usageRunSchema>;
export type UsageDay = z.output<typeof usageDaySchema>;
export type PlanUnitAmount = z.output<typeof planUnitAmount>;
export type EnginePlanUnits = z.output<typeof enginePlanUnits>;
export type UsageTodayResponse = z.output<(typeof usageResponseSchemas)['usage.today']>;
export type UsageRunsResponse = z.output<(typeof usageResponseSchemas)['usage.runs']>;
export type UsageDailyResponse = z.output<(typeof usageResponseSchemas)['usage.daily']>;
export type UsageBot = z.output<typeof usageBotSchema>;
export type UsageWeek = z.output<typeof usageWeekSchema>;
export type UsageBotsResponse = z.output<(typeof usageResponseSchemas)['usage.bots']>;
export type UsageWeekResponse = z.output<(typeof usageResponseSchemas)['usage.week']>;
export type UsageEngine = z.output<typeof usageEngineSchema>;
export type UsageEnginesResponse = z.output<(typeof usageResponseSchemas)['usage.engines']>;
export type UsagePlan = z.output<typeof usagePlanSchema>;
export type UsagePlansResponse = z.output<(typeof usageResponseSchemas)['usage.plans']>;
export type UsageSeriesDay = z.output<typeof usageSeriesDaySchema>;
export type UsageSeriesResponse = z.output<(typeof usageResponseSchemas)['usage.series']>;
export type UsageThread = z.output<typeof usageThreadSchema>;
export type UsageThreadsResponse = z.output<(typeof usageResponseSchemas)['usage.threads']>;
export type PriceSource = z.output<typeof priceSourceSchema>;
export type ListPrice = z.output<typeof listPriceSchema>;
export type PriceChange = z.output<typeof priceChangeSchema>;
export type PlanValueModel = z.output<typeof planValueModelSchema>;
export type PlanValueAccount = z.output<typeof planValueAccountSchema>;
export type UsagePlanValueResponse = z.output<(typeof usageResponseSchemas)['usage.planValue']>;
export type UsageSetPlanPriceRequest = z.output<(typeof usageRequestSchemas)['usage.setPlanPrice']>;
export type UsageSetPlanPriceResponse = z.output<(typeof usageResponseSchemas)['usage.setPlanPrice']>;
export type UsageRefreshPricesResponse = z.output<(typeof usageResponseSchemas)['usage.refreshPrices']>;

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
