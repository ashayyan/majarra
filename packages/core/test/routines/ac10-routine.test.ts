/**
 * AC10 (PLAN §7): the scheduler runs a daily task unattended and reports it (routine.fired), here
 * through the real orchestrator and FakeEngine on a fake wall clock. The routine's message is a
 * person's message in every way that matters: its run rows, the bot's budget, the room's cap,
 * approval levels, audit and redaction. Plus the routine's own daily cap (P2-B7 scope 'routine'):
 * refused before a run, stopped between tool steps mid-run, rolled up per routine by the ledger,
 * and a person's own message in the routine's thread never counting against it. And the kill
 * switch: it stops a routine's run; the scheduler keeps going.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { RunEventPayload } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuditLog } from '../../src/audit/audit-log.js';
import { EngineRouter } from '../../src/engines/engine-router.js';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import { BotBudget } from '../../src/ledger/bot-budget.js';
import { RoomCaps, combineCaps } from '../../src/ledger/spending-caps.js';
import { UsageLedger } from '../../src/ledger/usage-ledger.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { RoutineRuns } from '../../src/routines/routine-runs.js';
import { RoutineStore } from '../../src/routines/routine-store.js';
import { RoutineScheduler, type RoutineFiring } from '../../src/routines/scheduler.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { FakeClock } from './fake-clock.js';

const text = (t: string) => ({ kind: 'emit', event: { type: 'text_delta', text: t } }) as const;
const usage = (costUsd: number) => ({ kind: 'emit', event: { type: 'usage', inputTokens: 10, outputTokens: 5, costUsd } }) as const;
const tool = (id: string) =>
  [
    { kind: 'emit', event: { type: 'tool_call', toolCallId: id, name: 'Read', input: { file_path: `${id}.md` } } },
    { kind: 'tool_result', toolCallId: id, status: 'done' },
  ] as const;
const done = { kind: 'emit', event: { type: 'result', status: 'completed' } } as const;
const slow = { kind: 'delay', ms: 200 } as const;

const SCRIPTS: Record<string, FakeScript> = {
  'Summarise my mail': [text('Summary of today: '), usage(0.01), text('nothing new.'), done],
  // Three tool steps, $0.02 after each.
  steps: [...tool('t1'), usage(0.02), ...tool('t2'), usage(0.02), ...tool('t3'), usage(0.02), text('all done'), done],
  plain: [text('ok'), usage(0.01), done],
  slow: [text('working'), slow, slow, slow, text('done'), done],
};

let db: DatabaseSync;
let clock: FakeClock;
let threads: ThreadStore;
let bots: BotStore;
let rooms: RoomStore;
let routines: RoutineStore;
let runs: RoutineRuns;
let ledger: UsageLedger;
let orchestrator: Orchestrator;
let scheduler: RoutineScheduler;
let fired: RoutineFiring[];
let events: RunEventPayload[];
let botId: string;

beforeEach(() => {
  // Thursday 10 December 2026, 22:00 in Riyadh: the app is open overnight.
  clock = new FakeClock('2026-12-10T19:00:00Z');
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db, { now: clock.now });
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  routines = new RoutineStore(db, { now: clock.now, defaultTimeZone: () => 'Asia/Riyadh' });
  runs = new RoutineRuns({ db, now: clock.now });
  ledger = new UsageLedger({ db, now: clock.now });
  const audit = new AuditLog({ db, now: clock.now });
  fired = [];
  events = [];
  orchestrator = new Orchestrator({
    db,
    threads,
    engine: new EngineRouter({ defaultEngine: 'openai', engines: { openai: new FakeEngine({ scripts: SCRIPTS }) } }),
    onEvent: (p) => events.push(p),
    now: clock.now,
    threadConfigFor: (id) => bots.threadConfig(id),
    roomFor: (id) => rooms.routing(id),
    budget: new BotBudget({ db, now: clock.now }),
    caps: combineCaps(new RoomCaps({ db, now: clock.now }), runs),
    onRunStarted: (run) => runs.runStarted(run),
    onRunEnded: ({ runId }) => ledger.runChanged(runId),
    audit,
  });
  scheduler = new RoutineScheduler({
    db,
    routines,
    runs,
    threads,
    orchestrator,
    now: clock.now,
    timers: clock,
    audit,
    onFired: (f) => fired.push(f),
  });
  botId = bots.create({ name: 'General', avatar: 'sky', engine: 'openai' }).id;
});
afterEach(async () => {
  scheduler.stop();
  await scheduler.idle();
  db.close();
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const runRows = () =>
  db.prepare('SELECT r.id, r.thread_id, r.status, r.stopped_by, rr.routine_id, rr.trigger FROM run r LEFT JOIN routine_run rr ON rr.run_id = r.id ORDER BY r.rowid').all() as {
    id: string;
    thread_id: string;
    status: string;
    stopped_by: string | null;
    routine_id: string | null;
    trigger: string | null;
  }[];
const capSpend = (routineId: string, day: string) =>
  db.prepare("SELECT runs, cost_usd FROM cap_spend_daily WHERE day = ? AND scope = 'routine' AND scope_id = ?").get(day, routineId);

describe('AC10: a daily routine runs unattended and reports (P5-B1)', () => {
  it('fires at 09:00 each day through the orchestrator, writes the reply, and reports start and finish', async () => {
    const r = routines.create({ name: 'Morning summary', botId, prompt: 'Summarise my mail', schedule: { kind: 'cron', expr: '0 9 * * *' } });
    scheduler.start();
    clock.advance(10 * HOUR + 59 * 60_000); // 08:59 Riyadh
    expect(fired).toEqual([]);
    clock.advance(60_000); // 09:00
    await scheduler.idle();

    const [first] = runRows();
    expect(first).toMatchObject({ status: 'done', routine_id: r.id, trigger: 'schedule' });
    const thread = threads.get(first?.thread_id ?? '');
    expect(thread).toMatchObject({ title: 'Morning summary', botId });
    expect(thread?.messages.map((m) => [m.role, m.text])).toEqual([
      ['user', 'Summarise my mail'],
      ['assistant', 'Summary of today: nothing new.'],
    ]);
    // The in-app notification: started, then done, naming the thread and run.
    expect(fired).toEqual([
      { routineId: r.id, name: 'Morning summary', trigger: 'schedule', status: 'running', threadId: thread?.id, runId: first?.id, at: '2026-12-11T06:00:00.000Z' },
      { routineId: r.id, name: 'Morning summary', trigger: 'schedule', status: 'done', threadId: thread?.id, runId: first?.id, at: '2026-12-11T06:00:00.000Z' },
    ]);
    // The reply streamed like any other (run.event).
    expect(events.some((e) => e.threadId === thread?.id && e.event.type === 'result')).toBe(true);
    expect(routines.get(r.id)).toMatchObject({ lastStatus: 'done', threadId: thread?.id, nextRunAt: '2026-12-12T06:00:00.000Z' });

    // Next day, same thread, a second turn.
    clock.advance(DAY);
    await scheduler.idle();
    expect(runRows().map((x) => [x.thread_id, x.status])).toEqual([
      [thread?.id, 'done'],
      [thread?.id, 'done'],
    ]);
    expect(threads.get(thread?.id ?? '')?.messages).toHaveLength(4);
    // Ledger: the routine's cost is rolled up per routine.
    expect(capSpend(r.id, '2026-12-11')).toEqual({ runs: 1, cost_usd: 0.01 });
    expect(capSpend(r.id, '2026-12-12')).toEqual({ runs: 1, cost_usd: 0.01 });
  });

  it('a room routine routes like a message: untagged goes to the lead, every member run linked', async () => {
    const second = bots.create({ name: 'Researcher', avatar: 'oasis', engine: 'openai' }).id;
    const roomId = rooms.create({ name: 'Team', memberIds: [botId, second] }).id;
    const r = routines.create({ name: 'Standup', roomId, prompt: '@General @Researcher plain', schedule: { kind: 'cron', expr: '0 9 * * *' } });
    scheduler.start();
    clock.advance(12 * HOUR);
    await scheduler.idle();
    const rows = runRows();
    expect(rows).toHaveLength(2);
    expect(rows.every((x) => x.routine_id === r.id && x.status === 'done')).toBe(true);
  });
});

describe('routine cap (P2-B7 scope routine, P5-B1)', () => {
  it('stops the run between tool steps once the routine crosses its cap, stopped_by = cap', async () => {
    const r = routines.create({ name: 'Crawler', botId, prompt: 'steps', schedule: { kind: 'cron', expr: '0 9 * * *' }, capDaily: 0.03 });
    scheduler.start();
    clock.advance(12 * HOUR);
    await scheduler.idle();
    const [run] = runRows();
    expect(run).toMatchObject({ status: 'cancelled', stopped_by: 'cap', routine_id: r.id });
    const result = events.map((e) => e.event).find((e) => e.runId === run?.id && e.type === 'result');
    expect(result).toMatchObject({
      status: 'cancelled',
      stop: { reason: 'cap', scope: 'routine', scopeId: r.id, capUsd: 0.03, spentUsd: 0.04 },
    });
    // Stopped between steps: the third tool never ran.
    expect(db.prepare('SELECT tool FROM tool_run WHERE run_id = ?').all(run?.id ?? '')).toHaveLength(2);
    expect(fired.map((f) => f.status)).toEqual(['running', 'cancelled']);
  });

  it('a routine at its cap today is refused before the next run (ROUTINE_CAP_REACHED); tomorrow it runs again', async () => {
    const r = routines.create({
      name: 'Twice',
      botId,
      prompt: 'plain',
      schedule: { kind: 'interval', minutes: 60 },
      capDaily: 0.01,
    });
    scheduler.start();
    clock.advance(HOUR);
    await scheduler.idle();
    clock.advance(HOUR);
    await scheduler.idle();
    // The first run reaches the $0.01 cap with its own usage and is stopped there; the next is refused.
    expect(fired.map((f) => [f.status, f.code])).toEqual([
      ['running', undefined],
      ['cancelled', undefined],
      ['refused', 'ROUTINE_CAP_REACHED'],
    ]);
    expect(runRows()).toHaveLength(1);
    expect(routines.get(r.id)?.lastStatus).toBe('refused');
    // A new local day in Riyadh (midnight) resets the cap.
    clock.advance(DAY);
    await scheduler.idle();
    expect(runRows().length).toBeGreaterThan(1);
  });

  it("a person's own message in the routine's thread never counts against the routine", async () => {
    const r = routines.create({ name: 'Morning', botId, prompt: 'plain', schedule: { kind: 'cron', expr: '0 9 * * *' }, capDaily: 0.015 });
    scheduler.start();
    clock.advance(12 * HOUR);
    await scheduler.idle();
    const threadId = routines.get(r.id)?.threadId ?? '';
    // The person asks a follow-up in the same thread: not a routine run, no routine cap applies.
    await orchestrator.send({ threadId, text: 'plain' }).done;
    await orchestrator.send({ threadId, text: 'plain' }).done;
    expect(runRows().map((x) => [x.routine_id, x.status])).toEqual([
      [r.id, 'done'],
      [null, 'done'],
      [null, 'done'],
    ]);
    expect(capSpend(r.id, '2026-12-11')).toEqual({ runs: 1, cost_usd: 0.01 });
  });

  it("the routine's cap check is primary-key lookups", () => {
    const plans = runs.queryPlans();
    expect(plans[0]).toMatch(/USING INDEX sqlite_autoindex_routine_1|USING PRIMARY KEY/);
    expect(plans[1]).toMatch(/sqlite_autoindex_cap_spend_daily_1|PRIMARY KEY/);
  });
});

describe('kill switch and the scheduler (P5-B1)', () => {
  it('run.stopAll cancels an active routine run; the scheduler keeps going and fires the next time', async () => {
    const r = routines.create({ name: 'Slow', botId, prompt: 'slow', schedule: { kind: 'cron', expr: '0 9 * * *' } });
    scheduler.start();
    clock.advance(12 * HOUR);
    expect(scheduler.activeCount).toBe(1);
    await orchestrator.stopAll();
    await scheduler.idle();
    expect(runRows()[0]?.status).toBe('cancelled');
    expect(routines.get(r.id)?.lastStatus).toBe('cancelled');
    expect(fired.map((f) => f.status)).toEqual(['running', 'cancelled']);
    // Not paused: tomorrow's time still fires.
    clock.advance(DAY);
    await scheduler.idle();
    expect(runRows().map((x) => x.status)).toEqual(['cancelled', 'done']);
  });

  it('runNow fires outside the schedule and leaves the next time as it was', async () => {
    const r = routines.create({ name: 'Morning', botId, prompt: 'plain', schedule: { kind: 'cron', expr: '0 9 * * *' } });
    scheduler.start();
    const started = scheduler.runNow(r.id);
    await scheduler.idle();
    expect(runRows()).toEqual([expect.objectContaining({ id: started.runId, thread_id: started.threadId, trigger: 'manual', status: 'done' })]);
    expect(routines.get(r.id)?.nextRunAt).toBe('2026-12-11T06:00:00.000Z');
    const log = new AuditLog({ db }).list({ limit: 20 }).events.filter((e) => e.kind === 'routine_run');
    expect(log.map((e) => e.summary)).toEqual(['Morning: done (manual)', 'Morning: running (manual)']);
  });
});
