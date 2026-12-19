import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { BOT_BUDGET_REACHED, type BotBudgetFigures } from '@majarra/shared';
import { subscriptionEngines } from '../engines/engine-policy.js';
import { localDay } from './usage-ledger.js';

/**
 * P2-B5 (PLAN AC16): a bot's daily budget, `bot.budget_daily` in USD (null: no cap).
 *
 * - Today's spend is the bot's foreground cost on today's local day, read from the ledger's
 *   rollup (usage_daily), so it follows the ledger's own rules exactly: a run counts on the local
 *   day it started, `result` cost is the truth and OTel only fills in, background jobs
 *   (purpose = background) have their own line and never count against a bot.
 * - The rollup is rebuilt when a run ends (onRunEnded) and when late OTel rows land, so it holds
 *   every finished run. A run in flight is counted by the orchestrator: spend before it started
 *   plus runCostUsd as its usage rows arrive.
 * - Both reads are on the hot path before each run: primary-key lookups only (bot by id,
 *   usage_daily by its (day, bot_id, ...) key, usage_event by (run_id, source)).
 */

const NANO = 1e9;
const exact = (usd: number): number => Math.round(usd * NANO) / NANO;

/** What the orchestrator needs to keep a bot inside its budget. */
export interface BotBudgetSource {
  /** The bot's cap and today's spend so far; null when the bot has no cap (or does not exist). */
  check(botId: string): BotBudgetFigures | null;
  /** One run's cost so far in USD: its `result` cost, else its OTel cost; 0 with neither. */
  runCostUsd(runId: string): number;
}

/** A run was refused before it started: the bot's spend today is at or over its cap. */
export class BotBudgetReachedError extends Error {
  override readonly name = 'BotBudgetReachedError';
  readonly code = BOT_BUDGET_REACHED;
  constructor(readonly figures: BotBudgetFigures) {
    super('The bot reached its daily budget');
  }
}

export interface BotBudgetOptions {
  db: DatabaseSync;
  now?: () => Date;
}

const CAP_SQL = 'SELECT budget_daily AS cap FROM bot WHERE id = ?';
/** Engine ids are `[a-z][a-z0-9-]*` (shared bot.ts), so they are safe to write into the SQL. */
const SUBSCRIPTIONS = subscriptionEngines()
  .filter((e) => /^[a-z][a-z0-9-]*$/.test(e))
  .map((e) => `'${e}'`)
  .join(', ');
/**
 * Subscriptions (owner, 2026-12-19): runs on the person's own plan spend limits, not money, so
 * they never count toward the bot's daily money budget.
 */
const SPENT_SQL = `SELECT COALESCE(SUM(cost_usd), 0) AS spent FROM usage_daily
  WHERE day = ? AND bot_id = ? AND purpose = 'foreground' AND engine NOT IN (${SUBSCRIPTIONS})`;
export const RUN_COST_SQL = `SELECT CASE source WHEN 'otel' THEN 'otel' ELSE 'result' END AS kind,
    COUNT(cost_usd) AS priced, COALESCE(SUM(cost_usd), 0) AS cost
  FROM usage_event WHERE run_id = ? GROUP BY kind`;

/**
 * One run's cost so far with a prepared RUN_COST_SQL: its `result` (or `api`) cost, else its OTel
 * cost; 0 with neither. Shared by the per-bot budget and the spending caps (P2-B7).
 */
export function runCostFrom(statement: StatementSync, runId: string): number {
  return runCostDetail(statement, runId).cost;
}

/**
 * runCostFrom with where the cost came from: `estimated` when it is the OTel figure because the
 * run has no priced result (yet), so a screen can mark it as approximate (P3-B11).
 */
export function runCostDetail(statement: StatementSync, runId: string): { cost: number; estimated: boolean } {
  const rows = statement.all(runId) as { kind: 'result' | 'otel'; priced: number; cost: number }[];
  const result = rows.find((r) => r.kind === 'result' && r.priced > 0);
  const otel = rows.find((r) => r.kind === 'otel' && r.priced > 0);
  if (result) return { cost: exact(result.cost), estimated: false };
  return { cost: exact(otel?.cost ?? 0), estimated: otel !== undefined && otel.cost > 0 };
}

export class BotBudget implements BotBudgetSource {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  readonly #cap: StatementSync;
  readonly #spent: StatementSync;
  readonly #run: StatementSync;

  constructor(options: BotBudgetOptions) {
    this.#db = options.db;
    this.#now = options.now ?? (() => new Date());
    this.#cap = this.#db.prepare(CAP_SQL);
    this.#spent = this.#db.prepare(SPENT_SQL);
    this.#run = this.#db.prepare(RUN_COST_SQL);
  }

  check(botId: string): BotBudgetFigures | null {
    const row = this.#cap.get(botId) as { cap: number | null } | undefined;
    if (!row || row.cap === null) return null;
    const { spent } = this.#spent.get(localDay(this.#now()), botId) as { spent: number };
    return { botId, capUsd: row.cap, spentUsd: exact(spent) };
  }

  runCostUsd(runId: string): number {
    return runCostFrom(this.#run, runId);
  }

  /** EXPLAIN QUERY PLAN of each hot-path query, for the index test. */
  queryPlans(): string[] {
    const plan = (sql: string, ...args: string[]): string =>
      (this.#db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map((r) => r.detail).join('; ');
    return [plan(CAP_SQL, 'x'), plan(SPENT_SQL, 'd', 'x'), plan(RUN_COST_SQL, 'x')];
  }
}
