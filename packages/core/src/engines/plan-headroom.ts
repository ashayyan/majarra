import type { DatabaseSync } from 'node:sqlite';
import { PLAN_ENGINES, type PlanEngine, type UsagePlan } from '@majarra/shared';
import { SqliteCodexState } from './codex/sqlite-codex-state.js';
import type { CodexPlanSnapshot, CodexRateWindow } from './codex/codex-state.js';

/**
 * P3-B12: spread work across the person's own plans. Each subscription engine (Claude Code, Codex,
 * Copilot) runs on the person's own sign-in and plan; this keeps what each tool last said about
 * its plan's room, and when it last hit its limit, so a bot that asks for it can send a turn to a
 * backup with room before it starts. It only chooses among the person's own signed-in plans:
 * nothing is pooled or shared between people.
 *
 * Kept: a window's used share, length and reset time, when it was reported, and when the plan hit
 * its limit (with the reset time the tool gave, if any). Never a message, an account or a token.
 * Codex's own snapshot stays in `codex_plan` (migration 15) and is read from there.
 */

/** With no reset time from the tool, a plan that hit its limit counts as full for this long. */
export const PLAN_LIMIT_COOLDOWN_MS = 60 * 60 * 1000;
/** A plan that ran this lately is listed on the usage screen even with nothing reported. */
const RECENT_RUN_MS = 30 * 24 * 60 * 60 * 1000;

/** What a tool reported about its plan (times in ms since 1970). */
export interface PlanReading {
  /** Share of the window used, 0 to 100; null when not reported. */
  readonly usedPercent: number | null;
  readonly windowMins: number | null;
  readonly resetsAt: number | null;
  /** The tool said the plan is out of room now. */
  readonly limited: boolean;
}

/** One plan's last known state, as usage.plans carries it. */
export type EnginePlanState = UsagePlan;

/** What the orchestrator asks before and after a run (P3-B12). Every call is safe for any engine id. */
export interface PlanRoomSource {
  /** Out of room now: since when, and until when if the tool said; null when it may have room. */
  outOfRoom(engine: string): { readonly since: number; readonly until: number | null } | null;
  /** The engine answered RATE_LIMITED. */
  limitHit(engine: string): void;
  /** A run on the engine answered: any limit mark is over. */
  answered(engine: string): void;
}

interface Row {
  engine: string;
  used_percent: number | null;
  window_mins: number | null;
  resets_at: number | null;
  reported_at: number | null;
  limited_at: number | null;
  limited_until: number | null;
}

const isPlanEngine = (engine: string): engine is PlanEngine => (PLAN_ENGINES as readonly string[]).includes(engine);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const percent = (v: unknown): number | null => (finite(v) ? Math.min(1000, Math.max(0, v)) : null);
const instant = (v: unknown): number | null => (finite(v) && v >= 0 ? Math.round(v) : null);
const minutes = (v: unknown): number | null => (finite(v) && v > 0 ? Math.min(527_040, Math.round(v)) : null);

export class PlanHeadroom implements PlanRoomSource {
  readonly #db: DatabaseSync;
  readonly #now: () => number;
  readonly #codex: SqliteCodexState;

  constructor(db: DatabaseSync, options: { readonly now?: () => number } = {}) {
    this.#db = db;
    this.#now = options.now ?? (() => Date.now());
    this.#codex = new SqliteCodexState(db);
  }

  /** A tool's report. Only the fields above are copied, whatever else the object carries. */
  record(engine: string, reading: PlanReading): void {
    if (!isPlanEngine(engine)) return;
    const now = this.#now();
    const row = this.#row(engine);
    const resetsAt = instant(reading.resetsAt);
    let limitedAt = row?.limited_at ?? null;
    let limitedUntil = row?.limited_until ?? null;
    if (reading.limited === true) {
      // Still the same stretch out of room: keep when it began.
      if (this.outOfRoom(engine) === null) limitedAt = now;
      limitedUntil = resetsAt !== null && resetsAt > now ? resetsAt : null;
    } else if (limitedAt !== null && now > limitedAt) {
      // A newer report with room ends the limit.
      limitedAt = null;
      limitedUntil = null;
    }
    this.#write(engine, {
      used_percent: percent(reading.usedPercent),
      window_mins: minutes(reading.windowMins),
      resets_at: resetsAt,
      reported_at: now,
      limited_at: limitedAt,
      limited_until: limitedUntil,
    });
  }

  limitHit(engine: string): void {
    if (!isPlanEngine(engine)) return;
    const now = this.#now();
    const current = this.outOfRoom(engine);
    let since = now;
    let until: number | null = null;
    if (current !== null && current.until !== null) {
      // The tool already said when it has room again.
      since = current.since;
      until = current.until;
    } else {
      // Only a window the tool reported full gives a reset time; an earlier, roomy window's would be too soon.
      const s = this.state(engine);
      if (s !== null && s.usedPercent !== null && s.usedPercent >= 100 && s.resetsAt !== null && s.resetsAt > now) until = s.resetsAt;
    }
    const row = this.#row(engine);
    this.#write(engine, { ...readingOf(row), limited_at: since, limited_until: until });
  }

  answered(engine: string): void {
    if (!isPlanEngine(engine)) return;
    const row = this.#row(engine);
    if (row === undefined || row.limited_at === null) return;
    this.#write(engine, { ...readingOf(row), limited_at: null, limited_until: null });
  }

  outOfRoom(engine: string): { since: number; until: number | null } | null {
    if (!isPlanEngine(engine)) return null;
    const limit = this.#limit(engine);
    if (limit === null) return null;
    const now = this.#now();
    if (limit.until !== null) return now < limit.until ? limit : null;
    return now < limit.since + PLAN_LIMIT_COOLDOWN_MS ? limit : null;
  }

  /** The plan's last known state; null when nothing was ever reported or hit. */
  state(engine: string): EnginePlanState | null {
    if (!isPlanEngine(engine)) return null;
    const row = this.#row(engine);
    const snap = engine === 'codex' ? this.#codexPlan() : null;
    if (row === undefined && snap === null) return null;
    const reading = snap !== null ? codexReading(snap, this.#now()) : readingOf(row);
    const limit = this.#limit(engine);
    return {
      engine,
      usedPercent: reading.used_percent,
      windowMins: reading.window_mins,
      resetsAt: reading.resets_at,
      reportedAt: reading.reported_at,
      limitedAt: limit?.since ?? null,
      limitedUntil: limit?.until ?? null,
      full: this.outOfRoom(engine) !== null,
    };
  }

  /** For the usage screen: each plan with a report or a limit, or that ran in the last 30 days. */
  list(): EnginePlanState[] {
    const since = new Date(this.#now() - RECENT_RUN_MS).toISOString();
    const ran = new Set(
      (this.#db.prepare('SELECT DISTINCT engine FROM usage_event WHERE created_at >= ?').all(since) as { engine: string }[]).map((r) => r.engine),
    );
    const out: EnginePlanState[] = [];
    for (const engine of PLAN_ENGINES) {
      const s = this.state(engine);
      if (s !== null) out.push(s);
      else if (ran.has(engine))
        out.push({ engine, usedPercent: null, windowMins: null, resetsAt: null, reportedAt: null, limitedAt: null, limitedUntil: null, full: false });
    }
    return out;
  }

  /** The plan's limit mark: the table's, unless Codex's own snapshot is newer. */
  #limit(engine: PlanEngine): { since: number; until: number | null } | null {
    const row = this.#row(engine);
    const own = row !== undefined && row.limited_at !== null ? { since: row.limited_at, until: row.limited_until } : null;
    if (engine !== 'codex') return own;
    const snap = this.#codexPlan();
    if (snap === null || (own !== null && snap.updatedAt <= own.since)) return own;
    return codexLimit(snap, this.#now());
  }

  #codexPlan(): CodexPlanSnapshot | null {
    try {
      return this.#codex.plan();
    } catch {
      return null;
    }
  }

  #row(engine: PlanEngine): Row | undefined {
    return this.#db
      .prepare(
        'SELECT engine, used_percent, window_mins, resets_at, reported_at, limited_at, limited_until FROM engine_plan_state WHERE engine = ?',
      )
      .get(engine) as Row | undefined;
  }

  #write(engine: PlanEngine, r: Omit<Row, 'engine'>): void {
    this.#db
      .prepare(
        `INSERT INTO engine_plan_state (engine, used_percent, window_mins, resets_at, reported_at, limited_at, limited_until, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(engine) DO UPDATE SET used_percent = excluded.used_percent, window_mins = excluded.window_mins,
           resets_at = excluded.resets_at, reported_at = excluded.reported_at, limited_at = excluded.limited_at,
           limited_until = excluded.limited_until, updated_at = excluded.updated_at`,
      )
      .run(engine, r.used_percent, r.window_mins, r.resets_at, r.reported_at, r.limited_at, r.limited_until, new Date(this.#now()).toISOString());
  }
}

type Reading = Pick<Row, 'used_percent' | 'window_mins' | 'resets_at' | 'reported_at'>;

function readingOf(row: Row | undefined): Reading {
  return {
    used_percent: row?.used_percent ?? null,
    window_mins: row?.window_mins ?? null,
    resets_at: row?.resets_at ?? null,
    reported_at: row?.reported_at ?? null,
  };
}

const codexResetMs = (w: CodexRateWindow): number | null => (w.resetsAt === null ? null : instant(w.resetsAt * 1000));
const codexWindows = (snap: CodexPlanSnapshot): CodexRateWindow[] => [snap.primary, snap.secondary].filter((w): w is CodexRateWindow => w !== null);
/** A window Codex reports used up whose reset is still ahead. */
const fullWindows = (snap: CodexPlanSnapshot, now: number): CodexRateWindow[] =>
  codexWindows(snap).filter((w) => w.usedPercent >= 100 && (codexResetMs(w) ?? 0) > now);

/** The window to show: one used up, else the first (usually the 5-hour window). */
function codexReading(snap: CodexPlanSnapshot, now: number): Reading {
  const w = fullWindows(snap, now)[0] ?? codexWindows(snap)[0];
  return {
    used_percent: w === undefined ? null : percent(w.usedPercent),
    window_mins: w === undefined ? null : minutes(w.windowDurationMins),
    resets_at: w === undefined ? null : codexResetMs(w),
    reported_at: instant(snap.updatedAt),
  };
}

/** Codex says it is out of room: a used-up window (until its reset, the latest if several), or its own tag (cooldown). */
function codexLimit(snap: CodexPlanSnapshot, now: number): { since: number; until: number | null } | null {
  const full = fullWindows(snap, now);
  const since = instant(snap.updatedAt) ?? now;
  if (full.length > 0) return { since, until: Math.max(...full.map((w) => codexResetMs(w) ?? 0)) };
  return snap.limitReached !== null ? { since, until: null } : null;
}
