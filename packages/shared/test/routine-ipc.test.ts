import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES, IPC_PUSH_CHANNEL_NAMES, ROUTINE_FIRED_CHANNEL } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';
import {
  ROUTINE_CHANNELS,
  isTimeZone,
  parseRoutineFiredPayload,
  routineResponseSchemas,
  scheduleSchema,
} from '../src/routine.js';

/** P5-B1: routines over IPC, strict zod both ways. */
const BOT = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01';
const ROOM = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1b01';
const ROUTINE = '0d6c1b2a-3f40-4a51-8b62-7c8d9e0f1c01';
const ok = (channel: string, payload: unknown) => parseIpcRequest(channel, payload).ok;
const daily = { kind: 'cron', expr: '0 9 * * *' } as const;
const create = { name: 'Morning brief', botId: BOT, prompt: 'لخّص بريدي', schedule: daily };

const routine = {
  id: ROUTINE,
  name: 'Morning brief',
  botId: BOT,
  roomId: null,
  prompt: 'لخّص بريدي',
  schedule: daily,
  timezone: 'Asia/Riyadh',
  enabled: true,
  capDaily: 0.5,
  catchUp: 'run_once',
  threadMode: 'same',
  notify: true,
  threadId: null,
  lastRunAt: null,
  lastStatus: null,
  nextRunAt: '2026-12-12T06:00:00.000Z',
  createdAt: '2026-12-11T09:00:00.000Z',
  updatedAt: '2026-12-11T09:00:00.000Z',
};

describe('routine.* channels (P5-B1)', () => {
  it('are allowlisted', () => {
    expect(ROUTINE_CHANNELS).toEqual([
      'routine.list',
      'routine.get',
      'routine.create',
      'routine.update',
      'routine.delete',
      'routine.runNow',
      'routine.parseSchedule',
      'routine.previewSchedule',
      'routine.forecast',
    ]);
    for (const c of ROUTINE_CHANNELS) expect(IPC_CHANNEL_NAMES).toContain(c);
  });

  it('routine.create takes one target, a prompt and a schedule; options are optional and strict', () => {
    expect(ok('routine.create', create)).toBe(true);
    expect(ok('routine.create', { ...create, botId: undefined, roomId: ROOM })).toBe(true);
    expect(
      ok('routine.create', {
        ...create,
        timezone: 'Asia/Riyadh',
        enabled: false,
        capDaily: null,
        catchUp: 'skip',
        threadMode: 'new',
        notify: false,
      }),
    ).toBe(true);
    for (const bad of [
      { ...create, botId: undefined },
      { ...create, roomId: ROOM },
      { ...create, botId: 'not-a-uuid' },
      { ...create, name: '  ' },
      { ...create, name: 'x'.repeat(61) },
      { ...create, name: 'a‮b' },
      { ...create, prompt: '   ' },
      { ...create, prompt: 'x'.repeat(8001) },
      { ...create, timezone: 'Mars/Olympus' },
      { ...create, timezone: '../etc' },
      { ...create, capDaily: -1 },
      { ...create, capDaily: 1001 },
      { ...create, catchUp: 'burst' },
      { ...create, threadMode: 'any' },
      { ...create, notify: 'yes' },
      { ...create, extra: 1 },
      { ...create, schedule: { kind: 'cron', expr: '61 * * * *' } },
      { ...create, schedule: { kind: 'interval', minutes: 1 } },
      { ...create, schedule: { kind: 'interval', minutes: 30.5 } },
      { ...create, schedule: { kind: 'once', at: 'tomorrow' } },
      { ...create, schedule: { kind: 'weekly' } },
    ]) {
      expect(ok('routine.create', bad)).toBe(false);
    }
  });

  it('routine.update needs one field besides the id, and never both targets', () => {
    expect(ok('routine.update', { routineId: ROUTINE, enabled: false })).toBe(true);
    expect(ok('routine.update', { routineId: ROUTINE, capDaily: null })).toBe(true);
    expect(ok('routine.update', { routineId: ROUTINE, roomId: ROOM })).toBe(true);
    expect(ok('routine.update', { routineId: ROUTINE })).toBe(false);
    expect(ok('routine.update', { routineId: ROUTINE, botId: BOT, roomId: ROOM })).toBe(false);
    expect(ok('routine.update', { routineId: 'x', enabled: true })).toBe(false);
  });

  it('get, delete and runNow take only the routine id; list takes nothing', () => {
    for (const c of ['routine.get', 'routine.delete', 'routine.runNow']) {
      expect(ok(c, { routineId: ROUTINE })).toBe(true);
      expect(ok(c, {})).toBe(false);
      expect(ok(c, { routineId: ROUTINE, force: true })).toBe(false);
    }
    expect(ok('routine.list', {})).toBe(true);
    expect(ok('routine.list', { all: true })).toBe(false);
  });

  it('routine.parseSchedule takes a sentence (1..200), an optional zone and work week', () => {
    expect(ok('routine.parseSchedule', { text: 'كل يوم الساعة 9' })).toBe(true);
    expect(ok('routine.parseSchedule', { text: 'every weekday at 7pm', timezone: 'Asia/Dubai', workWeek: 'mon_fri' })).toBe(true);
    expect(ok('routine.parseSchedule', { text: '   ' })).toBe(false);
    expect(ok('routine.parseSchedule', { text: 'x'.repeat(201) })).toBe(false);
    expect(ok('routine.parseSchedule', { text: 'daily', workWeek: 'fri_sat' })).toBe(false);
  });

  it('routine.previewSchedule takes a schedule by shape only (main judges it) and an optional zone', () => {
    expect(ok('routine.previewSchedule', { schedule: { kind: 'cron', expr: '0 9 * * *' } })).toBe(true);
    expect(ok('routine.previewSchedule', { schedule: { kind: 'interval', minutes: 90 }, timezone: 'Asia/Riyadh' })).toBe(true);
    expect(ok('routine.previewSchedule', { schedule: { kind: 'once', at: '2026-12-12T07:00:00.000Z' } })).toBe(true);
    // Not its job: main answers SCHEDULE_NOT_UNDERSTOOD / SCHEDULE_OUT_OF_RANGE for these.
    expect(ok('routine.previewSchedule', { schedule: { kind: 'cron', expr: '61 * * * *' } })).toBe(true);
    expect(ok('routine.previewSchedule', { schedule: { kind: 'interval', minutes: 2 } })).toBe(true);
    // Shape: a string of at most 100, a whole number, an ISO instant, a known zone, nothing else.
    expect(ok('routine.previewSchedule', { schedule: { kind: 'cron', expr: 'x'.repeat(101) } })).toBe(false);
    expect(ok('routine.previewSchedule', { schedule: { kind: 'interval', minutes: 1.5 } })).toBe(false);
    expect(ok('routine.previewSchedule', { schedule: { kind: 'once', at: 'tomorrow' } })).toBe(false);
    expect(ok('routine.previewSchedule', { schedule: { kind: 'hourly' } })).toBe(false);
    expect(ok('routine.previewSchedule', { schedule: { kind: 'cron', expr: '0 9 * * *' }, timezone: 'Mars/Olympus' })).toBe(false);
    expect(ok('routine.previewSchedule', { schedule: { kind: 'cron', expr: '0 9 * * *' }, workWeek: 'sun_thu' })).toBe(false);
  });

  it('responses are strict', () => {
    expect(routineResponseSchemas['routine.get'].safeParse(routine).success).toBe(true);
    expect(routineResponseSchemas['routine.get'].safeParse(null).success).toBe(true);
    expect(routineResponseSchemas['routine.get'].safeParse({ ...routine, secret: 1 }).success).toBe(false);
    expect(routineResponseSchemas['routine.get'].safeParse({ ...routine, lastStatus: 'exploded' }).success).toBe(false);
    const noNotify: Partial<typeof routine> = { ...routine };
    delete noNotify.notify;
    expect(routineResponseSchemas['routine.get'].safeParse(noNotify).success).toBe(false);
    expect(routineResponseSchemas['routine.list'].safeParse({ routines: [routine] }).success).toBe(true);
    expect(routineResponseSchemas['routine.runNow'].safeParse({ threadId: 't', runId: 'r' }).success).toBe(true);
    const echo = { ar: 'كل يوم', en: 'Every day' };
    const nextRuns = ['2026-12-11T06:00:00.000Z', '2026-12-12T06:00:00.000Z', '2026-12-13T06:00:00.000Z'];
    for (const channel of ['routine.parseSchedule', 'routine.previewSchedule'] as const) {
      const schema = routineResponseSchemas[channel];
      expect(schema.safeParse({ schedule: daily, echo, nextRuns }).success).toBe(true);
      expect(schema.safeParse({ schedule: daily, echo, nextRuns: [] }).success).toBe(true);
      expect(schema.safeParse({ schedule: daily, echo }).success).toBe(false);
      expect(schema.safeParse({ schedule: daily, echo: { en: 'x' }, nextRuns }).success).toBe(false);
      expect(schema.safeParse({ schedule: daily, echo, nextRuns: [...nextRuns, '2026-12-14T06:00:00.000Z'] }).success).toBe(false);
      expect(schema.safeParse({ schedule: daily, echo, nextRuns: ['tomorrow'] }).success).toBe(false);
      expect(schema.safeParse({ schedule: { kind: 'interval', minutes: 2 }, echo, nextRuns }).success).toBe(false);
    }
  });
});

describe('routine.forecast (P5-B2)', () => {
  const forecast = {
    routineId: ROUTINE,
    runsNext24h: 6,
    runsLeftToday: 4,
    avgCostUsd: 0.4,
    runsAveraged: 12,
    cap: { source: 'routine', capUsd: 2, spentUsd: 0.8 },
    projectedUsd: 2.4,
    overCap: true,
    passesAtRun: 4,
    onPlan: true,
  };

  it('takes a routine id only', () => {
    expect(ok('routine.forecast', { routineId: ROUTINE })).toBe(true);
    expect(ok('routine.forecast', {})).toBe(false);
    expect(ok('routine.forecast', { routineId: ROUTINE, days: 30 })).toBe(false);
  });

  it('answers strictly, with nulls for no history, no cap and an event routine', () => {
    const schema = routineResponseSchemas['routine.forecast'];
    expect(schema.safeParse(forecast).success).toBe(true);
    expect(
      schema.safeParse({
        ...forecast,
        runsNext24h: null,
        runsLeftToday: null,
        avgCostUsd: null,
        runsAveraged: 0,
        cap: null,
        projectedUsd: null,
        overCap: false,
        passesAtRun: null,
        onPlan: false,
      }).success,
    ).toBe(true);
    expect(schema.safeParse({ ...forecast, cap: { ...forecast.cap, source: 'room' } }).success).toBe(false);
    expect(schema.safeParse({ ...forecast, extra: 1 }).success).toBe(false);
    expect(schema.safeParse({ ...forecast, avgCostUsd: -1 }).success).toBe(false);
    expect(schema.safeParse({ ...forecast, runsNext24h: 1.5 }).success).toBe(false);
    expect(schema.safeParse({ ...forecast, passesAtRun: 0 }).success).toBe(false);
  });
});

describe('schedules and zones (P5-B1)', () => {
  it('a schedule is cron, interval (5 min .. 31 days) or one instant', () => {
    expect(scheduleSchema.safeParse({ kind: 'interval', minutes: 5 }).success).toBe(true);
    expect(scheduleSchema.safeParse({ kind: 'interval', minutes: 44_640 }).success).toBe(true);
    expect(scheduleSchema.safeParse({ kind: 'interval', minutes: 44_641 }).success).toBe(false);
    expect(scheduleSchema.safeParse({ kind: 'once', at: '2026-12-12T07:00:00.000Z' }).success).toBe(true);
    expect(scheduleSchema.safeParse({ kind: 'once', at: '2026-12-12T10:00:00+03:00' }).success).toBe(true);
    expect(scheduleSchema.safeParse({ kind: 'cron', expr: '0 9 * * *', extra: 1 }).success).toBe(false);
  });

  it('P12-S6: an event schedule names a known source and a plain event name', () => {
    expect(scheduleSchema.safeParse({ kind: 'event', source: 'github', name: 'deploy-done' }).success).toBe(true);
    expect(scheduleSchema.safeParse({ kind: 'event', source: 'jenkins', name: 'deploy' }).success).toBe(false);
    expect(scheduleSchema.safeParse({ kind: 'event', source: 'github', name: 'Deploy' }).success).toBe(false);
    expect(scheduleSchema.safeParse({ kind: 'event', source: 'github', name: 'a'.repeat(41) }).success).toBe(false);
    expect(ok('routine.create', { ...create, schedule: { kind: 'event', source: 'slack', name: 'new-order' } })).toBe(true);
    expect(ok('routine.previewSchedule', { schedule: { kind: 'event', source: 'slack', name: 'New Order' } })).toBe(true);
  });

    it('knows IANA zones only', () => {
    expect(isTimeZone('Asia/Riyadh')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Europe/Berlin')).toBe(true);
    for (const v of ['', 'Nowhere/City', 'Asia/Riyadh; rm', 1, null, 'x'.repeat(65)]) expect(isTimeZone(v)).toBe(false);
  });
});

describe('routine.fired push (P5-B1, AC10)', () => {
  const fired = {
    routineId: ROUTINE,
    name: 'Morning brief',
    trigger: 'schedule',
    status: 'running',
    threadId: 't',
    runId: 'r',
    at: '2026-12-12T06:00:00.000Z',
  };

  it('is a push channel, never invokable', () => {
    expect(ROUTINE_FIRED_CHANNEL).toBe('routine.fired');
    expect(IPC_PUSH_CHANNEL_NAMES).toContain('routine.fired');
    expect(IPC_CHANNEL_NAMES).not.toContain('routine.fired' as never);
  });

  it('is checked before it leaves main; issues carry paths and codes only', () => {
    expect(parseRoutineFiredPayload(fired)).toEqual({ ok: true, payload: fired });
    expect(parseRoutineFiredPayload({ ...fired, status: 'refused', runId: null, code: 'ROUTINE_CAP_REACHED' }).ok).toBe(true);
    const bad = parseRoutineFiredPayload({ ...fired, prompt: 'secret text' });
    expect(bad.ok).toBe(false);
    expect(JSON.stringify(bad)).not.toContain('secret text');
    expect(parseRoutineFiredPayload({ ...fired, code: 'lower case' }).ok).toBe(false);
    expect(parseRoutineFiredPayload({ ...fired, trigger: 'cron' }).ok).toBe(false);
  });
});
