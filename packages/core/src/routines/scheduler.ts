import type { DatabaseSync } from 'node:sqlite';
import { EVENT_TEXT_MAX, type EventSource, type Routine, type RoutineRunStatus, type RoutineTrigger, readTeamRoles } from '@majarra/shared';
import type { AuditLog } from '../audit/audit-log.js';
import { BotBudgetReachedError } from '../ledger/bot-budget.js';
import { SpendingCapReachedError } from '../ledger/spending-caps.js';
import { checkEngineUse } from '../engines/engine-policy.js';
import { readFallbacks } from '../store/bots.js';
import { EngineNeedsYouError, RoomEmptyError, ThreadBusyError, type RunOutcome, type StartedRun, type UntrustedContext } from '../orchestrator/orchestrator.js';
import type { ThreadStore } from '../store/threads.js';
import { nextRunAfter } from './next-run.js';
import { pickProblem } from '../team/team-check.js';
import { TeamRows } from '../team/team-rows.js';
import { RoutineStoreError, type RoutineStore } from './routine-store.js';
import type { RoutineRuns } from './routine-runs.js';
import { routineSkillName, routineSkillText } from '../skills/routine-skill.js';

/**
 * P5-B1: the routine scheduler. Fires each enabled routine at its next time by sending its prompt
 * through the orchestrator like a person's message, in the routine's thread ('same') or a new one
 * ('new'). So the bot's budget, the room's cap, the routine's own cap (RoutineRuns), approval
 * levels, the audit log and redaction all apply unchanged.
 *
 * - Clock and timers are injected (fake-clock tests). One timer, set for the earliest next time
 *   and never longer than `maxSleepMs`, so a changed wall clock is noticed within that time.
 * - No jitter: a routine due at 09:00 fires at 09:00.
 * - Never two firings of one routine at once: a time that comes while its last run is still going
 *   is skipped (code ROUTINE_RUNNING), not queued.
 * - Missed times: a routine checked more than `graceMs` after its time (the app was closed, or the
 *   PC asleep and woken late) gets one catch-up firing with catchUp 'run_once', none with 'skip'
 *   (status missed). Either way its next time is the first one still ahead: never a burst.
 * - The PC must be on and awake with the app running: there is no OS task scheduler yet. Main
 *   holds a wake lock (Electron powerSaveBlocker, prevent-app-suspension) only while a routine's
 *   run is active, through `wakeLock`.
 * - Site blocks (Grok Bot 1.11.3 parity): when the bots' browser meets a human check during a
 *   routine's run (`siteBlocked`), that run counts as blocked. After ROUTINE_BLOCKED_PAUSE_AFTER
 *   blocked runs in a row the routine is paused (disabled) and its settled firing carries the
 *   code SITE_BLOCKED_PAUSED, so it stops knocking on a site that turns it away. A run that gets
 *   through resets the count. The count lives in memory: a restart starts it again at zero.
 * - Kill switch: run.stopAll cancels a routine's active run like any other (status cancelled);
 *   the scheduler itself keeps going, so the next scheduled time still fires. Disable a routine
 *   to stop it for good.
 */

export interface SchedulerTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const systemTimers: SchedulerTimers = {
  set: (fn, ms) => {
    const t = setTimeout(fn, ms);
    // Never keep a process alive just to wait for a routine.
    (t as { unref?: () => void }).unref?.();
    return t;
  },
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** One firing, as the scheduler reports it (main pushes it on routine.fired). */
export interface RoutineFiring {
  readonly routineId: string;
  readonly name: string;
  readonly trigger: RoutineTrigger;
  readonly status: RoutineRunStatus;
  readonly threadId: string | null;
  readonly runId: string | null;
  /** Why, for refused and skipped: ROUTINE_RUNNING, BUSY, TARGET_NOT_FOUND, ROOM_EMPTY, the cap and budget codes, INTERNAL. */
  readonly code?: string;
  readonly at: string;
}

/** Held while at least one routine run is active (main: powerSaveBlocker). */
export interface WakeLock {
  acquire(): void;
  release(): void;
}

export interface RoutineSchedulerOptions {
  db: DatabaseSync;
  routines: RoutineStore;
  runs: RoutineRuns;
  threads: Pick<ThreadStore, 'create'>;
  orchestrator: { send(input: { threadId: string; text: string; unattended?: boolean; presence?: 'here' | 'away'; context?: UntrustedContext }): StartedRun };
  now?: () => Date;
  timers?: SchedulerTimers;
  audit?: AuditLog;
  /** Each firing, as it starts and again when its run settles. Errors are swallowed. */
  onFired?: (firing: RoutineFiring) => void;
  wakeLock?: WakeLock;
  /** How late a time may be handled and still count as on time. Default ROUTINE_GRACE_MS. */
  graceMs?: number;
  /** Longest wait between checks. Default ROUTINE_MAX_SLEEP_MS. */
  maxSleepMs?: number;
  /** P12-S4: the names of the skills a routine's bot may use, for a `/skill` prompt. */
  skillsFor?: (routine: Routine) => readonly string[];
  /**
   * P5-B2: a firing passed every check and its prompt is about to be sent (main's fair-use
   * notice looks at the forecast here). Errors are swallowed; it never stops the firing.
   */
  beforeSend?: (routine: Routine, trigger: RoutineTrigger) => void;
}

/** A time handled within 2 minutes of itself fired on time; later, it was missed. */
export const ROUTINE_GRACE_MS = 2 * 60_000;
/** The scheduler looks at the clock at least once a minute. */
export const ROUTINE_MAX_SLEEP_MS = 60_000;

/** routine.runNow could not start the routine: why (the IPC error code). */
/** Blocked runs in a row that pause a routine. */
export const ROUTINE_BLOCKED_PAUSE_AFTER = 3;

export class RoutineFireError extends Error {
  override readonly name = 'RoutineFireError';
  constructor(readonly code: string) {
    super(`The routine did not start: ${code}`);
  }
}

type FireRefusal = { readonly ok: false; readonly status: RoutineRunStatus; readonly code: string; readonly error?: unknown };
type FireResult = { readonly ok: true; readonly threadId: string; readonly runId: string } | FireRefusal;

export class RoutineScheduler {
  readonly #db: DatabaseSync;
  readonly #routines: RoutineStore;
  readonly #runs: RoutineRuns;
  readonly #threads: Pick<ThreadStore, 'create'>;
  readonly #orchestrator: RoutineSchedulerOptions['orchestrator'];
  readonly #now: () => Date;
  readonly #timers: SchedulerTimers;
  readonly #skillsFor: (routine: Routine) => readonly string[];
  readonly #beforeSend: RoutineSchedulerOptions['beforeSend'];
  readonly #audit: AuditLog | undefined;
  readonly #onFired: RoutineSchedulerOptions['onFired'];
  readonly #wakeLock: WakeLock | undefined;
  readonly #graceMs: number;
  readonly #maxSleepMs: number;
  /** Routine id → its active firing's settle promise. */
  readonly #active = new Map<string, Promise<void>>();
  /** Routine ids whose active run met a human check. */
  readonly #blockedNow = new Set<string>();
  /** Routine id → blocked runs in a row. */
  readonly #blockedStreak = new Map<string, number>();
  #timer: unknown = null;
  #started = false;

  constructor(options: RoutineSchedulerOptions) {
    this.#db = options.db;
    this.#routines = options.routines;
    this.#runs = options.runs;
    this.#threads = options.threads;
    this.#orchestrator = options.orchestrator;
    this.#now = options.now ?? (() => new Date());
    this.#timers = options.timers ?? systemTimers;
    this.#audit = options.audit;
    this.#onFired = options.onFired;
    this.#wakeLock = options.wakeLock;
    this.#graceMs = options.graceMs ?? ROUTINE_GRACE_MS;
    this.#maxSleepMs = options.maxSleepMs ?? ROUTINE_MAX_SLEEP_MS;
    this.#skillsFor = options.skillsFor ?? (() => []);
    this.#beforeSend = options.beforeSend;
  }

  #text(routine: Routine): string {
    if (routineSkillName(routine.prompt) === null) return routine.prompt;
    let names: readonly string[];
    try {
      names = this.#skillsFor(routine);
    } catch {
      names = [];
    }
    return routineSkillText(routine.prompt, names);
  }

  /** Start: handle every time missed while the app was closed, then wait for the next one. */
  start(): void {
    this.#started = true;
    this.tick();
  }

  /** Stop waiting (app quit). Active runs are the orchestrator's to stop. */
  stop(): void {
    this.#started = false;
    if (this.#timer !== null) this.#timers.clear(this.#timer);
    this.#timer = null;
  }

  /** Routines whose run is active now. */
  get activeCount(): number {
    return this.#active.size;
  }

  /** Resolves once every active firing has settled and been recorded (tests, quit). */
  async idle(): Promise<void> {
    while (this.#active.size > 0) await Promise.all([...this.#active.values()]);
  }

  /**
   * Fire what is due and wait for the next time. Call after the PC wakes (main: powerMonitor
   * 'resume') and after a routine changed. Never throws.
   */
  tick(): void {
    if (this.#timer !== null) this.#timers.clear(this.#timer);
    this.#timer = null;
    if (!this.#started) return;
    try {
      const now = this.#now().getTime();
      for (const routine of this.#routines.due(now)) this.#handleDue(routine, now);
    } catch {
      // A failing store: try again at the next check.
    }
    this.#arm();
  }

  /**
   * Fire a routine now, outside its schedule (its next time is unchanged). Throws
   * RoutineStoreError (ROUTINE_NOT_FOUND, BOT_NOT_FOUND, ROOM_NOT_FOUND), ThreadBusyError (its
   * last run or another reply is still going), the orchestrator's refusals (BotBudgetReachedError,
   * SpendingCapReachedError, RoomEmptyError), or RoutineFireError.
   */
  runNow(routineId: string): { threadId: string; runId: string } {
    const routine = this.#routines.get(routineId);
    if (!routine) throw new RoutineStoreError('ROUTINE_NOT_FOUND');
    const result = this.#fire(routine, 'manual');
    if (result.ok) return { threadId: result.threadId, runId: result.runId };
    if (result.error !== undefined) throw result.error;
    if (result.code === 'ROUTINE_RUNNING' || result.code === 'BUSY') throw new ThreadBusyError();
    if (result.code === 'TARGET_NOT_FOUND') throw new RoutineStoreError(routine.botId !== null ? 'BOT_NOT_FOUND' : 'ROOM_NOT_FOUND');
    throw new RoutineFireError(result.code);
  }

  /**
   * P12-S6: an event came in. Each enabled routine waiting for it fires once, as an unattended
   * run (its sends wait for the person's Send), with the event's text under its prompt, quoted
   * and marked as outside data: the thread is untrusted from then on. A routine whose last run is
   * still going skips this event. Returns how many routines started. Never throws.
   */
  /**
   * The bots' browser met a human check or an automation block while this thread held it. When a
   * routine is running in that thread, its run counts as blocked. True when it was a routine's.
   */
  siteBlocked(threadId: string | null): boolean {
    if (threadId === null) return false;
    const routineId = this.#runs.routineFor(threadId);
    if (routineId === undefined || !this.#active.has(routineId)) return false;
    this.#blockedNow.add(routineId);
    return true;
  }

  fireEvent(event: { readonly source: EventSource; readonly name: string; readonly text?: string }): number {
    let routines: Routine[];
    try {
      routines = this.#routines.byEvent(event.source, event.name);
    } catch {
      return 0;
    }
    const text = (event.text ?? '').slice(0, EVENT_TEXT_MAX);
    const context: UntrustedContext = { source: `the ${event.source} event "${event.name}"`, text: text.length > 0 ? text : '(the event had no text)' };
    let started = 0;
    for (const routine of routines) {
      try {
        if (this.#fire(routine, 'event', context).ok) started += 1;
      } catch {
        // One routine failing does not stop the others.
      }
    }
    return started;
  }

  #handleDue(routine: Routine, now: number): void {
    const due = Date.parse(routine.nextRunAt ?? '');
    if (!Number.isFinite(due)) return;
    // Move on first: whatever happens below, this time is never handled twice.
    let next: number | null;
    try {
      next = nextRunAfter(routine.schedule, { after: Math.max(now, due), anchor: due, timezone: routine.timezone });
    } catch {
      next = null;
    }
    this.#routines.setNextRun(routine.id, next);
    const late = now - due > this.#graceMs;
    if (late && routine.catchUp === 'skip') {
      this.#safe(() => this.#routines.recordOutcome(routine.id, 'missed'));
      this.#report(routine, 'catch_up', { status: 'missed', threadId: null, runId: null });
      return;
    }
    this.#fire(routine, late ? 'catch_up' : 'schedule');
  }

  #fire(routine: Routine, trigger: RoutineTrigger, context?: UntrustedContext): FireResult {
    const now = this.#now().getTime();
    if (this.#active.has(routine.id)) {
      // Never two at once: the last run is still going. Its own status stays as it is.
      return this.#refuse(routine, trigger, 'skipped', 'ROUTINE_RUNNING', null, false);
    }
    if (!this.#routines.targetLive(routine)) {
      this.#safe(() => this.#routines.disable(routine.id));
      return this.#refuse(routine, trigger, 'skipped', 'TARGET_NOT_FOUND', null, true);
    }
    // P3-B9: a scheduled run has nobody watching, so every engine it would use must allow that.
    // Run now is the person's own press, so it may use any engine a bot may chat on.
    if (trigger !== 'manual' && !this.#unattendedAllowed(routine)) {
      return this.#refuse(routine, trigger, 'refused', 'ENGINE_NOT_UNATTENDED', null, true);
    }
    let threadId: string;
    try {
      threadId = this.#threadFor(routine);
    } catch {
      this.#safe(() => this.#routines.disable(routine.id));
      return this.#refuse(routine, trigger, 'skipped', 'TARGET_NOT_FOUND', null, true);
    }
    this.#safe(() => this.#beforeSend?.(routine, trigger));
    this.#runs.bind(threadId, routine.id, trigger);
    let started: StartedRun;
    try {
      // P12-S8: nobody is watching, so the run's mail and posts wait for the person's Send.
      started = this.#orchestrator.send({ threadId, text: this.#text(routine), unattended: true, presence: trigger === 'manual' ? 'here' : 'away', ...(context && { context }) });
    } catch (error) {
      this.#runs.unbind(threadId);
      const [status, code] = refusal(error);
      const result = this.#refuse(routine, trigger, status, code, threadId, true);
      return code === 'INTERNAL' ? result : { ...result, error };
    }
    if (this.#active.size === 0) this.#safe(() => this.#wakeLock?.acquire());
    this.#safe(() => this.#routines.recordFiring(routine.id, { at: now, status: 'running', threadId }));
    this.#report(routine, trigger, { status: 'running', threadId, runId: started.runId });
    const settled = started.done
      .catch((): RunOutcome => 'error')
      .then((outcome) => {
        this.#runs.unbind(threadId);
        this.#safe(() => this.#routines.recordOutcome(routine.id, outcome));
        const paused = this.#afterBlocks(routine.id);
        this.#report(routine, trigger, {
          status: outcome,
          threadId,
          runId: started.runId,
          ...(paused && { code: 'SITE_BLOCKED_PAUSED' }),
        });
      })
      .finally(() => {
        this.#active.delete(routine.id);
        if (this.#active.size === 0) this.#safe(() => this.#wakeLock?.release());
      });
    this.#active.set(routine.id, settled);
    return { ok: true, threadId, runId: started.runId };
  }

  /** Count a settled run's block; pause the routine at the limit. True when it was paused now. */
  #afterBlocks(routineId: string): boolean {
    const blocked = this.#blockedNow.delete(routineId);
    if (!blocked) {
      this.#blockedStreak.delete(routineId);
      return false;
    }
    const streak = (this.#blockedStreak.get(routineId) ?? 0) + 1;
    if (streak < ROUTINE_BLOCKED_PAUSE_AFTER) {
      this.#blockedStreak.set(routineId, streak);
      return false;
    }
    this.#blockedStreak.delete(routineId);
    let paused = false;
    this.#safe(() => {
      this.#routines.disable(routineId);
      paused = true;
    });
    return paused;
  }

  /**
   * True when every engine the routine's bot, or its room's live members, run on allows unattended
   * use, backups included (P3-B7): a backup could take a turn over with nobody there. A chat the
   * routine writes in may have an engine of its own; it then runs on that one alone. With a team on,
   * the chat works on the engines of the team's roles.
   */
  #unattendedAllowed(routine: Routine): boolean {
    if (routine.botId !== null && routine.threadMode === 'same' && routine.threadId !== null) {
      const chat = this.#db.prepare('SELECT team_id AS teamId FROM thread WHERE id = ? AND deleted_at IS NULL').get(routine.threadId) as { teamId: string | null } | undefined;
      if (chat && chat.teamId !== null) {
        const picks = (readTeamRoles(new TeamRows(this.#db).team(chat.teamId)?.roles) ?? []).flatMap((r) => [r, ...r.backups]);
        return picks.length > 0 && picks.every((p) => pickProblem(p, { unattended: true }) === null);
      }
      const own = this.#db
        .prepare('SELECT t.engine FROM thread t JOIN bot b ON b.id = t.bot_id WHERE t.id = ? AND t.deleted_at IS NULL AND t.engine <> b.engine')
        .get(routine.threadId) as { engine: string } | undefined;
      if (own) return checkEngineUse(own.engine, { unattended: true }) === null;
    }
    const rows = (
      routine.botId !== null
        ? this.#db.prepare('SELECT engine, fallbacks FROM bot WHERE id = ?').all(routine.botId)
        : this.#db
            .prepare(
              `SELECT b.engine AS engine, b.fallbacks AS fallbacks FROM room_member m JOIN bot b ON b.id = m.bot_id
               WHERE m.room_id = ? AND b.archived_at IS NULL`,
            )
            .all(routine.roomId)
    ) as { engine: string; fallbacks: string }[];
    const engines = rows.flatMap((r) => [r.engine, ...readFallbacks(r.fallbacks).map((f) => f.engine)]);
    return engines.every((engine) => checkEngineUse(engine, { unattended: true }) === null);
  }

  /** 'same' reuses the routine's thread while it exists; otherwise a new thread for the target. */
  #threadFor(routine: Routine): string {
    if (routine.threadMode === 'same' && routine.threadId !== null) {
      const live = this.#db.prepare('SELECT 1 FROM thread WHERE id = ? AND deleted_at IS NULL').get(routine.threadId) !== undefined;
      if (live) return routine.threadId;
    }
    return this.#threads.create({
      title: routine.name,
      ...(routine.botId !== null && { botId: routine.botId }),
      ...(routine.roomId !== null && { roomId: routine.roomId }),
    }).id;
  }

  #refuse(
    routine: Routine,
    trigger: RoutineTrigger,
    status: RoutineRunStatus,
    code: string,
    threadId: string | null,
    store: boolean,
  ): FireRefusal {
    const at = this.#now().getTime();
    if (store) this.#safe(() => this.#routines.recordFiring(routine.id, { at, status, ...(threadId !== null && { threadId }) }));
    this.#report(routine, trigger, { status, threadId, runId: null, code });
    return { ok: false, status, code };
  }

  #report(
    routine: Routine,
    trigger: RoutineTrigger,
    f: { status: RoutineRunStatus; threadId: string | null; runId: string | null; code?: string },
  ): void {
    const firing: RoutineFiring = {
      routineId: routine.id,
      name: routine.name,
      trigger,
      status: f.status,
      threadId: f.threadId,
      runId: f.runId,
      ...(f.code !== undefined && { code: f.code }),
      at: this.#now().toISOString(),
    };
    this.#audit?.record({
      kind: 'routine_run',
      summary: `${routine.name}: ${f.status} (${trigger}${f.code !== undefined ? `, ${f.code}` : ''})`,
      threadId: f.threadId,
      runId: f.runId,
      botId: routine.botId,
      roomId: routine.roomId,
    });
    try {
      this.#onFired?.(firing);
    } catch {
      // A failing listener must not stop the scheduler.
    }
  }

  #arm(): void {
    if (!this.#started) return;
    let wait = this.#maxSleepMs;
    try {
      const next = this.#routines.nextDueAt();
      if (next !== null) wait = Math.min(wait, Math.max(0, next - this.#now().getTime()));
    } catch {
      // Look again at the next check.
    }
    this.#timer = this.#timers.set(() => this.tick(), wait);
  }

  #safe(fn: () => void): void {
    try {
      fn();
    } catch {
      // The store is closing or failing; the scheduler carries on.
    }
  }
}

/** How a refused send is reported: status and code. */
function refusal(error: unknown): [RoutineRunStatus, string] {
  if (error instanceof ThreadBusyError) return ['skipped', 'BUSY'];
  if (error instanceof SpendingCapReachedError) return ['refused', error.code];
  if (error instanceof BotBudgetReachedError) return ['refused', error.code];
  if (error instanceof RoomEmptyError) return ['skipped', 'ROOM_EMPTY'];
  if (error instanceof EngineNeedsYouError) return ['refused', error.code];
  return ['error', 'INTERNAL'];
}
