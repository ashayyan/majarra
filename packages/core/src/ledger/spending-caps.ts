import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { CAP_REACHED_CODES, type CapReachedCode, type SpendingCapFigures } from '@majarra/shared';
import { RUN_COST_SQL, runCostFrom } from './bot-budget.js';
import { localDay } from './usage-ledger.js';

/**
 * P2-B7: hard spending caps, keyed by a cap scope (shared CAP_SCOPES).
 *
 * The orchestrator asks a SpendingCapSource which caps apply to a run, with today's spend for
 * each (before the run), and holds the run to every one of them exactly as it holds a bot to its
 * daily budget (P2-B5): refused before the message when one is reached, stopped between steps
 * when the run's own cost so far crosses one, and the message's later members refused.
 *
 * - 'room' (RoomCaps): `room.cap_daily`; spend = the foreground cost today (the ledger's local
 *   day and reconciliation rules) of every run in the room's threads, read from the ledger's
 *   cap_spend_daily rollup by primary key.
 * - 'routine': reserved for the scheduler (P5-B1). It supplies a source whose capsFor returns the
 *   routine's cap and spend for a routine's run, combined with RoomCaps by combineCaps, and fills
 *   cap_spend_daily's 'routine' rows from its run → routine link. Nothing else changes.
 */

/** What a run is: enough for a source to tell which of its scopes it belongs to. */
export interface CapRun {
  readonly threadId: string;
  readonly botId: string | null;
}

/** What the orchestrator needs to keep a run inside its caps. */
export interface SpendingCapSource {
  /** Every cap that applies to a run, with today's spend so far (before the run). Empty: none. */
  capsFor(run: CapRun): SpendingCapFigures[];
  /** One run's cost so far in USD: its `result` cost, else its OTel cost; 0 with neither. */
  runCostUsd(runId: string): number;
}

/** A message was refused before it started: one of its scopes is at or over its cap. */
export class SpendingCapReachedError extends Error {
  override readonly name = 'SpendingCapReachedError';
  readonly code: CapReachedCode;
  constructor(readonly figures: SpendingCapFigures) {
    super(`The ${figures.scope} reached its daily cap`);
    this.code = CAP_REACHED_CODES[figures.scope];
  }
}

/** Several sources as one (P5-B1: rooms plus routines). Caps in source order; cost from the first. */
export function combineCaps(...sources: readonly SpendingCapSource[]): SpendingCapSource {
  return {
    capsFor: (run) => sources.flatMap((s) => s.capsFor(run)),
    runCostUsd: (runId) => sources[0]?.runCostUsd(runId) ?? 0,
  };
}

const NANO = 1e9;
const exact = (usd: number): number => Math.round(usd * NANO) / NANO;

export interface RoomCapsOptions {
  db: DatabaseSync;
  now?: () => Date;
}

/** thread by primary key, room by primary key. */
const ROOM_SQL = `SELECT r.id AS id, r.cap_daily AS cap FROM thread t JOIN room r ON r.id = t.room_id WHERE t.id = ?`;
/** cap_spend_daily by its primary key (day, scope, scope_id). */
const SPENT_SQL = `SELECT cost_usd AS spent FROM cap_spend_daily WHERE day = ? AND scope = 'room' AND scope_id = ?`;

/** Room caps (P2-B7): a room thread's run is held to its room's daily cap. */
export class RoomCaps implements SpendingCapSource {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  readonly #room: StatementSync;
  readonly #spent: StatementSync;
  readonly #run: StatementSync;

  constructor(options: RoomCapsOptions) {
    this.#db = options.db;
    this.#now = options.now ?? (() => new Date());
    this.#room = this.#db.prepare(ROOM_SQL);
    this.#spent = this.#db.prepare(SPENT_SQL);
    this.#run = this.#db.prepare(RUN_COST_SQL);
  }

  capsFor(run: CapRun): SpendingCapFigures[] {
    const room = this.#room.get(run.threadId) as { id: string; cap: number | null } | undefined;
    if (!room || room.cap === null) return [];
    const row = this.#spent.get(localDay(this.#now()), room.id) as { spent: number } | undefined;
    return [{ scope: 'room', scopeId: room.id, capUsd: room.cap, spentUsd: exact(row?.spent ?? 0) }];
  }

  runCostUsd(runId: string): number {
    return runCostFrom(this.#run, runId);
  }

  /** EXPLAIN QUERY PLAN of each hot-path query, for the index test. */
  queryPlans(): string[] {
    const plan = (sql: string, ...args: string[]): string =>
      (this.#db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map((r) => r.detail).join('; ');
    return [plan(ROOM_SQL, 'x'), plan(SPENT_SQL, 'd', 'x'), plan(RUN_COST_SQL, 'x')];
  }
}
