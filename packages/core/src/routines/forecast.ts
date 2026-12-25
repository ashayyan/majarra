import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { ROUTINE_FORECAST_HISTORY_MAX, ROUTINE_FORECAST_RUNS_MAX, isApiEngine, type Routine, type RoutineForecast } from '@majarra/shared';
import { BotBudget, RUN_COST_SQL, runCostFrom, type BotBudgetSource } from '../ledger/bot-budget.js';
import { localDay, localDayBounds } from '../ledger/usage-ledger.js';
import { ChatFamily } from '../team/family.js';
import { nextRunAfter } from './next-run.js';
import type { RoutineStore } from './routine-store.js';

/**
 * P5-B2: the fair-use forecast for one routine. A subscription CLI (Claude Code, Codex, Copilot)
 * is used on the person's plan, where the dollar figure is the vendor's estimate and the real
 * limit is the plan's usage window; a routine left to fire all day can use that window up. This
 * says, before it happens:
 * - how often the routine fires in the next 24 hours and in the rest of today (local, the day caps
 *   count on), by the scheduler's own next-run rules from its next stored time. An event routine
 *   has no clock time, so neither. A paused routine is forecast as if it were on.
 * - what one of its firings cost on average over the last 30 days: finished runs only, each counted
 *   as the cap counts a run (its result cost, else its OTel cost), the newest
 *   ROUTINE_FORECAST_HISTORY_MAX runs at most, summed per firing (a room firing is several runs).
 * - the cap that leaves less room today: the routine's own daily cap (spend from cap_spend_daily,
 *   as RoutineRuns counts it) or its bot's daily budget (BotBudget). A room has no bot budget.
 * - today's spend plus the rest of today's firings at the average, and whether that passes the cap.
 * Read-only; the cap stop itself is unchanged and still protects the money.
 */

const NANO = 1e9;
const exact = (usd: number): number => Math.round(usd * NANO) / NANO;
const DAY_MS = 24 * 3_600_000;
const HISTORY_MS = 30 * DAY_MS;

const SPENT_SQL = "SELECT cost_usd AS spent FROM cap_spend_daily WHERE day = ? AND scope = 'routine' AND scope_id = ?";
/** The routine's finished runs, newest first. */
const HISTORY_SQL = `SELECT rr.run_id AS id, r.thread_id AS threadId, r.started_at AS startedAt
  FROM routine_run rr JOIN run r ON r.id = rr.run_id
  WHERE rr.routine_id = ? AND r.started_at >= ? AND r.status IN ('done', 'error', 'cancelled')
  ORDER BY r.started_at DESC LIMIT ${ROUTINE_FORECAST_HISTORY_MAX}`;
/** The last user message in a thread at or before a time. */
const PROMPT_SQL = `SELECT id FROM message WHERE thread_id = ? AND role = 'user' AND created_at <= ?
  ORDER BY created_at DESC, rowid DESC LIMIT 1`;
const BOT_ENGINE_SQL = 'SELECT engine FROM bot WHERE id = ?';
const ROOM_ENGINES_SQL = `SELECT b.engine AS engine FROM room_member m JOIN bot b ON b.id = m.bot_id
  WHERE m.room_id = ? AND b.archived_at IS NULL`;

interface RoutineRunRow {
  readonly id: string;
  readonly threadId: string;
  readonly startedAt: string;
}

export interface RoutineForecasterOptions {
  db: DatabaseSync;
  routines: Pick<RoutineStore, 'get'>;
  /** A bot's daily budget and today's spend. Default: BotBudget on the same database and clock. */
  budget?: Pick<BotBudgetSource, 'check'>;
  now?: () => Date;
}

export class RoutineForecaster {
  readonly #db: DatabaseSync;
  readonly #routines: Pick<RoutineStore, 'get'>;
  readonly #budget: Pick<BotBudgetSource, 'check'>;
  readonly #now: () => Date;
  readonly #spent: StatementSync;
  readonly #history: StatementSync;
  readonly #prompt: StatementSync;
  readonly #runCost: StatementSync;
  readonly #family: ChatFamily;

  constructor(options: RoutineForecasterOptions) {
    this.#db = options.db;
    this.#routines = options.routines;
    this.#now = options.now ?? (() => new Date());
    this.#budget = options.budget ?? new BotBudget({ db: options.db, now: this.#now });
    this.#spent = this.#db.prepare(SPENT_SQL);
    this.#history = this.#db.prepare(HISTORY_SQL);
    this.#prompt = this.#db.prepare(PROMPT_SQL);
    this.#runCost = this.#db.prepare(RUN_COST_SQL);
    this.#family = new ChatFamily(this.#db);
  }

  /** The forecast for one routine; null when there is no such routine. */
  forecast(routineId: string): RoutineForecast | null {
    const routine = this.#routines.get(routineId);
    if (!routine) return null;
    const now = this.#now();
    const nowMs = now.getTime();

    const endOfToday = Date.parse(localDayBounds(localDay(now)).end);
    const times = firings(routine, nowMs, Math.max(endOfToday, nowMs + DAY_MS));
    const runsNext24h = times === null ? null : times.filter((t) => t <= nowMs + DAY_MS).length;
    const runsLeftToday = times === null ? null : times.filter((t) => t < endOfToday).length;

    const { firings: fired, totalUsd } = this.#history30(routineId, nowMs);
    const avgCostUsd = fired > 0 ? exact(totalUsd / fired) : null;

    const cap = this.#cap(routine, now);
    const projectedUsd =
      avgCostUsd === null || runsLeftToday === null ? null : exact((cap?.spentUsd ?? this.#routineSpent(routine.id, now)) + runsLeftToday * avgCostUsd);
    const overCap = cap !== null && projectedUsd !== null && projectedUsd > cap.capUsd;
    let passesAtRun: number | null = null;
    if (overCap && cap && avgCostUsd !== null && runsLeftToday !== null) {
      for (let k = 1; k <= runsLeftToday; k++) {
        if (exact(cap.spentUsd + k * avgCostUsd) > cap.capUsd) {
          passesAtRun = k;
          break;
        }
      }
    }
    return {
      routineId,
      runsNext24h,
      runsLeftToday,
      avgCostUsd,
      runsAveraged: fired,
      cap,
      projectedUsd,
      overCap,
      passesAtRun,
      onPlan: this.#engines(routine).some((engine) => !isApiEngine(engine)),
    };
  }

  /**
   * The last 30 days' firings and what they cost: each firing's runs summed (a room firing is
   * several runs, and so is one that helpers or a team worked on), each run counted as the cap
   * counts it. When the run limit was reached the oldest firing may be cut short, so it is left out.
   */
  #history30(routineId: string, nowMs: number): { firings: number; totalUsd: number } {
    const rows = this.#history.all(routineId, new Date(nowMs - HISTORY_MS).toISOString()) as unknown as RoutineRunRow[];
    const cost = new Map<string, number>();
    let oldest = '';
    for (const run of rows) {
      oldest = this.#firing(run);
      cost.set(oldest, (cost.get(oldest) ?? 0) + runCostFrom(this.#runCost, run.id));
    }
    if (rows.length >= ROUTINE_FORECAST_HISTORY_MAX && cost.size > 1) cost.delete(oldest);
    let totalUsd = 0;
    for (const usd of cost.values()) totalUsd += usd;
    return { firings: cost.size, totalUsd };
  }

  /**
   * The firing a run belongs to: the routine's prompt, the last user message in the routine's chat
   * when the run started (the orchestrator writes it before the runs, and a chat takes one message
   * at a time). A run with no such message is a firing of its own.
   */
  #firing(run: RoutineRunRow): string {
    return (this.#prompt.get(this.#family.topChat(run.threadId), run.startedAt) as { id: string } | undefined)?.id ?? run.id;
  }

  #routineSpent(routineId: string, now: Date): number {
    const row = this.#spent.get(localDay(now), routineId) as { spent: number } | undefined;
    return exact(row?.spent ?? 0);
  }

  /** The routine's cap or its bot's budget, whichever leaves less room today; null with neither. */
  #cap(routine: Routine, now: Date): RoutineForecast['cap'] {
    const candidates: NonNullable<RoutineForecast['cap']>[] = [];
    if (routine.capDaily !== null) {
      candidates.push({ source: 'routine', capUsd: routine.capDaily, spentUsd: this.#routineSpent(routine.id, now) });
    }
    if (routine.botId !== null) {
      const budget = this.#budget.check(routine.botId);
      if (budget) candidates.push({ source: 'bot', capUsd: budget.capUsd, spentUsd: exact(budget.spentUsd) });
    }
    let best: NonNullable<RoutineForecast['cap']> | null = null;
    for (const c of candidates) if (best === null || c.capUsd - c.spentUsd < best.capUsd - best.spentUsd) best = c;
    return best;
  }

  /** The engines the routine's target runs on: its bot's, or its room's live members'. */
  #engines(routine: Routine): string[] {
    const rows = (
      routine.botId !== null ? this.#db.prepare(BOT_ENGINE_SQL).all(routine.botId) : this.#db.prepare(ROOM_ENGINES_SQL).all(routine.roomId)
    ) as { engine: string }[];
    return rows.map((r) => r.engine);
  }
}

/**
 * The routine's firing times from now until `until` (inclusive), as the scheduler would fire
 * them: from its next stored time (a time already due fires at once), each next one after it.
 * Null for an event routine. A routine with no stored time (paused) counts from now.
 */
function firings(routine: Routine, now: number, until: number): number[] | null {
  if (routine.schedule.kind === 'event') return null;
  const out: number[] = [];
  const stored = routine.nextRunAt === null ? Number.NaN : Date.parse(routine.nextRunAt);
  let anchor = Number.isFinite(stored) ? stored : now;
  let next: number | null = Number.isFinite(stored)
    ? stored
    : nextRunAfter(routine.schedule, { after: now, anchor: now, timezone: routine.timezone });
  while (next !== null && next <= until && out.length < ROUTINE_FORECAST_RUNS_MAX) {
    out.push(next);
    const after: number = Math.max(now, next);
    if (routine.schedule.kind !== 'interval') anchor = next;
    next = nextRunAfter(routine.schedule, { after, anchor, timezone: routine.timezone });
  }
  return out;
}

/**
 * Main's once-a-day notice: the firing about to start (its time already moved on, so not in
 * runsLeftToday) would pass the cap: today's spend plus one average run is over it.
 */
export function firingWouldPassCap(forecast: RoutineForecast): boolean {
  if (forecast.cap === null || forecast.avgCostUsd === null) return false;
  return exact(forecast.cap.spentUsd + forecast.avgCostUsd) > forecast.cap.capUsd;
}
