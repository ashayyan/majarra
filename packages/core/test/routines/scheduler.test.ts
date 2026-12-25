/**
 * P5-B1: the routine scheduler on a fake clock, with a stub orchestrator whose runs end when the
 * test says so. Cron, interval and one-shot schedules, a DST transition, catch-up after the app
 * was closed or the PC slept (skip / run_once, never a burst), no overlap, thread modes, a target
 * that is gone, the wake lock, and the audit log.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Routine, TeamRole, ThreadMessage } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuditLog } from '../../src/audit/audit-log.js';
import { SpendingCapReachedError } from '../../src/ledger/spending-caps.js';
import { ThreadBusyError, type RunOutcome, type StartedRun } from '../../src/orchestrator/orchestrator.js';
import { RoutineRuns } from '../../src/routines/routine-runs.js';
import { RoutineStore } from '../../src/routines/routine-store.js';
import { RoutineScheduler, type RoutineFiring } from '../../src/routines/scheduler.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { MIGRATIONS } from '../../src/store/migrations.js';
import { routineSkillName, routineSkillText } from '../../src/skills/routine-skill.js';
import { TeamRows } from '../../src/team/team-rows.js';
import { role, rolesOf } from '../team/team-roles.js';
import { FakeClock } from './fake-clock.js';

/** A stub orchestrator: each send starts a run that stays live until `finish`. */
class StubOrchestrator {
  readonly sent: { threadId: string; text: string; unattended?: boolean; presence?: 'here' | 'away'; at: string }[] = [];
  readonly #open = new Map<string, (o: RunOutcome) => void>();
  refuse: Error | null = null;
  #n = 0;
  constructor(readonly clock: FakeClock) {}

  send(input: { threadId: string; text: string; unattended?: boolean }): StartedRun {
    if (this.refuse) throw this.refuse;
    if ([...this.#open.keys()].some((k) => k.startsWith(`${input.threadId}|`))) throw new ThreadBusyError();
    this.#n += 1;
    const runId = `run-${this.#n}`;
    this.sent.push({ ...input, at: this.clock.now().toISOString() });
    const done = new Promise<RunOutcome>((resolve) => this.#open.set(`${input.threadId}|${runId}`, resolve));
    const message = { id: `m-${this.#n}`, threadId: input.threadId, role: 'user', text: input.text, createdAt: '' } as ThreadMessage;
    return { message, runId, done };
  }

  get live(): number {
    return this.#open.size;
  }

  /** End every live run with this outcome. */
  finish(outcome: RunOutcome = 'done'): void {
    for (const [key, resolve] of this.#open) {
      this.#open.delete(key);
      resolve(outcome);
    }
  }
}

let db: DatabaseSync;
let clock: FakeClock;
let bots: BotStore;
let rooms: RoomStore;
let threads: ThreadStore;
let routines: RoutineStore;
let runs: RoutineRuns;
let orch: StubOrchestrator;
let fired: RoutineFiring[];
let wake: string[];
let scheduler: RoutineScheduler | null;
let botId: string;

beforeEach(() => {
  // Friday 11 December 2026, 08:00 in Riyadh.
  clock = new FakeClock('2026-12-11T05:00:00Z');
  db = openDatabase(':memory:');
  runMigrations(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  threads = new ThreadStore(db);
  routines = new RoutineStore(db, { now: clock.now, defaultTimeZone: () => 'Asia/Riyadh' });
  runs = new RoutineRuns({ db, now: clock.now });
  orch = new StubOrchestrator(clock);
  fired = [];
  wake = [];
  scheduler = null;
  botId = bots.create({ name: 'General', avatar: 'sky' }).id;
});
afterEach(() => {
  scheduler?.stop();
  db.close();
});

function start(
  skillsFor?: (r: Routine) => readonly string[],
  beforeSend?: (r: Routine, trigger: string) => void,
): RoutineScheduler {
  scheduler?.stop();
  scheduler = new RoutineScheduler({
    ...(skillsFor !== undefined && { skillsFor }),
    ...(beforeSend !== undefined && { beforeSend }),
    db,
    routines,
    runs,
    threads,
    orchestrator: orch,
    now: clock.now,
    timers: clock,
    audit: new AuditLog({ db, now: clock.now }),
    onFired: (f) => fired.push(f),
    wakeLock: { acquire: () => wake.push('acquire'), release: () => wake.push('release') },
  });
  scheduler.start();
  return scheduler;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const settle = async (): Promise<void> => {
  await scheduler?.idle();
};
/** Advance in steps, ending every run started meanwhile and letting the scheduler record it. */
async function advanceFinishing(ms: number, steps: number): Promise<void> {
  for (let i = 0; i < steps; i++) {
    clock.advance(ms);
    orch.finish();
    await settle();
  }
}
const sentAt = (): string[] => orch.sent.map((s) => s.at);
const daily9 = { kind: 'cron', expr: '0 9 * * *' } as const;

describe('firing on time (P5-B1)', () => {
  it('a daily 09:00 routine fires at 09:00 Riyadh time, not before, then waits for tomorrow', async () => {
    const r = routines.create({ name: 'Morning', botId, prompt: 'brief me', schedule: daily9 });
    expect(r.nextRunAt).toBe('2026-12-11T06:00:00.000Z');
    start();
    clock.advance(HOUR - 1);
    expect(orch.sent).toEqual([]);
    clock.advance(1);
    expect(sentAt()).toEqual(['2026-12-11T06:00:00.000Z']);
    expect(orch.sent[0]?.text).toBe('brief me');
    // P12-S8: nobody is watching a routine's run, so its mail waits for the person's Send.
    expect(orch.sent[0]).toMatchObject({ unattended: true, presence: 'away' });
    expect(routines.get(r.id)).toMatchObject({ nextRunAt: '2026-12-12T06:00:00.000Z', lastStatus: 'running', lastRunAt: '2026-12-11T06:00:00.000Z' });
    orch.finish('done');
    await settle();
    expect(routines.get(r.id)?.lastStatus).toBe('done');
    await advanceFinishing(DAY, 2);
    expect(sentAt()).toEqual(['2026-12-11T06:00:00.000Z', '2026-12-12T06:00:00.000Z', '2026-12-13T06:00:00.000Z']);
  });

  it('fires with no jitter: exactly at the scheduled instant', async () => {
    routines.create({ name: 'Half hour', botId, prompt: 'x', schedule: { kind: 'interval', minutes: 30 } });
    start();
    await advanceFinishing(30 * 60_000, 4);
    expect(sentAt()).toEqual([
      '2026-12-11T05:30:00.000Z',
      '2026-12-11T06:00:00.000Z',
      '2026-12-11T06:30:00.000Z',
      '2026-12-11T07:00:00.000Z',
    ]);
  });

  it('a one-shot fires once, then has no next time', async () => {
    const r = routines.create({ name: 'Once', botId, prompt: 'x', schedule: { kind: 'once', at: '2026-12-12T07:00:00.000Z' } });
    start();
    clock.advance(3 * DAY);
    orch.finish();
    await settle();
    expect(sentAt()).toEqual(['2026-12-12T07:00:00.000Z']);
    expect(routines.get(r.id)).toMatchObject({ nextRunAt: null, lastStatus: 'done' });
  });

  it('follows the routine zone through DST: Berlin 02:30 runs at 03:00 CEST on the spring-forward day', async () => {
    clock.jumpTo('2026-03-27T12:00:00Z');
    routines.create({ name: 'Night', botId, prompt: 'x', schedule: { kind: 'cron', expr: '30 2 * * *' }, timezone: 'Europe/Berlin' });
    start();
    await advanceFinishing(DAY, 3);
    expect(sentAt()).toEqual(['2026-03-28T01:30:00.000Z', '2026-03-29T01:00:00.000Z', '2026-03-30T00:30:00.000Z']);
  });

  it('a disabled routine never fires; enabling it schedules from now', () => {
    const r = routines.create({ name: 'Off', botId, prompt: 'x', schedule: daily9, enabled: false });
    expect(r.nextRunAt).toBeNull();
    start();
    clock.advance(2 * DAY);
    expect(orch.sent).toEqual([]);
    // Now is Sunday 13 December, 08:00 in Riyadh.
    expect(routines.update(r.id, { enabled: true }).nextRunAt).toBe('2026-12-13T06:00:00.000Z');
    scheduler?.tick();
    clock.advance(DAY);
    expect(sentAt()).toEqual(['2026-12-13T06:00:00.000Z']);
  });

  it('looks at the clock at least once a minute', () => {
    start();
    expect(clock.pending).toBe(1);
    clock.advance(60_000);
    expect(clock.pending).toBe(1);
  });
});

describe('missed times (P5-B1)', () => {
  it('app closed for 3 days, run_once: exactly one catch-up run at start, then the normal schedule', async () => {
    const r = routines.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9, catchUp: 'run_once' });
    clock.jumpTo('2026-12-14T10:00:00Z');
    start();
    expect(orch.sent).toHaveLength(1);
    expect(fired[0]).toMatchObject({ routineId: r.id, trigger: 'catch_up', status: 'running' });
    expect(routines.get(r.id)?.nextRunAt).toBe('2026-12-15T06:00:00.000Z');
    orch.finish();
    await settle();
    clock.advance(DAY);
    expect(sentAt()).toEqual(['2026-12-14T10:00:00.000Z', '2026-12-15T06:00:00.000Z']);
    expect(fired.filter((f) => f.status === 'running').map((f) => f.trigger)).toEqual(['catch_up', 'schedule']);
  });

  it('app closed for 3 days, skip: no run, status missed, next time ahead', () => {
    const r = routines.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9, catchUp: 'skip' });
    clock.jumpTo('2026-12-14T10:00:00Z');
    start();
    expect(orch.sent).toEqual([]);
    expect(fired).toEqual([expect.objectContaining({ routineId: r.id, status: 'missed', trigger: 'catch_up', runId: null })]);
    expect(routines.get(r.id)).toMatchObject({ lastStatus: 'missed', nextRunAt: '2026-12-15T06:00:00.000Z' });
  });

  it('an interval routine after a long sleep: one catch-up, never a burst', async () => {
    routines.create({ name: 'Every 30', botId, prompt: 'x', schedule: { kind: 'interval', minutes: 30 }, catchUp: 'run_once' });
    start();
    clock.sleep(10 * HOUR);
    expect(orch.sent).toHaveLength(1);
    expect(fired[0]?.trigger).toBe('catch_up');
    orch.finish();
    await settle();
    // The series keeps its grid: 05:00 + k × 30 min, the first one after waking at 15:00.
    clock.advance(30 * 60_000);
    expect(sentAt()).toEqual(['2026-12-11T15:00:00.000Z', '2026-12-11T15:30:00.000Z']);
    expect(fired.filter((f) => f.status === 'running').map((f) => f.trigger)).toEqual(['catch_up', 'schedule']);
  });

  it('a time handled within the grace period still counts as on time', () => {
    routines.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9, catchUp: 'skip' });
    start();
    clock.sleep(HOUR + 60_000);
    expect(orch.sent).toHaveLength(1);
    expect(fired[0]?.trigger).toBe('schedule');
  });
});

describe('no overlap (P5-B1)', () => {
  it('a time that comes while the last run is still going is skipped, not queued', async () => {
    const r = routines.create({ name: 'Slow', botId, prompt: 'x', schedule: { kind: 'interval', minutes: 30 } });
    start();
    clock.advance(30 * 60_000);
    clock.advance(30 * 60_000);
    clock.advance(30 * 60_000);
    expect(orch.sent).toHaveLength(1);
    expect(orch.live).toBe(1);
    expect(fired.map((f) => [f.status, f.code])).toEqual([
      ['running', undefined],
      ['skipped', 'ROUTINE_RUNNING'],
      ['skipped', 'ROUTINE_RUNNING'],
    ]);
    // The running firing keeps its status.
    expect(routines.get(r.id)?.lastStatus).toBe('running');
    orch.finish();
    await settle();
    clock.advance(30 * 60_000);
    expect(orch.sent).toHaveLength(2);
  });

  it('runNow while the routine runs is BUSY, and so is a thread with a reply running', () => {
    const r = routines.create({ name: 'Slow', botId, prompt: 'x', schedule: daily9 });
    start();
    scheduler?.runNow(r.id);
    expect(() => scheduler?.runNow(r.id)).toThrow(ThreadBusyError);
    expect(orch.sent).toHaveLength(1);
  });
});

describe('threads, targets and refusals (P5-B1)', () => {
  it("'same' reuses the routine's thread; 'new' opens one per firing", async () => {
    const same = routines.create({ name: 'Same', botId, prompt: 'a', schedule: daily9, threadMode: 'same' });
    const fresh = routines.create({ name: 'Fresh', botId, prompt: 'b', schedule: daily9, threadMode: 'new' });
    start();
    for (let i = 0; i < 3; i++) {
      clock.advance(DAY);
      orch.finish();
      await settle();
    }
    const threadsOf = (text: string) => new Set(orch.sent.filter((s) => s.text === text).map((s) => s.threadId));
    expect(threadsOf('a').size).toBe(1);
    expect(threadsOf('b').size).toBe(3);
    expect(routines.get(same.id)?.threadId).toBe([...threadsOf('a')][0]);
    expect(routines.get(fresh.id)?.threadId).not.toBeNull();
    // The thread belongs to the routine's bot and is named after the routine.
    expect(threads.get([...threadsOf('a')][0] ?? '')).toMatchObject({ title: 'Same', botId });
  });

  it('a room routine opens a room thread', () => {
    const roomId = rooms.create({ name: 'Team', memberIds: [botId] }).id;
    routines.create({ name: 'Standup', roomId, prompt: 'standup', schedule: daily9 });
    start();
    clock.advance(DAY);
    expect(threads.get(orch.sent[0]?.threadId ?? '')).toMatchObject({ roomId });
  });

  it('a deleted thread is replaced by a new one', async () => {
    const r = routines.create({ name: 'Same', botId, prompt: 'a', schedule: daily9 });
    start();
    clock.advance(HOUR);
    orch.finish();
    await settle();
    const first = routines.get(r.id)?.threadId ?? '';
    db.prepare('DELETE FROM thread WHERE id = ?').run(first);
    expect(routines.get(r.id)?.threadId).toBeNull();
    clock.advance(DAY);
    expect(orch.sent[1]?.threadId).not.toBe(first);
  });

  it('a bot archived since: the firing is skipped and the routine disabled', () => {
    const r = routines.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9 });
    db.prepare('UPDATE bot SET archived_at = ? WHERE id = ?').run('2026-12-11T05:00:00Z', botId);
    start();
    clock.advance(HOUR);
    expect(orch.sent).toEqual([]);
    expect(fired).toEqual([expect.objectContaining({ status: 'skipped', code: 'TARGET_NOT_FOUND' })]);
    expect(routines.get(r.id)).toMatchObject({ enabled: false, nextRunAt: null, lastStatus: 'skipped' });
  });

  it('a refusal by the orchestrator (a cap already reached) is recorded, and the next time still fires', () => {
    const r = routines.create({ name: 'Capped', botId, prompt: 'x', schedule: daily9 });
    orch.refuse = new SpendingCapReachedError({ scope: 'routine', scopeId: r.id, capUsd: 0.1, spentUsd: 0.1 });
    start();
    clock.advance(HOUR);
    expect(fired).toEqual([expect.objectContaining({ status: 'refused', code: 'ROUTINE_CAP_REACHED', runId: null })]);
    expect(routines.get(r.id)).toMatchObject({ lastStatus: 'refused', nextRunAt: '2026-12-12T06:00:00.000Z' });
    // Nothing stays bound: the thread is the person's again.
    expect(runs.routineFor(routines.get(r.id)?.threadId ?? '')).toBeUndefined();
    orch.refuse = null;
    clock.advance(DAY);
    expect(orch.sent).toHaveLength(1);
  });
});

describe('before a firing is sent (P5-B2)', () => {
  it('beforeSend hears each firing that passed its checks, with its trigger, and a throw never stops it', () => {
    const r = routines.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9 });
    const heard: string[] = [];
    start(undefined, (routine, trigger) => {
      heard.push(`${routine.id}:${trigger}`);
      throw new Error('listener failed');
    });
    clock.advance(HOUR);
    expect(heard).toEqual([`${r.id}:schedule`]);
    expect(orch.sent).toHaveLength(1);
    // A firing refused before the send (its target gone) is not heard.
    db.prepare('UPDATE bot SET archived_at = ? WHERE id = ?').run('2026-12-11T07:00:00Z', botId);
    orch.finish();
    clock.advance(DAY);
    expect(heard).toHaveLength(1);
  });
});

describe('a catch-up at start (P5-B2)', () => {
  it('beforeSend hears the catch-up that start() fires, before it is sent', () => {
    const r = routines.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9, catchUp: 'run_once' });
    clock.jumpTo('2026-12-14T10:00:00Z');
    const heard: string[] = [];
    start(undefined, (routine, trigger) => heard.push(`${routine.id}:${trigger}:${orch.sent.length}`));
    expect(heard).toEqual([`${r.id}:catch_up:0`]);
    expect(orch.sent).toHaveLength(1);
  });
});

describe('wake lock and audit (P5-B1)', () => {
  it('holds the wake lock only while a routine run is active', async () => {
    routines.create({ name: 'A', botId, prompt: 'a', schedule: daily9 });
    routines.create({ name: 'B', botId, prompt: 'b', schedule: daily9, threadMode: 'new' });
    start();
    expect(wake).toEqual([]);
    clock.advance(HOUR);
    expect(scheduler?.activeCount).toBe(2);
    expect(wake).toEqual(['acquire']);
    orch.finish();
    await settle();
    expect(wake).toEqual(['acquire', 'release']);
  });

  it('records each firing in the audit log: started and settled', async () => {
    const r = routines.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9 });
    start();
    clock.advance(HOUR);
    orch.finish('cancelled');
    await settle();
    const log = new AuditLog({ db }).list({ limit: 10 }).events;
    expect(log.map((e) => [e.kind, e.summary, e.botId, e.runId])).toEqual([
      ['routine_run', 'Morning: cancelled (schedule)', botId, 'run-1'],
      ['routine_run', 'Morning: running (schedule)', botId, 'run-1'],
    ]);
    expect(fired.map((f) => f.status)).toEqual(['running', 'cancelled']);
    expect(routines.get(r.id)?.lastStatus).toBe('cancelled');
  });

  it('stop() stops waiting; nothing fires after it', () => {
    routines.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9 });
    start().stop();
    clock.advance(2 * DAY);
    expect(orch.sent).toEqual([]);
  });
});

describe('engine policy for routines (P3-B9)', () => {
  it('a scheduled routine refuses a bot whose engine may not run unattended; Run now still runs it', async () => {
    const copilot = bots.create({ name: 'Copilot', avatar: 'rose', engine: 'copilot' }).id;
    const r = routines.create({ name: 'Nightly', botId: copilot, prompt: 'x', schedule: daily9 });
    const s = start();
    clock.advance(HOUR);
    await settle();
    expect(orch.sent).toEqual([]);
    expect(fired.at(-1)).toMatchObject({ status: 'refused', code: 'ENGINE_NOT_UNATTENDED' });
    expect(routines.get(r.id)?.lastStatus).toBe('refused');

    s.runNow(r.id);
    // The person is there; its mail still waits for them.
    expect(orch.sent).toMatchObject([{ unattended: true, presence: 'here' }]);
    orch.finish();
    await settle();
  });

  it('a scheduled routine refuses a bot whose backup may not run unattended (P3-B7)', async () => {
    const backed = bots.create({ name: 'Backed', avatar: 'gold', engine: 'claude', fallbacks: [{ engine: 'copilot', model: null }] }).id;
    routines.create({ name: 'Nightly backed', botId: backed, prompt: 'x', schedule: daily9 });
    start();
    clock.advance(HOUR);
    await settle();
    expect(orch.sent).toEqual([]);
    expect(fired.at(-1)).toMatchObject({ status: 'refused', code: 'ENGINE_NOT_UNATTENDED' });
  });

  it('a routine that writes in a chat with an engine of its own is judged by that engine, and never falls back quietly', async () => {
    const r = routines.create({ name: 'Nightly', botId, prompt: 'x', schedule: daily9 });
    start();
    clock.advance(HOUR);
    orch.finish();
    await settle();
    expect(orch.sent).toHaveLength(1);
    const chat = routines.get(r.id)?.threadId ?? '';
    threads.setChoice(chat, { model: null, engine: 'codex' });
    clock.advance(DAY);
    await settle();
    expect(orch.sent).toHaveLength(1);
    expect(fired.at(-1)).toMatchObject({ status: 'refused', code: 'ENGINE_NOT_UNATTENDED' });
    // Back on the bot's own engine it runs again; so does a routine that starts a new chat each time.
    threads.setChoice(chat, { model: null, engine: null });
    clock.advance(DAY);
    orch.finish();
    await settle();
    expect(orch.sent).toHaveLength(2);
    threads.setChoice(chat, { model: null, engine: 'codex' });
    routines.update(r.id, { threadMode: 'new' });
    clock.advance(DAY);
    orch.finish();
    await settle();
    expect(orch.sent).toHaveLength(3);
  });

  it('a chat moved from an engine that may not run unattended to one that may runs its routine', async () => {
    const copilot = bots.create({ name: 'Copilot', avatar: 'rose', engine: 'copilot' }).id;
    const r = routines.create({ name: 'Nightly', botId: copilot, prompt: 'x', schedule: daily9 });
    const s = start();
    s.runNow(r.id);
    orch.finish();
    await settle();
    threads.setChoice(routines.get(r.id)?.threadId ?? '', { model: null, engine: 'claude' });
    clock.advance(HOUR);
    expect(orch.sent).toHaveLength(2);
    orch.finish();
    await settle();
  });

  it('a routine that writes in a chat with a team is judged by every role of the team and their backups', async () => {
    const r = routines.create({ name: 'Nightly', botId, prompt: 'x', schedule: daily9 });
    start();
    clock.advance(HOUR);
    orch.finish();
    await settle();
    const teams = new TeamRows(db);
    const team = (over: Partial<TeamRole>) => teams.changeTeam('t', { name: 'Team', botId, roles: rolesOf([role({ engine: 'claude', model: null, effort: null }), role({ kind: 'builder', engine: 'claude', model: null, effort: null, ...over })]) });
    teams.addTeam('t', { name: 'Team', botId, roles: [] });
    db.prepare("UPDATE thread SET team_id = 't' WHERE id = ?").run(routines.get(r.id)?.threadId ?? '');
    for (const over of [{ engine: 'antigravity' }, { backups: [{ engine: 'codex', model: null }] }] satisfies Partial<TeamRole>[]) {
      team(over);
      clock.advance(DAY);
      await settle();
      expect(orch.sent).toHaveLength(1);
      expect(fired.at(-1)).toMatchObject({ status: 'refused', code: 'ENGINE_NOT_UNATTENDED' });
    }
    team({ engine: 'openai' });
    clock.advance(DAY);
    orch.finish();
    await settle();
    expect(orch.sent).toHaveLength(2);
  });

  it('a room routine is refused when any live member is on such an engine', async () => {
    const copilot = bots.create({ name: 'Copilot', avatar: 'rose', engine: 'copilot' }).id;
    const room = rooms.create({ name: 'Team', memberIds: [botId, copilot] });
    routines.create({ name: 'Room nightly', roomId: room.id, prompt: 'x', schedule: daily9 });
    start();
    clock.advance(HOUR);
    await settle();
    expect(orch.sent).toEqual([]);
    expect(fired.at(-1)).toMatchObject({ status: 'refused', code: 'ENGINE_NOT_UNATTENDED' });
  });
});

describe('routines run a skill (P12-S4)', () => {
  it('a scheduled /skill routine asks its bot to load that skill; an unknown name stays as written', () => {
    const seen: (string | null)[] = [];
    const r = routines.create({ name: 'Expenses', botId, prompt: '/expense-report for this week', schedule: daily9 });
    start((routine) => {
      seen.push(routine.botId);
      return ['expense-report'];
    });
    clock.advance(HOUR);
    expect(orch.sent[0]?.text).toBe(
      'Use your saved skill "expense-report": load its steps with skills__use first, then follow them.\n\nfor this week',
    );
    expect(orch.sent[0]?.unattended).toBe(true);
    expect(seen).toEqual([botId]);
    expect(r.prompt).toBe('/expense-report for this week');
    expect(routineSkillText('/expense-reprot for this week', ['expense-report'])).toBe('/expense-reprot for this week');
    expect(routineSkillName('no slash here')).toBeNull();
  });
});

describe('routines started by an event (P12-S6)', () => {
  const deploy = { kind: 'event', source: 'github', name: 'deploy' } as const;

  it('an event fires each enabled routine waiting for it, unattended, with the event as outside data', async () => {
    const a = routines.create({ name: 'On deploy', botId, prompt: 'check the site', schedule: deploy });
    routines.create({ name: 'Also on deploy', botId, prompt: 'tell the team', schedule: deploy });
    const off = routines.create({ name: 'Off', botId, prompt: 'x', schedule: deploy, enabled: false });
    routines.create({ name: 'Other event', botId, prompt: 'x', schedule: { kind: 'event', source: 'github', name: 'push' } });
    expect(a.nextRunAt).toBeNull();
    const s = start();
    clock.advance(DAY);
    expect(orch.sent).toEqual([]);
    expect(s.fireEvent({ source: 'github', name: 'deploy', text: '{"ref":"main"}' })).toBe(2);
    expect(orch.sent.map((m) => m.text)).toEqual(['check the site', 'tell the team']);
    const first = orch.sent[0] as { unattended?: boolean; context?: { source: string; text: string } };
    expect(first.unattended).toBe(true);
    expect(first.context).toEqual({ source: 'the github event "deploy"', text: '{"ref":"main"}' });
    expect(fired.map((f) => f.trigger)).toEqual(['event', 'event']);
    expect(routines.get(off.id)?.lastRunAt).toBeNull();
    orch.finish('done');
    await settle();
    expect(routines.get(a.id)).toMatchObject({ lastStatus: 'done', nextRunAt: null });
  });

  it('a routine still running skips the event, and an unknown event starts nothing', async () => {
    routines.create({ name: 'On deploy', botId, prompt: 'check', schedule: deploy });
    const s = start();
    expect(s.fireEvent({ source: 'github', name: 'deploy' })).toBe(1);
    expect(s.fireEvent({ source: 'github', name: 'deploy' })).toBe(0);
    expect(s.fireEvent({ source: 'slack', name: 'deploy' })).toBe(0);
    expect(orch.sent).toHaveLength(1);
    expect((orch.sent[0] as { context?: { text: string } }).context?.text).toBe('(the event had no text)');
    orch.finish();
    await settle();
  });

  it('the event text is cut to its limit', () => {
    routines.create({ name: 'On alert', botId, prompt: 'look', schedule: { kind: 'event', source: 'webhook', name: 'alert' } });
    const s = start();
    s.fireEvent({ source: 'webhook', name: 'alert', text: 'x'.repeat(10_000) });
    expect((orch.sent[0] as { context?: { text: string } }).context?.text).toHaveLength(4000);
    orch.finish();
  });
});

describe('the routine_run table takes event runs (P12-S6 migration v32)', () => {
  it('stores an event trigger, and going back drops only event rows', () => {
    const r = routines.create({ name: 'Daily', botId, prompt: 'x', schedule: daily9 });
    db.exec('PRAGMA foreign_keys = OFF');
    const insert = db.prepare('INSERT INTO routine_run (run_id, routine_id, trigger, created_at) VALUES (?, ?, ?, ?)');
    insert.run('r1', r.id, 'event', '2026-12-11T05:00:00.000Z');
    insert.run('r2', r.id, 'schedule', '2026-12-11T05:00:00.000Z');
    expect(() => insert.run('r3', r.id, 'nonsense', '2026-12-11T05:00:00.000Z')).toThrow();
    const v32 = MIGRATIONS.find((m) => m.version === 32);
    expect(v32?.name).toBe('routine-event-trigger');
    db.exec(v32?.down ?? '');
    expect(db.prepare('SELECT run_id FROM routine_run ORDER BY run_id').all()).toEqual([{ run_id: 'r2' }]);
    expect(() => insert.run('r4', r.id, 'event', '2026-12-11T05:00:00.000Z')).toThrow();
  });
});

describe('routines back off after site blocks (Grok Bot 1.11.3 parity)', () => {
  /** One firing of the routine in which the bots' browser met a human check (or not), then settled. */
  async function fireOnce(blocked: boolean, outcome: RunOutcome = 'done'): Promise<void> {
    clock.advance(DAY);
    const threadId = orch.sent.at(-1)?.threadId ?? '';
    if (blocked) expect(scheduler?.siteBlocked(threadId)).toBe(true);
    orch.finish(outcome);
    await settle();
  }

  it('three runs in a row stopped at a human check pause the routine and say why', async () => {
    const r = routines.create({ name: 'Bookings', botId, prompt: 'x', schedule: daily9 });
    start();
    await fireOnce(true);
    await fireOnce(true);
    expect(routines.get(r.id)?.enabled).toBe(true);
    await fireOnce(true);
    expect(routines.get(r.id)).toMatchObject({ enabled: false, nextRunAt: null });
    expect(fired.at(-1)).toMatchObject({ status: 'done', code: 'SITE_BLOCKED_PAUSED' });
    // Paused: the next day fires nothing.
    clock.advance(DAY);
    expect(orch.sent).toHaveLength(3);
  });

  it('a run that gets through resets the count; a block seen twice in one run counts once', async () => {
    const r = routines.create({ name: 'Prices', botId, prompt: 'x', schedule: daily9 });
    start();
    await fireOnce(true);
    await fireOnce(true);
    await fireOnce(false);
    clock.advance(DAY);
    const threadId = orch.sent.at(-1)?.threadId ?? '';
    scheduler?.siteBlocked(threadId);
    scheduler?.siteBlocked(threadId);
    orch.finish();
    await settle();
    await fireOnce(true);
    expect(routines.get(r.id)?.enabled).toBe(true);
    expect(fired.every((f) => f.code !== 'SITE_BLOCKED_PAUSED')).toBe(true);
  });

  it("a block in a thread with no routine running is not a routine's", () => {
    const r = routines.create({ name: 'Idle', botId, prompt: 'x', schedule: daily9 });
    start();
    expect(scheduler?.siteBlocked('no-such-thread')).toBe(false);
    expect(scheduler?.siteBlocked(null)).toBe(false);
    expect(routines.get(r.id)?.enabled).toBe(true);
  });

  it('a run stopped or failed after a block still counts as blocked', async () => {
    const r = routines.create({ name: 'Tickets', botId, prompt: 'x', schedule: daily9 });
    start();
    await fireOnce(true, 'error');
    await fireOnce(true, 'cancelled');
    await fireOnce(true, 'done');
    expect(routines.get(r.id)?.enabled).toBe(false);
  });
});
