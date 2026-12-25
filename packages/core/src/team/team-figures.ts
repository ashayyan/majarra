import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { PLAN_ENGINES, TEAM_ESTIMATE_DAYS, teamRoleEstimateSchema, type TeamEstimate, type TeamRole, type TeamRoleEstimate } from '@majarra/shared';
import { RUN_COST_SQL, runCostFrom } from '../ledger/bot-budget.js';
import type { PriceBook } from '../ledger/price-book.js';
import { priceParts } from '../ledger/prices.js';
import type { TeamTurnRow } from './team-rows.js';

/**
 * What a team's roles cost and how long they take.
 *
 * - Estimates come only from the person's own finished runs of the same engine, model and effort
 *   in the last 30 days: a low to high range of cost and the usual time. With no runs it says so
 *   (runs 0, figures null) and never makes a number up. A plan account (Claude Code, Codex,
 *   Copilot) is covered by the plan; its figure is what the same tokens cost at API list prices.
 * - What a role really took is read from the runs it made for one team run only.
 */

/** At most this many past runs are read for one estimate. */
const ESTIMATE_RUNS_MAX = 200;

const isPlan = (engine: string): boolean => (PLAN_ENGINES as readonly string[]).includes(engine);
const cents = (usd: number): number => Math.round(usd * 1e6) / 1e6;

/** Low and high of a list: the whole spread for a few runs, the 20th to 80th percentile for more. */
export function spread(values: readonly number[]): { low: number; high: number } | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length < 5) return { low: sorted[0] as number, high: sorted.at(-1) as number };
  const at = (p: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] as number;
  return { low: at(0.2), high: at(0.8) };
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

const NO_RUNS = (plan: boolean): TeamRoleEstimate => ({ runs: 0, plan, lowUsd: null, highUsd: null, listLowUsd: null, listHighUsd: null, seconds: null });

/** What a role really took in one team run. */
export interface RoleTaken {
  readonly costUsd: number | null;
  readonly listUsd: number | null;
  readonly seconds: number | null;
  readonly turns: number;
}

export interface TeamFiguresOptions {
  readonly db: DatabaseSync;
  readonly book: Pick<PriceBook, 'lookup'>;
  readonly now?: () => Date;
}

export class TeamFigures {
  readonly #db: DatabaseSync;
  readonly #book: TeamFiguresOptions['book'];
  readonly #now: () => Date;
  #runCost: StatementSync | null = null;

  constructor(options: TeamFiguresOptions) {
    this.#db = options.db;
    this.#book = options.book;
    this.#now = options.now ?? (() => new Date());
  }

  /** One role's estimate from the person's own finished runs of its engine, model and effort. */
  estimateRole(role: Pick<TeamRole, 'engine' | 'model' | 'effort'>): TeamRoleEstimate {
    const plan = isPlan(role.engine);
    const since = new Date(this.#now().getTime() - TEAM_ESTIMATE_DAYS * 86_400_000).toISOString();
    const runs = this.#db
      .prepare(
        `SELECT id, started_at, ended_at FROM run
         WHERE engine = ? AND model IS ? AND effort IS ? AND status = 'done' AND ended_at IS NOT NULL AND started_at >= ?
         ORDER BY started_at DESC LIMIT ${String(ESTIMATE_RUNS_MAX)}`,
      )
      .all(role.engine, role.model, role.effort, since) as { id: string; started_at: string; ended_at: string }[];
    if (runs.length === 0) return NO_RUNS(plan);
    const costs: number[] = [];
    const lists: number[] = [];
    const seconds: number[] = [];
    for (const run of runs) {
      const took = (Date.parse(run.ended_at) - Date.parse(run.started_at)) / 1000;
      if (Number.isFinite(took) && took >= 0) seconds.push(took);
      if (plan) {
        const list = this.#listUsd(run.id);
        if (list !== null) lists.push(list);
      } else if (this.#priced(run.id)) {
        costs.push(this.runUsd(run.id));
      }
    }
    const cost = spread(costs);
    const list = spread(lists);
    const usual = median(seconds);
    return teamRoleEstimateSchema.parse({
      runs: runs.length,
      plan,
      lowUsd: cost === null ? null : cents(cost.low),
      highUsd: cost === null ? null : cents(cost.high),
      listLowUsd: list === null ? null : cents(list.low),
      listHighUsd: list === null ? null : cents(list.high),
      seconds: usual === null ? null : Math.round(usual),
    });
  }

  /** Per role and for the team; roles without runs are counted, never guessed. */
  estimate(roles: readonly Pick<TeamRole, 'engine' | 'model' | 'effort'>[]): TeamEstimate {
    const each = roles.map((r) => this.estimateRole(r));
    const sum = (of: (e: TeamRoleEstimate) => number | null): number => each.reduce((n, e) => n + (of(e) ?? 0), 0);
    return {
      roles: each,
      lowUsd: cents(sum((e) => e.lowUsd)),
      highUsd: cents(sum((e) => e.highUsd)),
      listLowUsd: cents(sum((e) => e.listLowUsd)),
      listHighUsd: cents(sum((e) => e.listHighUsd)),
      seconds: sum((e) => e.seconds),
      unknownRoles: each.filter((e) => e.runs === 0).length,
    };
  }

  /** What a role's runs in one team run came to. */
  taken(turns: readonly TeamTurnRow[]): RoleTaken {
    let cost: number | null = null;
    let list: number | null = null;
    let seconds = 0;
    let plan = false;
    for (const turn of turns) {
      plan ||= isPlan(turn.engine);
      if (this.#priced(turn.runId)) cost = (cost ?? 0) + this.runUsd(turn.runId);
      const listed = this.#listUsd(turn.runId);
      if (listed !== null) list = (list ?? 0) + listed;
      if (turn.endedAt !== null) seconds += Math.max(0, (Date.parse(turn.endedAt) - Date.parse(turn.startedAt)) / 1000);
    }
    return {
      costUsd: plan || cost === null ? null : cents(cost),
      listUsd: list === null ? null : cents(list),
      seconds: turns.length > 0 ? Math.round(seconds) : null,
      turns: turns.length,
    };
  }

  /** What one run cost so far, in US dollars. */
  runUsd(runId: string): number {
    return runCostFrom(this.#statement(), runId);
  }

  #statement(): StatementSync {
    this.#runCost ??= this.#db.prepare(RUN_COST_SQL);
    return this.#runCost;
  }

  #priced(runId: string): boolean {
    return (this.#statement().all(runId) as { priced: number }[]).some((r) => r.priced > 0);
  }

  /** What a run's tokens cost at API list prices; null when none of its models is on the list. */
  #listUsd(runId: string): number | null {
    const rows = this.#db
      .prepare(
        `SELECT model, SUM(input_tokens) AS input, SUM(output_tokens) AS output, SUM(cache_read_tokens) AS cache_read,
                SUM(cache_write_tokens) AS cache_write
         FROM usage_event WHERE run_id = ? AND source != 'otel' GROUP BY model`,
      )
      .all(runId) as { model: string | null; input: number; output: number; cache_read: number; cache_write: number }[];
    let total = 0;
    let found = false;
    for (const r of rows) {
      const price = this.#book.lookup(r.model);
      if (price === null) continue;
      const p = priceParts(price.price, { inputTokens: r.input, outputTokens: r.output, cacheReadTokens: r.cache_read, cacheWriteTokens: r.cache_write });
      total += p.input + p.output + p.cacheRead + p.cacheWrite;
      found = true;
    }
    return found ? total : null;
  }
}
