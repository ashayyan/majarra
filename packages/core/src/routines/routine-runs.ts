import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { RoutineTrigger, SpendingCapFigures } from '@majarra/shared';
import { RUN_COST_SQL, runCostFrom } from '../ledger/bot-budget.js';
import type { CapRun, SpendingCapSource } from '../ledger/spending-caps.js';
import { localDay } from '../ledger/usage-ledger.js';
import { ChatFamily } from '../team/family.js';

/**
 * P5-B1: which thread a routine is firing in right now, the run → routine link, and the routine
 * cap (the P2-B7 'routine' scope).
 *
 * The scheduler binds a thread to its routine just before it sends the routine's prompt, and
 * unbinds it once the message's runs settled. The orchestrator allows one message per thread at a
 * time (ThreadBusyError), so while a thread is bound every run in it is the routine's, and so is
 * every run of a helper or a team's role that works for that thread:
 * - `runStarted` (the orchestrator's onRunStarted) writes routine_run for each, so the ledger's
 *   rollupDay counts their cost into cap_spend_daily (day, 'routine', routine id);
 * - `capsFor` gives the orchestrator the routine's daily cap with today's spend, so a routine at
 *   its cap is refused before the message (ROUTINE_CAP_REACHED) and a run that crosses it is
 *   stopped between steps (stopped_by 'cap'), exactly like a room cap.
 * A person's own message in that thread later is not bound, so it never counts against the routine.
 */

const NANO = 1e9;
const exact = (usd: number): number => Math.round(usd * NANO) / NANO;

/** routine by primary key. */
const CAP_SQL = 'SELECT cap_daily AS cap FROM routine WHERE id = ?';
/** cap_spend_daily by its primary key (day, scope, scope_id). */
const SPENT_SQL = "SELECT cost_usd AS spent FROM cap_spend_daily WHERE day = ? AND scope = 'routine' AND scope_id = ?";

export interface RoutineRunsOptions {
  db: DatabaseSync;
  now?: () => Date;
}

export class RoutineRuns implements SpendingCapSource {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  readonly #cap: StatementSync;
  readonly #spent: StatementSync;
  readonly #run: StatementSync;
  readonly #family: ChatFamily;
  /** Thread id → the routine firing in it, and what fired it. */
  readonly #bound = new Map<string, { routineId: string; trigger: RoutineTrigger }>();

  constructor(options: RoutineRunsOptions) {
    this.#db = options.db;
    this.#now = options.now ?? (() => new Date());
    this.#cap = this.#db.prepare(CAP_SQL);
    this.#spent = this.#db.prepare(SPENT_SQL);
    this.#run = this.#db.prepare(RUN_COST_SQL);
    this.#family = new ChatFamily(this.#db);
  }

  /** The routine's message is about to be sent in this thread. */
  bind(threadId: string, routineId: string, trigger: RoutineTrigger): void {
    this.#bound.set(threadId, { routineId, trigger });
  }

  /** The routine's message settled (or was refused): the thread is the person's again. */
  unbind(threadId: string): void {
    this.#bound.delete(threadId);
  }

  /** The routine firing now in this thread, or in the chat this thread works for, if any. */
  routineFor(threadId: string): string | undefined {
    return this.#boundFor(threadId)?.routineId;
  }

  #boundFor(threadId: string): { routineId: string; trigger: RoutineTrigger } | undefined {
    if (this.#bound.size === 0) return undefined;
    return this.#bound.get(threadId) ?? this.#bound.get(this.#family.topChat(threadId));
  }

  /** Orchestrator onRunStarted: link a bound thread's run to its routine. Never throws. */
  runStarted(run: { readonly threadId: string; readonly runId: string }): void {
    try {
      const bound = this.#boundFor(run.threadId);
      if (!bound) return;
      this.#db
        .prepare('INSERT OR IGNORE INTO routine_run (run_id, routine_id, trigger, created_at) VALUES (?, ?, ?, ?)')
        .run(run.runId, bound.routineId, bound.trigger, this.#now().toISOString());
    } catch {
      // The link only feeds the routine's cap; a failing store ends the run on its own.
    }
  }

  capsFor(run: CapRun): SpendingCapFigures[] {
    const routineId = this.routineFor(run.threadId);
    if (routineId === undefined) return [];
    const row = this.#cap.get(routineId) as { cap: number | null } | undefined;
    if (!row || row.cap === null) return [];
    const spent = this.#spent.get(localDay(this.#now()), routineId) as { spent: number } | undefined;
    return [{ scope: 'routine', scopeId: routineId, capUsd: row.cap, spentUsd: exact(spent?.spent ?? 0) }];
  }

  runCostUsd(runId: string): number {
    return runCostFrom(this.#run, runId);
  }

  /** EXPLAIN QUERY PLAN of each hot-path query, for the index test. */
  queryPlans(): string[] {
    const plan = (sql: string, ...args: string[]): string =>
      (this.#db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map((r) => r.detail).join('; ');
    return [plan(CAP_SQL, 'x'), plan(SPENT_SQL, 'd', 'x')];
  }
}
