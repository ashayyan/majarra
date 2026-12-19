/**
 * Usage screen data (P1-F3) from the ledger channels P1-B5 added: usage.daily for the day bars and
 * usage.runs for the run table. Shapes mirror usageDaySchema and usageRunSchema in
 * packages/shared/src/usage.ts (the renderer has no dependency on shared). Main is trusted for
 * content but not for shape: every answer is checked here, and a reader never throws.
 */
import { listBots, listThreads, type BotSummary, type MajarraBridge, type ThreadSummary } from '../bridge';
import { PLAN_UNIT_NAMES, type PlanUnitName, type PlanUnitsView } from '../galaxy/model';

/** Mirrors USAGE_RECONCILIATIONS: how a run's `result` numbers compare with its OTel numbers. */
export const RECONCILIATIONS = Object.freeze(['match', 'mismatch', 'result_only', 'otel_only'] as const);
export type Reconciliation = (typeof RECONCILIATIONS)[number];

const RUN_STATUSES = ['queued', 'running', 'done', 'error', 'cancelled'] as const;

/** Mirrors COST_STATUSES (P3-B11): the engine's bill, an estimate, or no cost at all. */
export const COST_STATUSES = Object.freeze(['reported', 'estimated', 'unknown'] as const);
export type CostStatus = (typeof COST_STATUSES)[number];

export interface UsageRun {
  runId: string;
  startedAt: string;
  endedAt: string | null;
  status: (typeof RUN_STATUSES)[number];
  engine: string;
  model: string | null;
  purpose: 'foreground' | 'background';
  /** The bot that ran it (a room member, P2-Q1); null for a plain chat or an older main. */
  botId: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  tokens: number;
  costUsd: number | null;
  costSource: 'result' | 'otel' | null;
  otelCostUsd: number | null;
  reconciliation: Reconciliation;
  /** P3-B11; an older main sends none, so it is worked out from costUsd and costSource. */
  costStatus: CostStatus;
  /** P3-B11: plan units the run used; empty when none. */
  planUnits: readonly PlanUnitsView[];
  /** P5-B5: a run with no cost, at its model's list price; null when there is none. */
  listPriceUsd: number | null;
}

/** A run with the conversation it belongs to, as the table shows it. */
export interface UsageRunView extends UsageRun {
  threadId: string;
  threadTitle: string;
  /** The bot that ran it, else the bot that owns the thread; null for a plain chat. User data: shown as is. */
  botName: string | null;
}

export interface UsageDayView {
  /** Local day, YYYY-MM-DD. */
  day: string;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  backgroundCostUsd: number;
  runs: number;
  /** P3-B11: part of the day's cost is an estimate. False from an older main. */
  costEstimated: boolean;
  /** P3-B11: the day's runs that reported no cost. 0 from an older main. */
  uncostedRuns: number;
}

/** P12-O4: one bot's totals over a period (usage.bots). botId null: plain chats and loose background work. */
export interface UsageBotView {
  botId: string | null;
  runs: number;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  backgroundCostUsd: number;
  costEstimated: boolean;
  uncostedRuns: number;
}

/** A bot row with its name, as the screen shows it. User data: shown as is. */
export interface UsageBotRowView extends UsageBotView {
  /** Null for plain chats, or for a bot that was deleted since. */
  botName: string | null;
}

/** P12-O4: the weekly meter (usage.week). */
export interface UsageWeekView {
  from: string;
  to: string;
  costUsd: number;
  tokens: number;
  runs: number;
  costEstimated: boolean;
  uncostedRuns: number;
  previousCostUsd: number;
  previousTokens: number;
  /** Seven times the daily cap, a guide; null with no daily cap. */
  capUsd: number | null;
}

/**
 * P3-F1: one engine and model's runs over a period (usage.engines). costUsd sums only the runs
 * that reported a cost, which costedRuns counts. model is '' when the engine named none.
 */
export interface UsageEngineView {
  engine: string;
  model: string;
  runs: number;
  costedRuns: number;
  costUsd: number;
  costEstimated: boolean;
}

/** Days the model picker's per-run cost looks back over. */
export const USAGE_ENGINE_DAYS = 30;

/** Days the per-bot table covers: the same two weeks as the bars. */
export const USAGE_BOT_DAYS = 14;

/** Days the screen draws: two weeks, today included. */
export const USAGE_DAYS = 14;
/** Threads whose runs the table reads, most recently active first. */
export const USAGE_THREADS = 30;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isUsd = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

const TOKEN_FIELDS = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'tokens'] as const;

/** A run's plan units (P3-B11): absent is none; off-shape is null. */
function readPlanUnits(raw: unknown): PlanUnitsView[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > PLAN_UNIT_NAMES.length) return null;
  const out: PlanUnitsView[] = [];
  for (const item of raw as unknown[]) {
    if (!isRecord(item) || !oneOf(PLAN_UNIT_NAMES, item.unit) || !isUsd(item.amount)) return null;
    out.push({ unit: item.unit as PlanUnitName, amount: item.amount });
  }
  return out;
}

/** Check one entry of usage.runs. Anything off-shape is null. */
export function readUsageRun(raw: unknown): UsageRun | null {
  if (!isRecord(raw)) return null;
  const { runId, startedAt, endedAt, status, engine, model, purpose, botId, costUsd, costSource, otelCostUsd, reconciliation } = raw;
  if (!isText(runId, 128) || runId === '' || !isText(startedAt, 64)) return null;
  if (endedAt !== null && !isText(endedAt, 64)) return null;
  if (!oneOf(RUN_STATUSES, status) || !isText(engine, 64) || engine === '') return null;
  if (model !== null && !isText(model, 128)) return null;
  if (purpose !== 'foreground' && purpose !== 'background') return null;
  if (botId !== undefined && botId !== null && (!isText(botId, 128) || botId === '')) return null;
  if (!TOKEN_FIELDS.every((f) => isCount(raw[f]))) return null;
  if (costUsd !== null && !isUsd(costUsd)) return null;
  if (costSource !== null && costSource !== 'result' && costSource !== 'otel') return null;
  if (otelCostUsd !== null && !isUsd(otelCostUsd)) return null;
  if (!oneOf(RECONCILIATIONS, reconciliation)) return null;
  const said = raw.costStatus;
  if (said !== undefined && !oneOf(COST_STATUSES, said)) return null;
  // A cost status that contradicts the cost itself is off-shape: unknown never carries dollars.
  if (said === 'unknown' && costUsd !== null) return null;
  if ((said === 'reported' || said === 'estimated') && costUsd === null) return null;
  const planUnits = readPlanUnits(raw.planUnits);
  if (planUnits === null) return null;
  const list = raw.listPriceUsd;
  // A list price belongs only to a run with no cost of its own.
  if (list !== undefined && list !== null && (!isUsd(list) || costUsd !== null)) return null;
  const costStatus: CostStatus = said ?? (costUsd === null ? 'unknown' : costSource === 'otel' ? 'estimated' : 'reported');
  return {
    runId,
    startedAt,
    endedAt,
    status,
    engine,
    model,
    purpose,
    botId: typeof botId === 'string' ? botId : null,
    inputTokens: raw.inputTokens as number,
    outputTokens: raw.outputTokens as number,
    cacheReadTokens: raw.cacheReadTokens as number,
    cacheWriteTokens: raw.cacheWriteTokens as number,
    tokens: raw.tokens as number,
    costUsd,
    costSource,
    otelCostUsd,
    reconciliation,
    costStatus,
    planUnits,
    listPriceUsd: isUsd(list) ? list : null,
  };
}

/** Check one entry of usage.daily. Anything off-shape is null. */
export function readUsageDay(raw: unknown): UsageDayView | null {
  if (!isRecord(raw)) return null;
  const { day, costUsd, backgroundCostUsd, runs, costEstimated, uncostedRuns } = raw;
  if (costEstimated !== undefined && typeof costEstimated !== 'boolean') return null;
  if (uncostedRuns !== undefined && !isCount(uncostedRuns)) return null;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  if (!TOKEN_FIELDS.every((f) => isCount(raw[f])) || !isUsd(costUsd) || !isUsd(backgroundCostUsd) || !isCount(runs)) {
    return null;
  }
  return {
    day,
    tokens: raw.tokens as number,
    inputTokens: raw.inputTokens as number,
    outputTokens: raw.outputTokens as number,
    cacheReadTokens: raw.cacheReadTokens as number,
    cacheWriteTokens: raw.cacheWriteTokens as number,
    costUsd,
    backgroundCostUsd,
    runs,
    costEstimated: costEstimated ?? false,
    uncostedRuns: uncostedRuns ?? 0,
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Check one entry of usage.bots (P12-O4). Anything off-shape is null. */
export function readUsageBot(raw: unknown): UsageBotView | null {
  if (!isRecord(raw)) return null;
  const { botId, runs, costUsd, backgroundCostUsd, costEstimated, uncostedRuns } = raw;
  if (botId !== null && (!isText(botId, 128) || botId === '')) return null;
  if (!TOKEN_FIELDS.every((f) => isCount(raw[f])) || !isCount(runs) || !isCount(uncostedRuns)) return null;
  if (!isUsd(costUsd) || !isUsd(backgroundCostUsd) || typeof costEstimated !== 'boolean') return null;
  return {
    botId,
    runs,
    tokens: raw.tokens as number,
    inputTokens: raw.inputTokens as number,
    outputTokens: raw.outputTokens as number,
    cacheReadTokens: raw.cacheReadTokens as number,
    cacheWriteTokens: raw.cacheWriteTokens as number,
    costUsd,
    backgroundCostUsd,
    costEstimated,
    uncostedRuns,
  };
}

/** Check the usage.week answer (P12-O4). Anything off-shape is null. */
export function readUsageWeek(raw: unknown): UsageWeekView | null {
  if (!isRecord(raw)) return null;
  const { from, to, costUsd, tokens, runs, costEstimated, uncostedRuns, previousCostUsd, previousTokens, capUsd } = raw;
  if (typeof from !== 'string' || !DAY.test(from) || typeof to !== 'string' || !DAY.test(to)) return null;
  if (!isUsd(costUsd) || !isUsd(previousCostUsd) || (capUsd !== null && !isUsd(capUsd))) return null;
  if (!isCount(tokens) || !isCount(runs) || !isCount(uncostedRuns) || !isCount(previousTokens)) return null;
  if (typeof costEstimated !== 'boolean') return null;
  return { from, to, costUsd, tokens, runs, costEstimated, uncostedRuns, previousCostUsd, previousTokens, capUsd };
}

/** Check one entry of usage.engines (P3-F1). Anything off-shape is null. */
export function readUsageEngine(raw: unknown): UsageEngineView | null {
  if (!isRecord(raw)) return null;
  const { engine, model, runs, costedRuns, costUsd, costEstimated } = raw;
  if (!isText(engine, 64) || engine === '' || !isText(model, 128)) return null;
  if (!isCount(runs) || !isCount(costedRuns) || costedRuns > runs || !isUsd(costUsd) || typeof costEstimated !== 'boolean') return null;
  return { engine, model, runs, costedRuns, costUsd, costEstimated };
}

/** The data of an { ok: true, data } answer, or undefined for an error, a throw or a bad envelope. */
async function ask(call: () => Promise<unknown>): Promise<unknown> {
  try {
    const answer = await call();
    return isRecord(answer) && answer.ok === true ? answer.data : undefined;
  } catch {
    return undefined;
  }
}

function readList<T>(data: unknown, key: string, read: (raw: unknown) => T | null): T[] | null {
  if (!isRecord(data) || !Array.isArray(data[key])) return null;
  const list = (data[key] as unknown[]).map(read);
  return list.some((x) => x === null) ? null : (list as T[]);
}

/** The last `days` local days, oldest first; null when main has no usable answer. */
export async function fetchUsageDaily(bridge: MajarraBridge, days: number = USAGE_DAYS): Promise<UsageDayView[] | null> {
  const data = await ask(() => bridge.invoke('usage.daily', { days }));
  return readList(data, 'days', readUsageDay);
}

/** One thread's runs, oldest first; null when main has no usable answer. */
export async function fetchUsageRuns(bridge: MajarraBridge, threadId: string): Promise<UsageRun[] | null> {
  const data = await ask(() => bridge.invoke('usage.runs', { threadId }));
  return readList(data, 'runs', readUsageRun);
}

/**
 * Runs of the most recently active threads, newest first, each with its thread title and bot
 * name. usage.runs is per thread, so this reads up to USAGE_THREADS threads at once. A thread
 * whose runs fail to load is left out; the whole read is null only when thread.list fails.
 */
export async function fetchRecentRuns(
  bridge: MajarraBridge,
  limit: number = USAGE_THREADS,
): Promise<UsageRunView[] | null> {
  const [threadList, botList] = await Promise.all([listThreads(bridge), listBots(bridge)]);
  if (!threadList.ok) return null;
  const bots = new Map<string, BotSummary>(botList.ok ? botList.bots.map((b) => [b.id, b]) : []);
  const threads: ThreadSummary[] = threadList.threads.slice(0, limit);
  const perThread = await Promise.all(
    threads.map(async (thread) => {
      const runs = (await fetchUsageRuns(bridge, thread.id)) ?? [];
      // A room thread's runs belong to its members: each run names its own bot (P2-Q1).
      const nameOf = (id: string | null) => (id ? (bots.get(id)?.name ?? null) : null);
      return runs.map(
        (run): UsageRunView => ({
          ...run,
          threadId: thread.id,
          threadTitle: thread.title,
          // Display grouping only: a run that does not name its bot still joins its thread's
          // bot — the ledger rows themselves are untouched.
          botId: run.botId ?? thread.botId ?? null,
          botName: nameOf(run.botId ?? thread.botId ?? null),
        }),
      );
    }),
  );
  return perThread.flat().sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/**
 * P12-O4: totals per bot over the last `days` days, each with its bot's name, and the weekly
 * meter. Null when either answer is missing or off-shape; a failed bot list only drops the names.
 */
export async function fetchBotUsage(
  bridge: MajarraBridge,
  days: number = USAGE_BOT_DAYS,
): Promise<{ bots: UsageBotRowView[]; week: UsageWeekView } | null> {
  const [botsData, weekData, botList] = await Promise.all([
    ask(() => bridge.invoke('usage.bots', { days })),
    ask(() => bridge.invoke('usage.week', {})),
    listBots(bridge),
  ]);
  const bots = readList(botsData, 'bots', readUsageBot);
  const week = readUsageWeek(weekData);
  if (!bots || !week) return null;
  const names = new Map<string, string>(botList.ok ? botList.bots.map((b) => [b.id, b.name]) : []);
  return { bots: bots.map((b) => ({ ...b, botName: b.botId === null ? null : (names.get(b.botId) ?? null) })), week };
}

/** P3-F1: runs and cost per engine and model over the last `days` days; null when main has no usable answer. */
export async function fetchEngineUsage(bridge: MajarraBridge, days: number = USAGE_ENGINE_DAYS): Promise<UsageEngineView[] | null> {
  const data = await ask(() => bridge.invoke('usage.engines', { days }));
  return readList(data, 'engines', readUsageEngine);
}

/** P5-F1: the ranges the usage dashboard offers, in days. */
export const USAGE_RANGES = Object.freeze([7, 30, 90] as const);
export type UsageRange = (typeof USAGE_RANGES)[number];
/** The range the dashboard opens on. */
export const USAGE_RANGE_DEFAULT: UsageRange = 30;

/**
 * P5-F1: one day of the dashboard (usage.series, mirroring usageSeriesDaySchema). cacheShare is
 * cache read over all input tokens, null on a day with no input; failedRuns counts runs that
 * ended in error.
 */
export interface UsageSeriesDayView {
  day: string;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  costEstimated: boolean;
  uncostedRuns: number;
  runs: number;
  failedRuns: number;
  cacheShare: number | null;
}

/** Check one entry of usage.series (P5-F1). Anything off-shape is null. */
export function readUsageSeriesDay(raw: unknown): UsageSeriesDayView | null {
  if (!isRecord(raw)) return null;
  const { day, costUsd, costEstimated, uncostedRuns, runs, failedRuns, cacheShare } = raw;
  if (typeof day !== 'string' || !DAY.test(day)) return null;
  if (!TOKEN_FIELDS.every((f) => isCount(raw[f])) || !isUsd(costUsd) || typeof costEstimated !== 'boolean') return null;
  if (!isCount(uncostedRuns) || !isCount(runs) || !isCount(failedRuns)) return null;
  if (cacheShare !== null && !(typeof cacheShare === 'number' && cacheShare >= 0 && cacheShare <= 1)) return null;
  return {
    day,
    tokens: raw.tokens as number,
    inputTokens: raw.inputTokens as number,
    outputTokens: raw.outputTokens as number,
    cacheReadTokens: raw.cacheReadTokens as number,
    cacheWriteTokens: raw.cacheWriteTokens as number,
    costUsd,
    costEstimated,
    uncostedRuns,
    runs,
    failedRuns,
    cacheShare,
  };
}

/**
 * P9-F1: one thread's tokens over a period (usage.threads, mirroring usageThreadSchema): the
 * threads that used the most tokens. cacheShare is cache read over all input tokens, null with no
 * input. The title is the person's own, shown as is.
 */
export interface UsageThreadView {
  threadId: string;
  title: string;
  runs: number;
  tokens: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheShare: number | null;
}

const isShare = (v: unknown): v is number | null => v === null || (typeof v === 'number' && v >= 0 && v <= 1);

/** Check one entry of usage.threads (P9-F1). Anything off-shape is null. */
export function readUsageThread(raw: unknown): UsageThreadView | null {
  if (!isRecord(raw)) return null;
  const { threadId, title, runs, tokens, inputTokens, cacheReadTokens, cacheWriteTokens, cacheShare } = raw;
  if (!isText(threadId, 128) || threadId === '' || !isText(title, 200)) return null;
  if (![runs, tokens, inputTokens, cacheReadTokens, cacheWriteTokens].every(isCount) || !isShare(cacheShare)) return null;
  return {
    threadId,
    title,
    runs: runs as number,
    tokens: tokens as number,
    inputTokens: inputTokens as number,
    cacheReadTokens: cacheReadTokens as number,
    cacheWriteTokens: cacheWriteTokens as number,
    cacheShare,
  };
}

/** P9-F1: the threads that used the most tokens over the last `days` days; null when main has no usable answer. */
export async function fetchThreadUsage(bridge: MajarraBridge, days: number): Promise<UsageThreadView[] | null> {
  const data = await ask(() => bridge.invoke('usage.threads', { days }));
  return readList(data, 'threads', readUsageThread);
}

/** P9-F1: the ways to save tokens that are built, each off by default (settings.*TokenSavings). */
export interface TokenSavingsView {
  toolOutputStore: boolean;
  outputTrim: boolean;
}

/** One settings.getTokenSavings / settings.setTokenSavings answer: exactly { toolOutputStore, outputTrim }. */
export function readTokenSavings(raw: unknown): TokenSavingsView | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 2) return null;
  if (typeof raw.toolOutputStore !== 'boolean' || typeof raw.outputTrim !== 'boolean') return null;
  return { toolOutputStore: raw.toolOutputStore, outputTrim: raw.outputTrim };
}

export type TokenSavingsResult = { ok: true; savings: TokenSavingsView } | { ok: false; code: string };

async function savingsAnswer(run: () => Promise<unknown>): Promise<TokenSavingsResult> {
  let reply: unknown;
  try {
    reply = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!reply.ok) {
    const code = isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const savings = readTokenSavings(reply.data);
  return savings === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, savings };
}

/** An older main has no such channel: answered as NOT_IMPLEMENTED, so the block stays out of the way. */
export function getTokenSavings(bridge: MajarraBridge): Promise<TokenSavingsResult> {
  if (!bridge.channels.includes('settings.getTokenSavings')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return savingsAnswer(() => bridge.invoke('settings.getTokenSavings', {}));
}

export function setTokenSavings(bridge: MajarraBridge, savings: TokenSavingsView): Promise<TokenSavingsResult> {
  return savingsAnswer(() => bridge.invoke('settings.setTokenSavings', {
      toolOutputStore: savings.toolOutputStore,
      outputTrim: savings.outputTrim,
    }));
}

/** P5-F1: the last `days` local days of the dashboard, oldest first; null when main has no usable answer. */
export async function fetchUsageSeries(bridge: MajarraBridge, days: number): Promise<UsageSeriesDayView[] | null> {
  const data = await ask(() => bridge.invoke('usage.series', { days }));
  return readList(data, 'days', readUsageSeriesDay);
}
