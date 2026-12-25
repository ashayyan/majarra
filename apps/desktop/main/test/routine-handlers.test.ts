/** P5-B1: routine.* handlers, the routine.fired push, and routine.runNow through the orchestrator. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import {
  AuditLog,
  BotStore,
  FakeEngine,
  Orchestrator,
  RoomCaps,
  RoutineForecaster,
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

describe('routine.previewSchedule (P5-F4)', () => {
  it('reads a schedule set directly: tidied cron, echo, and the next 3 times in the zone, by the scheduler', async () => {
    const dispatch = createIpcDispatcher(handlersWith());
    await expect(dispatch('routine.previewSchedule', { schedule: { kind: 'cron', expr: ' 0  9 * *  * ' } })).resolves.toEqual({
      ok: true,
      data: {
        schedule: daily9,
        echo: 'Every day at 9:00 AM',
        // 09:00 in Riyadh is 06:00Z, still ahead today.
        nextRuns: ['2026-12-11T06:00:00.000Z', '2026-12-12T06:00:00.000Z', '2026-12-13T06:00:00.000Z'],
      },
    });
    await expect(dispatch('routine.previewSchedule', { schedule: daily9, timezone: 'UTC' })).resolves.toMatchObject({
      ok: true,
      data: { nextRuns: ['2026-12-11T09:00:00.000Z', '2026-12-12T09:00:00.000Z', '2026-12-13T09:00:00.000Z'] },
    });
    // An interval counts from now, as a new or changed schedule does.
    await expect(dispatch('routine.previewSchedule', { schedule: { kind: 'interval', minutes: 90 } })).resolves.toEqual({
      ok: true,
      data: {
        schedule: { kind: 'interval', minutes: 90 },
        echo: 'Every 90 minutes',
        nextRuns: ['2026-12-11T06:30:00.000Z', '2026-12-11T08:00:00.000Z', '2026-12-11T09:30:00.000Z'],
      },
    });
  });

  it('a stored one-shot already past has no next time, and is not refused', async () => {
    const dispatch = createIpcDispatcher(handlersWith());
    await expect(dispatch('routine.previewSchedule', { schedule: { kind: 'once', at: '2026-12-01T06:00:00.000Z' } })).resolves.toMatchObject({
      ok: true,
      data: { schedule: { kind: 'once', at: '2026-12-01T06:00:00.000Z' }, nextRuns: [] },
    });
  });

  it('judges what the editor cannot: a cron that does not read or never fires, an interval out of range', async () => {
    const dispatch = createIpcDispatcher(handlersWith());
    for (const expr of ['61 * * * *', '0 9 * *', 'every day', '0 0 31 2 *']) {
      await expect(dispatch('routine.previewSchedule', { schedule: { kind: 'cron', expr } })).resolves.toEqual({
        ok: false,
        error: { code: 'SCHEDULE_NOT_UNDERSTOOD', message: 'The schedule was not understood' },
      });
    }
    for (const minutes of [0, 4, 44_641]) {
      await expect(dispatch('routine.previewSchedule', { schedule: { kind: 'interval', minutes } })).resolves.toMatchObject({
        ok: false,
        error: { code: 'SCHEDULE_OUT_OF_RANGE' },
      });
    }
    await expect(dispatch('routine.previewSchedule', { schedule: { kind: 'interval', minutes: 5 } })).resolves.toMatchObject({ ok: true });
    await expect(dispatch('routine.previewSchedule', { schedule: { kind: 'interval', minutes: 44_640 } })).resolves.toMatchObject({ ok: true });
  });
});

describe('routine.forecast (P5-B2)', () => {
  it('answers the checked forecast; unknown is NOT_FOUND; a bad request never reaches it', async () => {
    const forecaster = new RoutineForecaster({ db, routines, now: () => NOW });
    const dispatch = createIpcDispatcher(handlersWith({ forecaster }));
    const r = routines.create({ name: 'Every 4h', botId, prompt: 'x', schedule: { kind: 'interval', minutes: 240 }, capDaily: 2 });
    await expect(dispatch('routine.forecast', { routineId: r.id })).resolves.toEqual({
      ok: true,
      data: {
        routineId: r.id,
        runsNext24h: 6,
        // Before midnight on this PC's own clock, the day caps count on.
        runsLeftToday: expect.any(Number),
        avgCostUsd: null,
        runsAveraged: 0,
        cap: { source: 'routine', capUsd: 2, spentUsd: 0 },
        projectedUsd: null,
        overCap: false,
        passesAtRun: null,
        onPlan: true,
      },
    });
    await expect(dispatch('routine.forecast', { routineId: UNKNOWN })).resolves.toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    await expect(dispatch('routine.forecast', { routineId: r.id, days: 7 })).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it('a forecast of the wrong shape never crosses', async () => {
    const forecaster = { forecast: () => ({ routineId: 'x', runsNext24h: -1 }) as never };
    const dispatch = createIpcDispatcher(handlersWith({ forecaster }));
    const r = routines.create({ name: 'R', botId, prompt: 'x', schedule: daily9 });
    await expect(dispatch('routine.forecast', { routineId: r.id })).resolves.toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });

  it('without a forecaster it is not implemented', async () => {
    const dispatch = createIpcDispatcher(handlersWith());
    const r = routines.create({ name: 'R', botId, prompt: 'x', schedule: daily9 });
    await expect(dispatch('routine.forecast', { routineId: r.id })).resolves.toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
  });
});

describe('routine.* without a routine store', () => {
  it('are not implemented, but parseSchedule and previewSchedule still work', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads }));
    await expect(dispatch('routine.list', {})).resolves.toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
    await expect(dispatch('routine.parseSchedule', { text: 'every day at 9', timezone: 'UTC' })).resolves.toMatchObject({
      ok: true,
      data: { schedule: daily9, nextRuns: expect.arrayContaining([expect.stringMatching(/T09:00:00\.000Z$/)]) },
    });
    await expect(dispatch('routine.previewSchedule', { schedule: daily9, timezone: 'UTC' })).resolves.toMatchObject({
      ok: true,
      data: { schedule: daily9 },
    });
  });
});

describe('routine.* (P5-B1)', () => {
  it('create, list, get, update and delete, each change audited by name and the scheduler re-armed', async () => {
    const tick = vi.spyOn(scheduler, 'tick');
    const dispatch = createIpcDispatcher(handlersWith());
    const created = await dispatch('routine.create', { name: 'Morning summary', botId, prompt: 'secret-ish prompt', schedule: daily9, capDaily: 0.5 });
    expect(created).toMatchObject({
      ok: true,
      data: { name: 'Morning summary', botId, timezone: 'Asia/Riyadh', capDaily: 0.5, nextRunAt: '2026-12-11T06:00:00.000Z' },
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
      ['routine_change', 'deleted: Morning summary'],
      ['routine_change', 'updated: Morning summary (enabled)'],
      ['routine_change', 'created: Morning summary'],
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
      error: { code: 'ROUTINE_LIMIT', message: 'At most 50 routines per bot or room' },
    });
  });

  it('parseSchedule answers the schedule, its echo and the next 3 times; unknown text is a typed error that never echoes it', async () => {
    const dispatch = createIpcDispatcher(handlersWith());
    // Friday 08:00 in Riyadh: the next workdays at 19:00 (16:00Z) are Sunday, Monday, Tuesday.
    await expect(dispatch('routine.parseSchedule', { text: 'every workday at 7pm' })).resolves.toEqual({
      ok: true,
      data: {
        schedule: { kind: 'cron', expr: '0 19 * * 0-4' },
        echo: 'Every workday (Sunday to Thursday) at 7:00 PM',
        nextRuns: ['2026-12-13T16:00:00.000Z', '2026-12-14T16:00:00.000Z', '2026-12-15T16:00:00.000Z'],
      },
    });
    await expect(dispatch('routine.parseSchedule', { text: 'every weekday at 7pm', workWeek: 'mon_fri' })).resolves.toMatchObject({
      ok: true,
      data: { schedule: { kind: 'cron', expr: '0 19 * * 1-5' } },
    });
    await expect(dispatch('routine.parseSchedule', { text: 'tomorrow at 10' })).resolves.toMatchObject({
      ok: true,
      data: { schedule: { kind: 'once', at: '2026-12-12T07:00:00.000Z' }, nextRuns: ['2026-12-12T07:00:00.000Z'] },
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

it('a message with a key is kept only once the person says so, and the yes is not a field', async () => {
  const dispatch = createIpcDispatcher(handlersWith());
  const prompt = `Push with ${['gh', 'p_'].join('')}${'aB3dE5fG7h'.repeat(4).slice(0, 36)}`;
  const input = { name: 'Push', botId, prompt, schedule: daily9 };
  expect(await dispatch('routine.create', input)).toMatchObject({ ok: false, error: { code: 'SECRET_IN_TEXT' } });
  expect(routines.list()).toEqual([]);
  expect(await dispatch('routine.create', { ...input, secretOk: true })).toMatchObject({ ok: true, data: { prompt } });
  const routineId = routines.list()[0]?.id;
  expect(await dispatch('routine.update', { routineId, prompt: `Now ${prompt}`, secretOk: true })).toMatchObject({ ok: true, data: { prompt: `Now ${prompt}` } });
  expect(audit.list({ limit: 1 }).events[0]?.summary).toBe('updated: Push (prompt)');
});
