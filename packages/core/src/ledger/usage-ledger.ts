import type { DatabaseSync } from 'node:sqlite';
import { isSubscriptionEngine } from '../engines/engine-policy.js';
import { listPriceUsd } from './prices.js';
import {
  USAGE_BOTS_MAX,
  USAGE_ENGINES_MAX,
  USAGE_THREADS_MAX,
  USAGE_WEEK_DAYS,
  type CapScope,
  type CostStatus,
  type EnginePlanUnits,
  type PlanUnit,
  type PlanUnitAmount,
  type UsageBot,
  type UsageDay,
  type UsageEngine,
  type UsageReconciliation,
  type UsageRun,
  type UsageSeriesDay,
  type UsageThread,
  type UsageToday,
  type UsageWeek,
} from '@majarra/shared';

/**
 * P1-B5 usage ledger (PLAN AC3): exact tokens and cost per run, per local day.
 *
 * - Truth is the run's own stream-json `result` usage (`source = 'result'`, or `'api'` for API-key
 *   engines later): input, output, cache read and cache write tokens exactly as recorded, and the
 *   CLI's per-turn cost (its running total minus the previous turn's, see ClaudeStreamMapper).
 * - Claude Code's OTel counters (`source = 'otel'`, P0-B6) are a cross-check per run: OTel cost
 *   within ±2% of the result cost is a `match`. When the result carried no cost the OTel cost is
 *   used and marked as such; when no result reached us at all (a cancelled turn) the run is
 *   counted from OTel alone. The two are never added together.
 * - OTel rows with no run are never counted: they cannot be reconciled, and a deleted run leaves
 *   both its rows behind with run_id NULL.
 * - A run belongs to the local day it started on; a row with no run (background jobs) to the
 *   local day it was written. usage_daily holds one row per day, bot, engine, model and purpose,
 *   rebuilt from usage_event in one transaction, so a rollup can be repeated at will.
 * - P3-B11: every run carries a cost status. `reported` is the engine's own bill; `estimated` is
 *   OTel's figure or a cost the engine marked as its estimate; `unknown` means nothing reported a
 *   cost, and that run is left out of a total rather than counted as $0. Plan units (premium
 *   requests, ACUs, credits) are summed as reported, per run and per day and engine, and never
 *   turned into dollars.
 */

/** OTel cost within this share of the result cost is a match. */
export const RECONCILE_TOLERANCE = 0.02;

/** Costs are summed as whole nano-dollars, so a total is the exact decimal sum of its rows. */
const NANO = 1e9;
const toNano = (usd: number): number => Math.round(usd * NANO);
const fromNano = (nano: number): number => nano / NANO;

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Null when no row of this source carried a cost. */
  costUsd: number | null;
  /** P3-B11: a row with a cost marked it as the engine's own estimate. */
  costEstimated?: boolean;
}

export interface ReconciledUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  tokens: number;
  costUsd: number | null;
  costSource: 'result' | 'otel' | null;
  otelCostUsd: number | null;
  reconciliation: UsageReconciliation;
  /** P3-B11: reported, estimated (OTel or the engine's own estimate) or unknown (no cost at all). */
  costStatus: CostStatus;
}

const tokensOf = (t: UsageTotals): number => t.inputTokens + t.outputTokens + t.cacheReadTokens + t.cacheWriteTokens;

const within = (value: number, reference: number): boolean =>
  // The nano-dollar slack keeps 0 vs 0 a match and float noise out of the comparison.
  Math.abs(value - reference) <= reference * RECONCILE_TOLERANCE + 1e-9;

/**
 * One run's usage from its result totals and its OTel totals (either may be missing). Tokens come
 * from the result when there is one; cost from the result, else OTel. Null when neither exists.
 */
export function reconcileRun(result: UsageTotals | null, otel: UsageTotals | null): ReconciledUsage | null {
  if (result === null && otel === null) return null;
  const base = result ?? (otel as UsageTotals);
  const otelCostUsd = otel?.costUsd ?? null;
  let costUsd: number | null;
  let costSource: 'result' | 'otel' | null;
  if (result?.costUsd != null) {
    costUsd = result.costUsd;
    costSource = 'result';
  } else if (otelCostUsd !== null) {
    costUsd = otelCostUsd;
    costSource = 'otel';
  } else {
    costUsd = null;
    costSource = null;
  }
  let reconciliation: UsageReconciliation;
  if (result === null) reconciliation = 'otel_only';
  else if (otel === null) reconciliation = 'result_only';
  else if (result.costUsd !== null && otelCostUsd !== null) {
    reconciliation = within(otelCostUsd, result.costUsd) ? 'match' : 'mismatch';
  } else {
    // No cost on one side: the token counts are what can still be compared.
    reconciliation = within(tokensOf(otel), tokensOf(result)) ? 'match' : 'mismatch';
  }
  let costStatus: CostStatus = 'unknown';
  if (costSource === 'otel') costStatus = 'estimated';
  else if (costSource === 'result') costStatus = result?.costEstimated === true ? 'estimated' : 'reported';
  return {
    inputTokens: base.inputTokens,
    outputTokens: base.outputTokens,
    cacheReadTokens: base.cacheReadTokens,
    cacheWriteTokens: base.cacheWriteTokens,
    tokens: tokensOf(base),
    costUsd,
    costSource,
    otelCostUsd,
    reconciliation,
    costStatus,
  };
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/** The local calendar day of `at`, as YYYY-MM-DD. */
export function localDay(at: Date): string {
  return `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The UTC instants (ISO, as stored) where local day `day` starts and the next one starts. */
export function localDayBounds(day: string): { start: string; end: string } {
  const m = DAY_PATTERN.exec(day);
  if (!m) throw new RangeError('Day must be YYYY-MM-DD');
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  return { start: new Date(y, mo, d).toISOString(), end: new Date(y, mo, d + 1).toISOString() };
}

/** The local day `offset` days from `at` (negative: earlier). DST-safe: calendar arithmetic. */
function shiftDay(at: Date, offset: number): string {
  return localDay(new Date(at.getFullYear(), at.getMonth(), at.getDate() + offset));
}

export interface UsageLedgerOptions {
  db: DatabaseSync;
  now?: () => Date;
  /** The person's daily cap in USD; null while none is set (P2-B5 brings the setting). */
  capUsd?: () => number | null;
}

interface SourceRow {
  run_id: string;
  kind: 'result' | 'otel';
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  cost: number | null;
  /** 1 when a row with a cost marked it as an estimate. */
  estimated: number;
  model: string | null;
  purpose: 'foreground' | 'background';
}

interface RunRow {
  id: string;
  /** The room of the run's thread (P2-B7 room caps); null outside rooms. */
  room_id: string | null;
  /** The routine that started the run (P5-B1 routine caps); null for a person's message. */
  routine_id: string | null;
  bot_id: string | null;
  engine: string;
  model: string | null;
  status: UsageRun['status'];
  started_at: string;
  ended_at: string | null;
}

interface RunUsage {
  usage: ReconciledUsage;
  model: string | null;
  purpose: 'foreground' | 'background';
}

interface DailyKey {
  bot: string;
  engine: string;
  model: string;
  purpose: 'foreground' | 'background';
}

interface DailyAcc extends DailyKey {
  runs: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costNano: number;
  otelCostRuns: number;
  estimatedCostRuns: number;
  unknownCostRuns: number;
  /** P5-B5: unknown-cost runs at list price, and how many runs that covers. */
  listNano: number;
  listRuns: number;
}

/** Plan units in a stable order: engine, then the unit's place in PLAN_UNITS. */
const UNIT_ORDER: Record<PlanUnit, number> = { premium_request: 0, acu: 1, credit: 2 };
const byUnit = (a: { unit: PlanUnit }, b: { unit: PlanUnit }): number => UNIT_ORDER[a.unit] - UNIT_ORDER[b.unit];

/** Rounded to millionths, so summed fractions of a unit print without float noise. */
const roundUnits = (amount: number): number => Math.round(amount * 1e6) / 1e6;

/** Per-run sums of each kind of row; 'api' rows are authoritative like 'result' ones. */
const SOURCE_SUMS = `
  SELECT u.run_id AS run_id,
         CASE u.source WHEN 'otel' THEN 'otel' ELSE 'result' END AS kind,
         SUM(u.input_tokens) AS input, SUM(u.output_tokens) AS output,
         SUM(u.cache_read_tokens) AS cache_read, SUM(u.cache_write_tokens) AS cache_write,
         CASE WHEN COUNT(u.cost_usd) = 0 THEN NULL ELSE SUM(u.cost_usd) END AS cost,
         MAX(CASE WHEN u.cost_usd IS NULL THEN 0 ELSE u.cost_estimated END) AS estimated,
         MIN(u.model) AS model, MAX(u.purpose) AS purpose
  FROM usage_event u`;

/** The rollup lines of a range of local days (daily(), series()). */
const DAILY_SQL = `
  SELECT day, purpose, runs, input_tokens AS input, output_tokens AS output, cache_read_tokens AS cache_read,
         cache_write_tokens AS cache_write, cost_usd AS cost, estimated_cost_runs AS estimated,
         unknown_cost_runs AS unknown
  FROM usage_daily WHERE day >= ? AND day <= ? ORDER BY day, purpose, bot_id, engine, model`;

/** P5-F1: start times of the runs that ended in error in a range of instants (run_started index). */
const FAILED_SQL = `SELECT started_at AS at FROM run WHERE started_at >= ? AND started_at < ? AND status = 'error'`;

export class UsageLedger {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  readonly #capUsd: () => number | null;

  constructor(options: UsageLedgerOptions) {
    this.#db = options.db;
    this.#now = options.now ?? (() => new Date());
    this.#capUsd = options.capUsd ?? (() => null);
  }

  /** Rebuild usage_daily for one local day from usage_event, in one transaction. Idempotent. */
  rollupDay(day: string): void {
    const { start, end } = localDayBounds(day);
    const accs = new Map<string, DailyAcc>();
    const add = (key: DailyKey, u: ReconciledUsage): void => {
      const id = JSON.stringify([key.bot, key.engine, key.model, key.purpose]);
      let acc = accs.get(id);
      if (!acc) {
        acc = { ...key, runs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costNano: 0, otelCostRuns: 0, estimatedCostRuns: 0, unknownCostRuns: 0, listNano: 0, listRuns: 0 };
        accs.set(id, acc);
      }
      acc.runs += 1;
      acc.input += u.inputTokens;
      acc.output += u.outputTokens;
      acc.cacheRead += u.cacheReadTokens;
      acc.cacheWrite += u.cacheWriteTokens;
      acc.costNano += u.costUsd === null ? 0 : toNano(u.costUsd);
      if (u.costSource === 'otel') acc.otelCostRuns += 1;
      if (u.costStatus === 'estimated') acc.estimatedCostRuns += 1;
      if (u.costStatus === 'unknown') {
        acc.unknownCostRuns += 1;
        // P5-B5: what it would have cost at list price, kept apart from the cost.
        const list = listPriceUsd(key.model, u);
        if (list !== null) {
          acc.listNano += toNano(list);
          acc.listRuns += 1;
        }
      }
    };

    const runs = this.#db
      .prepare(
        `SELECT r.id AS id, t.room_id AS room_id, rr.routine_id AS routine_id, r.bot_id AS bot_id, r.engine AS engine,
                r.model AS model, r.status AS status, r.started_at AS started_at, r.ended_at AS ended_at
         FROM run r LEFT JOIN thread t ON t.id = r.thread_id LEFT JOIN routine_run rr ON rr.run_id = r.id
         WHERE r.started_at >= ? AND r.started_at < ? ORDER BY r.id`,
      )
      .all(start, end) as unknown as RunRow[];
    // P2-B7: each cap scope's foreground spend (cap_spend_daily): rooms by thread, routines (P5-B1)
    // by their run → routine link (routine_run).
    const scopes = new Map<string, { scope: CapScope; id: string; runs: number; costNano: number }>();
    const addScope = (scope: CapScope, id: string, u: ReconciledUsage): void => {
      const key = JSON.stringify([scope, id]);
      const acc = scopes.get(key) ?? { scope, id, runs: 0, costNano: 0 };
      acc.runs += 1;
      acc.costNano += u.costUsd === null ? 0 : toNano(u.costUsd);
      scopes.set(key, acc);
    };
    const usage = this.#usageByRun(
      `${SOURCE_SUMS} JOIN run r ON r.id = u.run_id WHERE r.started_at >= ? AND r.started_at < ? GROUP BY u.run_id, kind`,
      start,
      end,
    );
    for (const run of runs) {
      const u = usage.get(run.id);
      if (!u) continue;
      add({ bot: run.bot_id ?? '', engine: run.engine, model: u.model ?? run.model ?? '', purpose: u.purpose }, u.usage);
      // Subscriptions (owner, 2026-12-19): a run on the person's own plan spends limits, not money,
      // so it never counts toward a room's or routine's daily money cap.
      const money = u.purpose === 'foreground' && !isSubscriptionEngine(run.engine);
      if (money && run.room_id !== null) addScope('room', run.room_id, u.usage);
      if (money && run.routine_id !== null) addScope('routine', run.routine_id, u.usage);
    }

    // Rows with no run: background jobs. Each row is its own unit; OTel ones are never counted.
    const loose = this.#db
      .prepare(
        `SELECT bot_id, engine, model, purpose, input_tokens AS input, output_tokens AS output,
                cache_read_tokens AS cache_read, cache_write_tokens AS cache_write, cost_usd AS cost,
                CASE WHEN cost_usd IS NULL THEN 0 ELSE cost_estimated END AS estimated
         FROM usage_event WHERE run_id IS NULL AND source != 'otel' AND created_at >= ? AND created_at < ?
         ORDER BY created_at, id`,
      )
      .all(start, end) as unknown as (Omit<SourceRow, 'run_id' | 'kind'> & { bot_id: string | null; engine: string })[];
    for (const row of loose) {
      const u = reconcileRun(totalsOf(row), null);
      if (u) add({ bot: row.bot_id ?? '', engine: row.engine, model: row.model ?? '', purpose: row.purpose }, u);
    }

    // P3-B11: plan units per engine, bucketed like the runs above (by run start, else by row).
    const units = this.#db
      .prepare(
        `SELECT engine, unit, SUM(amount) AS amount FROM (
           SELECT r.engine AS engine, u.plan_unit AS unit, u.plan_units AS amount
           FROM usage_event u JOIN run r ON r.id = u.run_id
           WHERE r.started_at >= ? AND r.started_at < ? AND u.source != 'otel' AND u.plan_unit IS NOT NULL
           UNION ALL
           SELECT engine, plan_unit, plan_units FROM usage_event
           WHERE run_id IS NULL AND source != 'otel' AND plan_unit IS NOT NULL AND created_at >= ? AND created_at < ?
         ) GROUP BY engine, unit`,
      )
      .all(start, end, start, end) as { engine: string; unit: PlanUnit; amount: number }[];

    this.#transaction(() => {
      this.#db.prepare('DELETE FROM usage_daily WHERE day = ?').run(day);
      const insert = this.#db.prepare(
        `INSERT INTO usage_daily (day, bot_id, engine, model, purpose, runs, input_tokens, output_tokens,
           cache_read_tokens, cache_write_tokens, cost_usd, otel_cost_runs, estimated_cost_runs, unknown_cost_runs,
           list_price_usd, list_priced_runs)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const a of accs.values()) {
        insert.run(
          day, a.bot, a.engine, a.model, a.purpose, a.runs, a.input, a.output, a.cacheRead, a.cacheWrite,
          fromNano(a.costNano), a.otelCostRuns, a.estimatedCostRuns, a.unknownCostRuns, fromNano(a.listNano), a.listRuns,
        );
      }
      this.#db.prepare('DELETE FROM usage_units_daily WHERE day = ?').run(day);
      const unit = this.#db.prepare('INSERT INTO usage_units_daily (day, engine, unit, amount) VALUES (?, ?, ?, ?)');
      for (const u of units) unit.run(day, u.engine, u.unit, roundUnits(u.amount));
      this.#db.prepare('DELETE FROM cap_spend_daily WHERE day = ?').run(day);
      const scoped = this.#db.prepare('INSERT INTO cap_spend_daily (day, scope, scope_id, runs, cost_usd) VALUES (?, ?, ?, ?, ?)');
      for (const a of scopes.values()) scoped.run(day, a.scope, a.id, a.runs, fromNano(a.costNano));
    });
  }

  /**
   * Usage rows for a run were written or the run ended: roll its start day up again. Null (a row
   * with no run, e.g. a background job) rolls today up. Returns the day rolled up.
   */
  runChanged(runId: string | null): string {
    let day = localDay(this.#now());
    if (runId !== null) {
      const row = this.#db.prepare('SELECT started_at FROM run WHERE id = ?').get(runId) as { started_at: string } | undefined;
      const started = row ? new Date(row.started_at) : null;
      if (started && !Number.isNaN(started.getTime())) day = localDay(started);
    }
    this.rollupDay(day);
    return day;
  }

  /**
   * At app start: rebuild every day that has usage when the rollup is empty (a new install or the
   * first start after migration 6), else today and yesterday (runs cut off by a quit or crash).
   */
  refreshOnStart(): void {
    const now = this.#now();
    const empty = this.#db.prepare('SELECT 1 FROM usage_daily LIMIT 1').get() === undefined;
    const days = new Set<string>([shiftDay(now, -1), localDay(now)]);
    if (empty) {
      const stamps = this.#db
        .prepare(
          `SELECT DISTINCT r.started_at AS at FROM usage_event u JOIN run r ON r.id = u.run_id
           UNION SELECT DISTINCT created_at AS at FROM usage_event WHERE run_id IS NULL AND source != 'otel'`,
        )
        .all() as { at: string }[];
      for (const { at } of stamps) {
        const d = new Date(at);
        if (!Number.isNaN(d.getTime())) days.add(localDay(d));
      }
    }
    for (const day of [...days].sort()) this.rollupDay(day);
  }

  /** Today's totals (local day), from the rollup. */
  today(): UsageToday {
    const day = localDay(this.#now());
    const rows = this.#db
      .prepare(
        `SELECT purpose, input_tokens + output_tokens + cache_read_tokens + cache_write_tokens AS tokens, cost_usd AS cost,
                estimated_cost_runs AS estimated, unknown_cost_runs AS unknown, list_price_usd AS list, list_priced_runs AS listed
         FROM usage_daily WHERE day = ? ORDER BY purpose, bot_id, engine, model`,
      )
      .all(day) as { purpose: string; tokens: number; cost: number; estimated: number; unknown: number; list: number; listed: number }[];
    let tokens = 0;
    let costNano = 0;
    let backgroundNano = 0;
    let estimated = 0;
    let uncostedRuns = 0;
    let listNano = 0;
    let listedRuns = 0;
    for (const r of rows) {
      listNano += toNano(r.list);
      listedRuns += r.listed;
      tokens += r.tokens;
      costNano += toNano(r.cost);
      if (r.purpose === 'background') backgroundNano += toNano(r.cost);
      estimated += r.estimated;
      uncostedRuns += r.unknown;
    }
    return {
      tokens,
      costUsd: fromNano(costNano),
      backgroundCostUsd: fromNano(backgroundNano),
      capUsd: this.#capUsd(),
      costEstimated: estimated > 0,
      uncostedRuns,
      ...(listedRuns > 0 && { listPriceUsd: fromNano(listNano), listPricedRuns: listedRuns }),
      planUnits: this.#unitsOf(day),
    };
  }

  /** The last `days` local days (1..90), today included, oldest first; days without usage are zeros. */
  daily(days: number): UsageDay[] {
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new RangeError('days must be 1..90');
    const now = this.#now();
    const list = Array.from({ length: days }, (_, i) => shiftDay(now, i - days + 1));
    const rows = this.#db
      .prepare(DAILY_SQL)
      .all(list[0] ?? '', list.at(-1) ?? '') as {
      day: string;
      purpose: string;
      runs: number;
      input: number;
      output: number;
      cache_read: number;
      cache_write: number;
      cost: number;
      estimated: number;
      unknown: number;
    }[];
    const byDay = new Map(
      list.map((day) => [day, { day, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costNano: 0, bgNano: 0, runs: 0, estimated: 0, unknown: 0 }]),
    );
    for (const r of rows) {
      const acc = byDay.get(r.day);
      if (!acc) continue;
      acc.input += r.input;
      acc.output += r.output;
      acc.cacheRead += r.cache_read;
      acc.cacheWrite += r.cache_write;
      acc.costNano += toNano(r.cost);
      if (r.purpose === 'background') acc.bgNano += toNano(r.cost);
      acc.runs += r.runs;
      acc.estimated += r.estimated;
      acc.unknown += r.unknown;
    }
    return [...byDay.values()].map((a) => ({
      day: a.day,
      tokens: a.input + a.output + a.cacheRead + a.cacheWrite,
      inputTokens: a.input,
      outputTokens: a.output,
      cacheReadTokens: a.cacheRead,
      cacheWriteTokens: a.cacheWrite,
      costUsd: fromNano(a.costNano),
      backgroundCostUsd: fromNano(a.bgNano),
      runs: a.runs,
      costEstimated: a.estimated > 0,
      uncostedRuns: a.unknown,
    }));
  }

  /**
   * P5-F1: the usage dashboard's series over the last `days` local days (1..90), today included,
   * oldest first. Tokens, cost and runs are daily()'s own; cacheShare is cache read tokens over all
   * input tokens (input + cache read + cache write), null on a day with none; failedRuns counts the
   * runs that started that local day and ended in error, whether or not they reported usage.
   */
  series(days: number): UsageSeriesDay[] {
    const list = this.daily(days);
    const first = list[0]?.day;
    const last = list.at(-1)?.day;
    const failed = new Map<string, number>();
    if (first !== undefined && last !== undefined) {
      const rows = this.#db
        .prepare(FAILED_SQL)
        .all(localDayBounds(first).start, localDayBounds(last).end) as { at: string }[];
      for (const { at } of rows) {
        const when = new Date(at);
        if (Number.isNaN(when.getTime())) continue;
        const day = localDay(when);
        failed.set(day, (failed.get(day) ?? 0) + 1);
      }
    }
    return list.map((d) => {
      const prompt = d.inputTokens + d.cacheReadTokens + d.cacheWriteTokens;
      return {
        day: d.day,
        tokens: d.tokens,
        inputTokens: d.inputTokens,
        outputTokens: d.outputTokens,
        cacheReadTokens: d.cacheReadTokens,
        cacheWriteTokens: d.cacheWriteTokens,
        costUsd: d.costUsd,
        costEstimated: d.costEstimated ?? false,
        uncostedRuns: d.uncostedRuns ?? 0,
        runs: d.runs,
        failedRuns: failed.get(d.day) ?? 0,
        cacheShare: prompt > 0 ? d.cacheReadTokens / prompt : null,
      };
    });
  }

  /** P5-F1: the query plans of series(), so a test can see they search an index and never scan. */
  queryPlans(): string[] {
    const plan = (sql: string, ...args: string[]): string =>
      (this.#db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map((r) => r.detail).join('; ');
    return [plan(DAILY_SQL, 'a', 'b'), plan(FAILED_SQL, 'a', 'b')];
  }

  /**
   * P12-O4: totals per bot over the last `days` local days (1..90), today included, from the same
   * rollup as daily(), so the rows add up to daily() over those days. Plain chats and loose
   * background rows are the null bot. Most spent first, then most tokens, then by id.
   */
  bots(days: number): UsageBot[] {
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new RangeError('days must be 1..90');
    const now = this.#now();
    const byBot = this.#totalsByBot(shiftDay(now, 1 - days), localDay(now));
    return [...byBot.entries()]
      .map(([bot, a]) => ({ botId: bot === '' ? null : bot, ...a }))
      .sort(
        (x, y) =>
          y.costNano - x.costNano ||
          tokenSum(y) - tokenSum(x) ||
          (x.botId === null ? 1 : y.botId === null ? -1 : x.botId < y.botId ? -1 : x.botId > y.botId ? 1 : 0),
      )
      .slice(0, USAGE_BOTS_MAX)
      .map((a) => ({
        botId: a.botId,
        runs: a.runs,
        tokens: tokenSum(a),
        inputTokens: a.input,
        outputTokens: a.output,
        cacheReadTokens: a.cacheRead,
        cacheWriteTokens: a.cacheWrite,
        costUsd: fromNano(a.costNano),
        backgroundCostUsd: fromNano(a.bgNano),
        costEstimated: a.estimated > 0,
        uncostedRuns: a.unknown,
      }));
  }

  /**
   * P9-F1: tokens and cache share per thread over the last `days` local days (1..90), today
   * included, by each run's start like the rollup. Each run counts its reconciled usage (its
   * result numbers; OTel only when no result came), so a thread's runs add up to daily() for
   * those runs. Most tokens first, then by id; at most USAGE_THREADS_MAX threads. Runs only: a
   * background row with no run belongs to no thread.
   */
  threads(days: number): UsageThread[] {
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new RangeError('days must be 1..90');
    const now = this.#now();
    const start = localDayBounds(shiftDay(now, 1 - days)).start;
    const end = localDayBounds(localDay(now)).end;
    const runs = this.#db
      .prepare(
        `SELECT r.id AS id, r.thread_id AS thread_id, t.title AS title FROM run r JOIN thread t ON t.id = r.thread_id
         WHERE r.started_at >= ? AND r.started_at < ? ORDER BY r.id`,
      )
      .all(start, end) as { id: string; thread_id: string; title: string }[];
    const usage = this.#usageByRun(
      `${SOURCE_SUMS} JOIN run r ON r.id = u.run_id WHERE r.started_at >= ? AND r.started_at < ? GROUP BY u.run_id, kind`,
      start,
      end,
    );
    const byThread = new Map<string, { title: string; runs: number; input: number; output: number; cacheRead: number; cacheWrite: number }>();
    for (const run of runs) {
      const u = usage.get(run.id)?.usage;
      if (!u) continue;
      const acc = byThread.get(run.thread_id) ?? { title: run.title, runs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      acc.runs += 1;
      acc.input += u.inputTokens;
      acc.output += u.outputTokens;
      acc.cacheRead += u.cacheReadTokens;
      acc.cacheWrite += u.cacheWriteTokens;
      byThread.set(run.thread_id, acc);
    }
    return [...byThread.entries()]
      .map(([threadId, a]) => ({ threadId, a, tokens: tokenSum(a) }))
      .sort((x, y) => y.tokens - x.tokens || (x.threadId < y.threadId ? -1 : x.threadId > y.threadId ? 1 : 0))
      .slice(0, USAGE_THREADS_MAX)
      .map(({ threadId, a, tokens }) => {
        const prompt = a.input + a.cacheRead + a.cacheWrite;
        return {
          threadId,
          title: a.title,
          runs: a.runs,
          tokens,
          inputTokens: a.input,
          cacheReadTokens: a.cacheRead,
          cacheWriteTokens: a.cacheWrite,
          cacheShare: prompt > 0 ? a.cacheRead / prompt : null,
        };
      });
  }

  /**
   * P12-O4: the weekly meter. This week is today and the 6 local days before; the week before is
   * the 7 days ahead of it. The cap is seven times the daily cap, a guide and never a limit.
   */
  week(): UsageWeek {
    const now = this.#now();
    const from = shiftDay(now, 1 - USAGE_WEEK_DAYS);
    const to = localDay(now);
    const sum = (map: Map<string, BotAcc>): BotAcc => {
      const total = emptyBotAcc();
      for (const a of map.values()) {
        total.runs += a.runs;
        total.input += a.input;
        total.output += a.output;
        total.cacheRead += a.cacheRead;
        total.cacheWrite += a.cacheWrite;
        total.costNano += a.costNano;
        total.bgNano += a.bgNano;
        total.estimated += a.estimated;
        total.unknown += a.unknown;
      }
      return total;
    };
    const current = sum(this.#totalsByBot(from, to));
    const previous = sum(this.#totalsByBot(shiftDay(now, 1 - 2 * USAGE_WEEK_DAYS), shiftDay(now, -USAGE_WEEK_DAYS)));
    const cap = this.#capUsd();
    return {
      from,
      to,
      costUsd: fromNano(current.costNano),
      tokens: tokenSum(current),
      runs: current.runs,
      costEstimated: current.estimated > 0,
      uncostedRuns: current.unknown,
      previousCostUsd: fromNano(previous.costNano),
      previousTokens: tokenSum(previous),
      capUsd: cap === null ? null : fromNano(toNano(cap) * USAGE_WEEK_DAYS),
    };
  }

  /**
   * P3-F1: runs and cost per engine and model over the last `days` local days (1..90), today
   * included, foreground and background together, from the same rollup as daily(). costUsd sums
   * only the runs that reported a cost; costedRuns counts them, so an average never treats a run
   * with no cost as $0. Ordered by engine, then model.
   */
  engines(days: number): UsageEngine[] {
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new RangeError('days must be 1..90');
    const now = this.#now();
    const rows = this.#db
      .prepare(
        `SELECT engine, model, runs, unknown_cost_runs AS unknown, estimated_cost_runs AS estimated, cost_usd AS cost
         FROM usage_daily WHERE day >= ? AND day <= ? ORDER BY engine, model, day, bot_id, purpose`,
      )
      .all(shiftDay(now, 1 - days), localDay(now)) as { engine: string; model: string; runs: number; unknown: number; estimated: number; cost: number }[];
    const out = new Map<string, { engine: string; model: string; runs: number; unknown: number; estimated: number; costNano: number }>();
    for (const r of rows) {
      const key = JSON.stringify([r.engine, r.model]);
      const acc = out.get(key) ?? { engine: r.engine, model: r.model, runs: 0, unknown: 0, estimated: 0, costNano: 0 };
      acc.runs += r.runs;
      acc.unknown += r.unknown;
      acc.estimated += r.estimated;
      acc.costNano += toNano(r.cost);
      out.set(key, acc);
    }
    return [...out.values()].slice(0, USAGE_ENGINES_MAX).map((a) => ({
      engine: a.engine,
      model: a.model,
      runs: a.runs,
      costedRuns: Math.max(0, a.runs - a.unknown),
      costUsd: fromNano(a.costNano),
      costEstimated: a.estimated > 0,
    }));
  }

  /** Rollup rows from `from` to `to` (local days, both included), summed per bot ('' for none). */
  #totalsByBot(from: string, to: string): Map<string, BotAcc> {
    const rows = this.#db
      .prepare(
        `SELECT bot_id AS bot, purpose, runs, input_tokens AS input, output_tokens AS output,
                cache_read_tokens AS cache_read, cache_write_tokens AS cache_write, cost_usd AS cost,
                estimated_cost_runs AS estimated, unknown_cost_runs AS unknown
         FROM usage_daily WHERE day >= ? AND day <= ? ORDER BY bot_id, day, purpose, engine, model`,
      )
      .all(from, to) as {
      bot: string;
      purpose: string;
      runs: number;
      input: number;
      output: number;
      cache_read: number;
      cache_write: number;
      cost: number;
      estimated: number;
      unknown: number;
    }[];
    const out = new Map<string, BotAcc>();
    for (const r of rows) {
      const acc = out.get(r.bot) ?? emptyBotAcc();
      acc.runs += r.runs;
      acc.input += r.input;
      acc.output += r.output;
      acc.cacheRead += r.cache_read;
      acc.cacheWrite += r.cache_write;
      acc.costNano += toNano(r.cost);
      if (r.purpose === 'background') acc.bgNano += toNano(r.cost);
      acc.estimated += r.estimated;
      acc.unknown += r.unknown;
      out.set(r.bot, acc);
    }
    return out;
  }

  /** P3-B11: a day's plan units, per engine, from the rollup. */
  #unitsOf(day: string): EnginePlanUnits[] {
    const rows = this.#db
      .prepare('SELECT engine, unit, amount FROM usage_units_daily WHERE day = ? ORDER BY engine')
      .all(day) as unknown as EnginePlanUnits[];
    return rows
      .map((r) => ({ engine: r.engine, unit: r.unit, amount: r.amount }))
      .sort((a, b) => (a.engine === b.engine ? byUnit(a, b) : a.engine < b.engine ? -1 : 1));
  }

  /** P3-B11: plan units per run for the runs `sql` selects, each run's list in PLAN_UNITS order. */
  #unitsByRun(sql: string, ...args: string[]): Map<string, PlanUnitAmount[]> {
    const rows = this.#db.prepare(sql).all(...args) as { run_id: string; unit: PlanUnit; amount: number }[];
    const out = new Map<string, PlanUnitAmount[]>();
    for (const r of rows) {
      const list = out.get(r.run_id) ?? [];
      list.push({ unit: r.unit, amount: roundUnits(r.amount) });
      out.set(r.run_id, list);
    }
    for (const list of out.values()) list.sort(byUnit);
    return out;
  }

  /** The thread's runs that have usage, oldest first, each reconciled. */
  runs(threadId: string): UsageRun[] {
    const runs = this.#db
      .prepare(
        'SELECT id, bot_id, engine, model, status, started_at, ended_at FROM run WHERE thread_id = ? ORDER BY started_at, rowid',
      )
      .all(threadId) as unknown as RunRow[];
    const usage = this.#usageByRun(
      `${SOURCE_SUMS} JOIN run r ON r.id = u.run_id WHERE r.thread_id = ? GROUP BY u.run_id, kind`,
      threadId,
    );
    const units = this.#unitsByRun(
      `SELECT u.run_id AS run_id, u.plan_unit AS unit, SUM(u.plan_units) AS amount
       FROM usage_event u JOIN run r ON r.id = u.run_id
       WHERE r.thread_id = ? AND u.source != 'otel' AND u.plan_unit IS NOT NULL GROUP BY u.run_id, u.plan_unit`,
      threadId,
    );
    return runs.flatMap((run) => {
      const u = usage.get(run.id);
      if (!u) return [];
      const model = u.model ?? run.model;
      const list = u.usage.costStatus === 'unknown' ? listPriceUsd(model, u.usage) : null;
      return [
        {
          runId: run.id,
          startedAt: run.started_at,
          endedAt: run.ended_at,
          status: run.status,
          engine: run.engine,
          model,
          purpose: u.purpose,
          botId: run.bot_id,
          ...u.usage,
          ...(list !== null && { listPriceUsd: list }),
          planUnits: units.get(run.id) ?? [],
        },
      ];
    });
  }

  /** Reconciled usage per run for the runs `sql` selects (SOURCE_SUMS grouped by run and kind). */
  #usageByRun(sql: string, ...args: string[]): Map<string, RunUsage> {
    const rows = this.#db.prepare(sql).all(...args) as unknown as SourceRow[];
    const byRun = new Map<string, { result: SourceRow | null; otel: SourceRow | null }>();
    for (const row of rows) {
      const entry = byRun.get(row.run_id) ?? { result: null, otel: null };
      entry[row.kind] = row;
      byRun.set(row.run_id, entry);
    }
    const out = new Map<string, RunUsage>();
    for (const [runId, { result, otel }] of byRun) {
      const usage = reconcileRun(result && totalsOf(result), otel && totalsOf(otel));
      if (!usage) continue;
      // The model the run's own result named; OTel's only when no result reached us.
      const model = result ? result.model : (otel?.model ?? null);
      out.set(runId, { usage, model, purpose: (result ?? otel)?.purpose ?? 'foreground' });
    }
    return out;
  }

  /** A savepoint, so a rollup nests inside a caller's transaction as well as standing alone. */
  #transaction(fn: () => void): void {
    this.#db.exec('SAVEPOINT usage_rollup');
    try {
      fn();
      this.#db.exec('RELEASE usage_rollup');
    } catch (error) {
      this.#db.exec('ROLLBACK TO usage_rollup');
      this.#db.exec('RELEASE usage_rollup');
      throw error;
    }
  }
}

interface BotAcc {
  runs: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costNano: number;
  bgNano: number;
  estimated: number;
  unknown: number;
}

const emptyBotAcc = (): BotAcc => ({ runs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costNano: 0, bgNano: 0, estimated: 0, unknown: 0 });
const tokenSum = (a: Pick<BotAcc, 'input' | 'output' | 'cacheRead' | 'cacheWrite'>): number => a.input + a.output + a.cacheRead + a.cacheWrite;

function totalsOf(row: {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  cost: number | null;
  estimated?: number;
}): UsageTotals {
  return {
    inputTokens: row.input,
    outputTokens: row.output,
    cacheReadTokens: row.cache_read,
    cacheWriteTokens: row.cache_write,
    // Rounded to whole nano-dollars: the exact decimal sum of the rows, without float noise.
    costUsd: row.cost === null ? null : fromNano(toNano(row.cost)),
    costEstimated: row.estimated === 1,
  };
}
