import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  MAX_ROUTINES,
  MAX_ROUTINES_PER_TARGET,
  routineCreateSchema,
  routinePatchSchema,
  scheduleSchema,
  type Routine,
  type RoutineCreateInput,
  type RoutinePatch,
  type RoutineRunStatus,
  type Schedule,
} from '@majarra/shared';
import { nextRunAfter } from './next-run.js';
import { systemTimeZone } from './zoned-time.js';

export type RoutineStoreErrorCode =
  | 'ROUTINE_INVALID'
  | 'ROUTINE_NOT_FOUND'
  | 'ROUTINE_LIMIT'
  | 'BOT_NOT_FOUND'
  | 'ROOM_NOT_FOUND'
  | 'SCHEDULE_OUT_OF_RANGE';

/** Carries a code only: never the name or prompt that was refused. */
export class RoutineStoreError extends Error {
  override readonly name = 'RoutineStoreError';
  constructor(readonly code: RoutineStoreErrorCode) {
    super(`Routine store refused the request: ${code}`);
  }
}

export interface RoutineStoreOptions {
  now?: () => Date;
  newId?: () => string;
  /** A routine created without a zone gets this one. Default: the computer's own zone. */
  defaultTimeZone?: () => string;
}

interface RoutineRow {
  id: string;
  name: string;
  bot_id: string | null;
  room_id: string | null;
  prompt: string;
  schedule_json: string;
  timezone: string;
  enabled: number;
  cap_daily: number | null;
  catch_up: Routine['catchUp'];
  thread_mode: Routine['threadMode'];
  notify: number;
  thread_id: string | null;
  last_run_at: string | null;
  last_status: RoutineRunStatus | null;
  next_run_at: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, name, bot_id, room_id, prompt, schedule_json, timezone, enabled, cap_daily, catch_up, thread_mode,
  notify, thread_id, last_run_at, last_status, next_run_at, created_at, updated_at`;

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

/**
 * Routines in the local database (P5-B1). Every input is checked again with the shared zod
 * schemas; the target must be a live bot or room. `next_run_at` is kept here whenever the
 * schedule, zone or enabled state changes (from now, never before the last run, so a time just
 * fired is not fired again); the scheduler moves it after each firing.
 */
export class RoutineStore {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #defaultTimeZone: () => string;

  constructor(db: DatabaseSync, options: RoutineStoreOptions = {}) {
    this.#db = db;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? (() => randomUUID());
    this.#defaultTimeZone = options.defaultTimeZone ?? systemTimeZone;
  }

  /** Every routine, oldest first. */
  list(): Routine[] {
    const rows = this.#db.prepare(`SELECT ${COLUMNS} FROM routine ORDER BY created_at, rowid`).all() as unknown as RoutineRow[];
    return rows.flatMap((r) => this.#toRoutine(r));
  }

  get(id: string): Routine | null {
    const row = this.#db.prepare(`SELECT ${COLUMNS} FROM routine WHERE id = ?`).get(id) as unknown as RoutineRow | undefined;
    return row ? (this.#toRoutine(row)[0] ?? null) : null;
  }

  create(input: RoutineCreateInput): Routine {
    const parsed = routineCreateSchema.safeParse(input);
    if (!parsed.success) throw new RoutineStoreError('ROUTINE_INVALID');
    const r = parsed.data;
    this.#checkTarget(r.botId, r.roomId);
    this.#checkRoom(r.botId ?? null, r.roomId ?? null, null);
    const now = this.#now();
    const timezone = r.timezone ?? this.#defaultTimeZone();
    const enabled = r.enabled ?? true;
    const next = enabled ? this.#firstRun(r.schedule, timezone, now.getTime(), null) : null;
    const id = this.#newId();
    const at = now.toISOString();
    this.#db
      .prepare(
        `INSERT INTO routine (id, name, bot_id, room_id, prompt, schedule_json, timezone, enabled, cap_daily, catch_up,
           thread_mode, notify, next_run_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        r.name,
        r.botId ?? null,
        r.roomId ?? null,
        r.prompt,
        JSON.stringify(r.schedule),
        timezone,
        enabled ? 1 : 0,
        r.capDaily ?? null,
        r.catchUp ?? 'run_once',
        r.threadMode ?? 'same',
        (r.notify ?? true) ? 1 : 0,
        iso(next),
        at,
        at,
      );
    return this.#require(id);
  }

  update(id: string, patch: RoutinePatch): Routine {
    const parsed = routinePatchSchema.safeParse(patch);
    if (!parsed.success) throw new RoutineStoreError('ROUTINE_INVALID');
    const p = parsed.data;
    const current = this.#require(id);
    if (p.botId !== undefined || p.roomId !== undefined) {
      this.#checkTarget(p.botId, p.roomId);
      // Moved to another bot or room: that one must have room for it too (P12-S5).
      const bot = p.botId ?? null;
      const room = p.roomId ?? null;
      if (bot !== current.botId || room !== current.roomId) this.#checkRoom(bot, room, id);
    }
    const schedule = p.schedule ?? current.schedule;
    const timezone = p.timezone ?? current.timezone;
    const enabled = p.enabled ?? current.enabled;
    const now = this.#now();
    const timing = p.schedule !== undefined || p.timezone !== undefined || p.enabled !== undefined;
    const next = !timing
      ? current.nextRunAt
      : enabled
        ? iso(this.#firstRun(schedule, timezone, now.getTime(), current.lastRunAt, p.schedule !== undefined))
        : null;
    const target =
      p.botId !== undefined ? { bot: p.botId, room: null } : p.roomId !== undefined ? { bot: null, room: p.roomId } : null;
    this.#db
      .prepare(
        `UPDATE routine SET name = ?, bot_id = ?, room_id = ?, prompt = ?, schedule_json = ?, timezone = ?, enabled = ?,
           cap_daily = ?, catch_up = ?, thread_mode = ?, notify = ?, next_run_at = ?, updated_at = ?,
           thread_id = CASE WHEN ? THEN NULL ELSE thread_id END
         WHERE id = ?`,
      )
      .run(
        p.name ?? current.name,
        target ? target.bot : current.botId,
        target ? target.room : current.roomId,
        p.prompt ?? current.prompt,
        JSON.stringify(schedule),
        timezone,
        enabled ? 1 : 0,
        p.capDaily !== undefined ? p.capDaily : current.capDaily,
        p.catchUp ?? current.catchUp,
        p.threadMode ?? current.threadMode,
        (p.notify ?? current.notify) ? 1 : 0,
        next,
        now.toISOString(),
        // A new target cannot reuse the old target's thread.
        target ? 1 : 0,
        id,
      );
    return this.#require(id);
  }

  /** Remove a routine; its threads, runs and audit entries stay. */
  delete(id: string): void {
    const r = this.#db.prepare('DELETE FROM routine WHERE id = ?').run(id);
    if (Number(r.changes) === 0) throw new RoutineStoreError('ROUTINE_NOT_FOUND');
  }

  /** Enabled routines due at or before `now` (ms), earliest first. */
  due(now: number): Routine[] {
    const rows = this.#db
      .prepare(`SELECT ${COLUMNS} FROM routine WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at, rowid`)
      .all(new Date(now).toISOString()) as unknown as RoutineRow[];
    return rows.flatMap((r) => this.#toRoutine(r));
  }

  /** P12-S6: the enabled routines that run when this event comes in, oldest first. */
  byEvent(source: string, name: string): Routine[] {
    const rows = this.#db
      .prepare(
        `SELECT ${COLUMNS} FROM routine WHERE enabled = 1 AND json_extract(schedule_json, '$.kind') = 'event'
         AND json_extract(schedule_json, '$.source') = ? AND json_extract(schedule_json, '$.name') = ? ORDER BY created_at, rowid`,
      )
      .all(source, name) as unknown as RoutineRow[];
    return rows.flatMap((r) => this.#toRoutine(r));
  }

  /** P12-S6: whether any enabled routine waits for an event, so the receiver has something to do. */
  hasEventRoutines(): boolean {
    return this.#db.prepare("SELECT 1 FROM routine WHERE enabled = 1 AND json_extract(schedule_json, '$.kind') = 'event' LIMIT 1").get() !== undefined;
  }

  /** The earliest next_run_at of an enabled routine (ms), or null. */
  nextDueAt(): number | null {
    const row = this.#db
      .prepare('SELECT MIN(next_run_at) AS at FROM routine WHERE enabled = 1 AND next_run_at IS NOT NULL')
      .get() as { at: string | null };
    return row.at === null ? null : Date.parse(row.at);
  }

  /** The scheduler moved the routine on. */
  setNextRun(id: string, next: number | null): void {
    this.#db.prepare('UPDATE routine SET next_run_at = ? WHERE id = ?').run(iso(next), id);
  }

  /** A firing happened (or was refused, skipped or missed) at `at`. */
  recordFiring(id: string, firing: { at: number; status: RoutineRunStatus; threadId?: string | null }): void {
    if (firing.threadId === undefined) {
      this.#db.prepare('UPDATE routine SET last_run_at = ?, last_status = ? WHERE id = ?').run(iso(firing.at), firing.status, id);
    } else {
      this.#db
        .prepare('UPDATE routine SET last_run_at = ?, last_status = ?, thread_id = ? WHERE id = ?')
        .run(iso(firing.at), firing.status, firing.threadId, id);
    }
  }

  /** The run a firing started settled. */
  recordOutcome(id: string, status: RoutineRunStatus): void {
    this.#db.prepare('UPDATE routine SET last_status = ? WHERE id = ?').run(status, id);
  }

  /** Stop scheduling a routine (its bot or room is gone). */
  disable(id: string): void {
    this.#db.prepare('UPDATE routine SET enabled = 0, next_run_at = NULL, updated_at = ? WHERE id = ?').run(this.#now().toISOString(), id);
  }

  /** Whether the routine's bot or room is still live. */
  targetLive(routine: Pick<Routine, 'botId' | 'roomId'>): boolean {
    if (routine.botId !== null) {
      return this.#db.prepare('SELECT 1 FROM bot WHERE id = ? AND archived_at IS NULL').get(routine.botId) !== undefined;
    }
    if (routine.roomId !== null) {
      return this.#db.prepare('SELECT 1 FROM room WHERE id = ? AND archived_at IS NULL').get(routine.roomId) !== undefined;
    }
    return false;
  }

  /**
   * The first time to schedule from now: never at or before the last run (a time just fired, or
   * a repeated DST hour). A new schedule starts its interval series now. A one-shot already past
   * is refused when the schedule itself is new; an old spent one stays without a next run.
   */
  #firstRun(schedule: Schedule, timezone: string, now: number, lastRunAt: string | null, scheduleIsNew = true): number | null {
    const last = lastRunAt === null ? Number.NEGATIVE_INFINITY : Date.parse(lastRunAt);
    const after = Math.max(now, Number.isFinite(last) ? last : now);
    const next = nextRunAfter(schedule, { after, anchor: now, timezone });
    if (next === null && schedule.kind === 'once' && scheduleIsNew) throw new RoutineStoreError('SCHEDULE_OUT_OF_RANGE');
    return next;
  }

  #checkTarget(botId: string | undefined, roomId: string | undefined): void {
    if (botId !== undefined && !this.targetLive({ botId, roomId: null })) throw new RoutineStoreError('BOT_NOT_FOUND');
    if (roomId !== undefined && !this.targetLive({ botId: null, roomId })) throw new RoutineStoreError('ROOM_NOT_FOUND');
  }

  #require(id: string): Routine {
    const routine = this.get(id);
    if (!routine) throw new RoutineStoreError('ROUTINE_NOT_FOUND');
    return routine;
  }

  /** A row of the wrong shape (hand-edited schedule JSON) is left out rather than thrown. */
  #toRoutine(r: RoutineRow): Routine[] {
    let schedule: Schedule;
    try {
      const parsed = scheduleSchema.safeParse(JSON.parse(r.schedule_json));
      if (!parsed.success) return [];
      schedule = parsed.data;
    } catch {
      return [];
    }
    return [
      {
        id: r.id,
        name: r.name,
        botId: r.bot_id,
        roomId: r.room_id,
        prompt: r.prompt,
        schedule,
        timezone: r.timezone,
        enabled: r.enabled === 1,
        capDaily: r.cap_daily,
        catchUp: r.catch_up,
        threadMode: r.thread_mode,
        notify: r.notify === 1,
        threadId: r.thread_id,
        lastRunAt: r.last_run_at,
        lastStatus: r.last_status,
        nextRunAt: r.next_run_at,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      },
    ];
  }

  /**
   * P12-S5: at most MAX_ROUTINES_PER_TARGET routines run on one bot or one room, and at most
   * MAX_ROUTINES in all. `except` is the routine being moved, which does not count against itself.
   */
  #checkRoom(botId: string | null, roomId: string | null, except: string | null): void {
    const total = (this.#db.prepare('SELECT COUNT(*) AS n FROM routine WHERE id IS NOT ?').get(except) as { n: number }).n;
    if (total >= MAX_ROUTINES) throw new RoutineStoreError('ROUTINE_LIMIT');
    const onTarget = (
      this.#db
        .prepare('SELECT COUNT(*) AS n FROM routine WHERE id IS NOT ? AND (bot_id = ? OR room_id = ?)')
        .get(except, botId, roomId) as { n: number }
    ).n;
    if (onTarget >= MAX_ROUTINES_PER_TARGET) throw new RoutineStoreError('ROUTINE_LIMIT');
  }

}
