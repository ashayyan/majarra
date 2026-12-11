/** P5-B1: routine.* handlers, the routine.fired push, and routine.runNow through the orchestrator. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import {
  AuditLog,
  BotStore,
  FakeEngine,
  Orchestrator,
  RoomCaps,
  RoutineRuns,
  RoutineScheduler,
  RoutineStore,
  ThreadStore,
  UsageLedger,
  combineCaps,
  openDatabase,
  runMigrations,
} from '@majarra/core';
import { createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';
import { createRoutineFiredSender, type PushTarget } from '../src/run-events.js';

const UNKNOWN = '00000000-0000-4000-8000-00000000ffff';
const NOW = new Date('2026-12-11T05:00:00Z'); // Friday, 08:00 in Riyadh
const daily9 = { kind: 'cron', expr: '0 9 * * *' } as const;

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let routines: RoutineStore;
let runs: RoutineRuns;
let audit: AuditLog;
let scheduler: RoutineScheduler;
let botId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db, { now: () => NOW });
  bots = new BotStore(db);
  routines = new RoutineStore(db, { now: () => NOW, defaultTimeZone: () => 'Asia/Riyadh' });
  runs = new RoutineRuns({ db, now: () => NOW });
  audit = new AuditLog({ db, now: () => NOW });
  const ledger = new UsageLedger({ db, now: () => NOW });
  const orchestrator = new Orchestrator({
    db,
    threads,
    engine: new FakeEngine(),
    onEvent: () => undefined,
    now: () => NOW,
    threadConfigFor: (id) => bots.threadConfig(id),
    caps: combineCaps(new RoomCaps({ db, now: () => NOW }), runs),
    onRunStarted: (run) => runs.runStarted(run),
    onRunEnded: ({ runId }) => ledger.runChanged(runId),
  });
  scheduler = new RoutineScheduler({ db, routines, runs, threads, orchestrator, now: () => NOW, timers: { set: () => 0, clear: () => undefined }, audit });
  botId = bots.create({ name: 'General', avatar: 'sky' }).id;
});
afterEach(async () => {
  await scheduler.idle();
  db.close();
});

const handlersWith = (extra: Partial<Parameters<typeof createDefaultHandlers>[0]> = {}) =>
  createDefaultHandlers({
    appVersion: '0.0.0',
    threads,
    bots,
    routines,
    scheduler,
    audit,
    scheduleClock: { now: () => NOW, timeZone: () => 'Asia/Riyadh' },
    ...extra,
  });

describe('routine.* without a routine store', () => {
  it('are not implemented, but parseSchedule still works', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads }));
    await expect(dispatch('routine.list', {})).resolves.toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
    await expect(dispatch('routine.parseSchedule', { text: 'every day at 9', timezone: 'UTC' })).resolves.toMatchObject({
      ok: true,
      data: { schedule: daily9 },
    });
  });
});

describe('routine.* (P5-B1)', () => {
  it('create, list, get, update and delete, each change audited by name and the scheduler re-armed', async () => {
    const tick = vi.spyOn(scheduler, 'tick');
    const dispatch = createIpcDispatcher(handlersWith());
    const created = await dispatch('routine.create', { name: 'ملخص الصباح', botId, prompt: 'secret-ish prompt', schedule: daily9, capDaily: 0.5 });
    expect(created).toMatchObject({
      ok: true,
      data: { name: 'ملخص الصباح', botId, timezone: 'Asia/Riyadh', capDaily: 0.5, nextRunAt: '2026-12-11T06:00:00.000Z' },
    });
    const id = (created as { data: { id: string } }).data.id;
    await expect(dispatch('routine.list', {})).resolves.toMatchObject({ ok: true, data: { routines: [{ id }] } });
    await expect(dispatch('routine.get', { routineId: id })).resolves.toMatchObject({ ok: true, data: { id } });
    await expect(dispatch('routine.get', { routineId: UNKNOWN })).resolves.toEqual({ ok: true, data: null });
    await expect(dispatch('routine.update', { routineId: id, enabled: false })).resolves.toMatchObject({
      ok: true,
      data: { enabled: false, nextRunAt: null },
    });
    await expect(dispatch('routine.update', { routineId: UNKNOWN, enabled: false })).resolves.toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    await expect(dispatch('routine.delete', { routineId: id })).resolves.toEqual({ ok: true, data: { deleted: true } });
    await expect(dispatch('routine.delete', { routineId: id })).resolves.toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(tick).toHaveBeenCalledTimes(3);
    const log = audit.list({ limit: 10 }).events;
    expect(log.map((e) => [e.kind, e.summary])).toEqual([
      ['routine_change', 'deleted: ملخص الصباح'],
      ['routine_change', 'updated: ملخص الصباح (enabled)'],
      ['routine_change', 'created: ملخص الصباح'],
    ]);
    expect(JSON.stringify(log)).not.toContain('secret-ish');
  });

  it('refusals: unknown bot NOT_FOUND, a past one-shot SCHEDULE_OUT_OF_RANGE, the 51st ROUTINE_LIMIT', async () => {
    const dispatch = createIpcDispatcher(handlersWith());
    await expect(dispatch('routine.create', { name: 'x', botId: UNKNOWN, prompt: 'p', schedule: daily9 })).resolves.toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    await expect(
      dispatch('routine.create', { name: 'x', botId, prompt: 'p', schedule: { kind: 'once', at: '2026-12-01T00:00:00Z' } }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'SCHEDULE_OUT_OF_RANGE' } });
    for (let i = 0; i < 50; i++) routines.create({ name: `R${i}`, botId, prompt: 'p', schedule: daily9 });
    await expect(dispatch('routine.create', { name: 'x', botId, prompt: 'p', schedule: daily9 })).resolves.toMatchObject({
      ok: false,
      error: { code: 'ROUTINE_LIMIT', message: 'At most 50 routines' },
    });
  });

  it('parseSchedule answers the schedule and both echoes; unknown text is a typed error that never echoes it', async () => {
    const dispatch = createIpcDispatcher(handlersWith());
    await expect(dispatch('routine.parseSchedule', { text: 'كل يوم عمل الساعة 7 مساءً' })).resolves.toEqual({
      ok: true,
      data: {
        schedule: { kind: 'cron', expr: '0 19 * * 0-4' },
        echo: { en: 'Every workday (Sunday to Thursday) at 7:00 PM', ar: 'كل يوم عمل (من الأحد إلى الخميس) الساعة 7:00 مساءً' },
      },
    });
    await expect(dispatch('routine.parseSchedule', { text: 'every weekday at 7pm', workWeek: 'mon_fri' })).resolves.toMatchObject({
      ok: true,
      data: { schedule: { kind: 'cron', expr: '0 19 * * 1-5' } },
    });
    await expect(dispatch('routine.parseSchedule', { text: 'tomorrow at 10' })).resolves.toMatchObject({
      ok: true,
      data: { schedule: { kind: 'once', at: '2026-12-12T07:00:00.000Z' } },
    });
    const bad = await dispatch('routine.parseSchedule', { text: 'whenever hunter2 feels like it' });
    expect(bad).toEqual({ ok: false, error: { code: 'SCHEDULE_NOT_UNDERSTOOD', message: 'The schedule was not understood' } });
    await expect(dispatch('routine.parseSchedule', { text: 'every day at 25' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'SCHEDULE_OUT_OF_RANGE' },
    });
  });

  it('runNow starts the routine through the orchestrator; again while it runs is BUSY; unknown is NOT_FOUND', async () => {
    const dispatch = createIpcDispatcher(handlersWith());
    const r = routines.create({ name: 'Morning', botId, prompt: 'plain', schedule: daily9 });
    const res = (await dispatch('routine.runNow', { routineId: r.id })) as { ok: true; data: { threadId: string; runId: string } };
    expect(res.ok).toBe(true);
    await expect(dispatch('routine.runNow', { routineId: r.id })).resolves.toMatchObject({ ok: false, error: { code: 'BUSY' } });
    await scheduler.idle();
    expect(threads.get(res.data.threadId)?.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(db.prepare('SELECT routine_id, trigger FROM routine_run WHERE run_id = ?').get(res.data.runId)).toEqual({
      routine_id: r.id,
      trigger: 'manual',
    });
    await expect(dispatch('routine.runNow', { routineId: UNKNOWN })).resolves.toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('runNow at the routine cap answers ROUTINE_CAP_REACHED with the checked figures', async () => {
    const dispatch = createIpcDispatcher(handlersWith());
    const r = routines.create({ name: 'Capped', botId, prompt: 'plain', schedule: daily9, capDaily: 0 });
    await expect(dispatch('routine.runNow', { routineId: r.id })).resolves.toEqual({
      ok: false,
      error: {
        code: 'ROUTINE_CAP_REACHED',
        message: "The routine reached today's cap",
        cap: { scope: 'routine', scopeId: r.id, capUsd: 0, spentUsd: 0 },
      },
    });
  });

  it('a routine row of the wrong shape never crosses', async () => {
    const leaky = {
      list: () => [{ ...routines.create({ name: 'A', botId, prompt: 'p', schedule: daily9 }), token: 'x' }],
      get: () => null,
      create: () => {
        throw new Error('no');
      },
      update: () => {
        throw new Error('no');
      },
      delete: () => undefined,
    };
    const handlers = handlersWith({ routines: leaky as never });
    const { routines: listed } = await handlers['routine.list']({});
    expect(listed).toHaveLength(1);
    expect(Object.keys(listed[0] ?? {})).not.toContain('token');
  });
});

describe('routine.fired push (P5-B1, AC10)', () => {
  it('pushes checked payloads to every live window and drops bad ones with issue codes only', () => {
    const sent: [string, unknown][] = [];
    const live: PushTarget = { isDestroyed: () => false, send: (c, p) => sent.push([c, p]) };
    const dead: PushTarget = { isDestroyed: () => true, send: () => sent.push(['dead', null]) };
    const drops: unknown[] = [];
    const send = createRoutineFiredSender(() => [live, dead], { onDrop: (issues) => drops.push(issues) });
    const payload = {
      routineId: 'r1',
      name: 'Morning',
      trigger: 'schedule' as const,
      status: 'running' as const,
      threadId: 't1',
      runId: 'run1',
      at: NOW.toISOString(),
    };
    send(payload);
    send({ ...payload, prompt: 'leak' } as never);
    expect(sent).toEqual([['routine.fired', payload]]);
    expect(JSON.stringify(drops)).not.toContain('leak');
  });
});
