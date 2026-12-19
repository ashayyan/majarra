/**
 * P5-B2: the fair-use forecast. How often a routine fires in the next 24 hours, what one of its
 * runs cost on average over the last 30 days, the cap that leaves less room (the routine's own or
 * its bot's daily budget), and whether today's spend plus the rest of today's firings would pass
 * it. Runs in Asia/Riyadh (UTC+3), the day caps count on.
 */
process.env.TZ = 'Asia/Riyadh';

import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { UsageLedger } from '../../src/ledger/usage-ledger.js';
import { RoutineForecaster, firingWouldPassCap } from '../../src/routines/forecast.js';
import { RoutineStore } from '../../src/routines/routine-store.js';
import { BotStore, RoomStore, openDatabase, runMigrations } from '../../src/store/index.js';

afterAll(() => {
  delete process.env.TZ;
});

/** Saturday 12 December 2026, 08:00 in Riyadh. */
const NOW = new Date('2026-12-12T05:00:00.000Z');
const THREAD = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

let db: DatabaseSync;
let bots: BotStore;
let rooms: RoomStore;
let routines: RoutineStore;
let ledger: UsageLedger;
let forecaster: RoutineForecaster;
let n = 0;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, 'x', 'a', 'a')").run(THREAD);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  routines = new RoutineStore(db, { now: () => NOW, defaultTimeZone: () => 'Asia/Riyadh' });
  ledger = new UsageLedger({ db, now: () => NOW });
  forecaster = new RoutineForecaster({ db, routines, now: () => NOW });
});

/** One finished run of the routine, started at `at`, that cost `cost`. */
function pastRun(routineId: string, botId: string | null, at: string, cost: number | null, status = 'done'): void {
  n += 1;
  const id = `r${n}`;
  db.prepare('INSERT INTO run (id, thread_id, bot_id, engine, status, started_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    THREAD,
    botId,
    'anthropic',
    status,
    at,
  );
  db.prepare("INSERT INTO routine_run (run_id, routine_id, trigger, created_at) VALUES (?, ?, 'schedule', ?)").run(id, routineId, at);
  db.prepare(
    `INSERT INTO usage_event (id, run_id, bot_id, engine, source, cost_usd, created_at, purpose)
     VALUES (?, ?, ?, 'anthropic', 'result', ?, ?, 'foreground')`,
  ).run(`u${n}`, id, botId, cost, at);
}

/** Every 4 hours, so from 08:00 the rest of today is 08:00?, 12:00, 16:00, 20:00. */
const every4h = { kind: 'cron', expr: '0 0,4,8,12,16,20 * * *' } as const;

describe('RoutineForecaster (P5-B2)', () => {
  it('no history: firings are counted, but there is no average, projection or warning', () => {
    const bot = bots.create({ name: 'A', avatar: 'sky' });
    const r = routines.create({ name: 'R', botId: bot.id, prompt: 'p', schedule: every4h, capDaily: 2 });
    const f = forecaster.forecast(r.id);
    expect(f).toMatchObject({
      routineId: r.id,
      runsNext24h: 6,
      // 12:00, 16:00, 20:00 (08:00 is now, already handled).
      runsLeftToday: 3,
      avgCostUsd: null,
      runsAveraged: 0,
      cap: { source: 'routine', capUsd: 2, spentUsd: 0 },
      projectedUsd: null,
      overCap: false,
      passesAtRun: null,
      onPlan: true,
    });
    expect(forecaster.forecast('no-such-routine')).toBeNull();
  });

  it('history under the cap: the 30-day average of finished runs, older and running ones left out', () => {
    const bot = bots.create({ name: 'A', avatar: 'sky' });
    const r = routines.create({ name: 'R', botId: bot.id, prompt: 'p', schedule: every4h, capDaily: 2 });
    pastRun(r.id, bot.id, '2026-12-10T05:00:00.000Z', 0.2);
    pastRun(r.id, bot.id, '2026-12-11T05:00:00.000Z', 0.4);
    pastRun(r.id, bot.id, '2026-12-12T01:00:00.000Z', 0.3);
    // 40 days ago, and one still running: neither counts.
    pastRun(r.id, bot.id, '2026-11-02T05:00:00.000Z', 9);
    pastRun(r.id, bot.id, '2026-12-12T04:59:00.000Z', 5, 'running');
    ledger.refreshOnStart();
    const f = forecaster.forecast(r.id);
    expect(f?.avgCostUsd).toBeCloseTo(0.3, 9);
    expect(f?.runsAveraged).toBe(3);
    // Today (Riyadh) so far: the 04:00 run at 0.3, plus the running one's 5 once rolled up.
    expect(f?.cap?.capUsd).toBe(2);
  });

  it('history under the cap: today + the rest of today at the average stays inside it', () => {
    const bot = bots.create({ name: 'A', avatar: 'sky' });
    const r = routines.create({ name: 'R', botId: bot.id, prompt: 'p', schedule: every4h, capDaily: 2 });
    pastRun(r.id, bot.id, '2026-12-11T05:00:00.000Z', 0.4);
    pastRun(r.id, bot.id, '2026-12-12T01:00:00.000Z', 0.4);
    ledger.refreshOnStart();
    const f = forecaster.forecast(r.id);
    expect(f?.cap).toEqual({ source: 'routine', capUsd: 2, spentUsd: 0.4 });
    expect(f?.projectedUsd).toBeCloseTo(0.4 + 3 * 0.4, 9);
    expect(f?.overCap).toBe(false);
    expect(f?.passesAtRun).toBeNull();
    expect(f && firingWouldPassCap(f)).toBe(false);
  });

  it('history over the cap: flags it and says which firing from now would pass', () => {
    const bot = bots.create({ name: 'A', avatar: 'sky' });
    const r = routines.create({ name: 'R', botId: bot.id, prompt: 'p', schedule: every4h, capDaily: 1 });
    pastRun(r.id, bot.id, '2026-12-11T05:00:00.000Z', 0.4);
    pastRun(r.id, bot.id, '2026-12-12T01:00:00.000Z', 0.4);
    ledger.refreshOnStart();
    const f = forecast(r.id);
    // 0.4 spent; 0.8 after one more, 1.2 after two: the second firing from now passes 1.
    expect(f.overCap).toBe(true);
    expect(f.passesAtRun).toBe(2);
    expect(firingWouldPassCap(f)).toBe(false);
    pastRun(r.id, bot.id, '2026-12-12T04:30:00.000Z', 0.4);
    ledger.refreshOnStart();
    const later = forecast(r.id);
    expect(later.passesAtRun).toBe(1);
    expect(firingWouldPassCap(later)).toBe(true);
  });

  it("the bot's daily budget applies when it leaves less room than the routine's cap", () => {
    const bot = bots.create({ name: 'A', avatar: 'sky', budgetDaily: 1 });
    const r = routines.create({ name: 'R', botId: bot.id, prompt: 'p', schedule: every4h, capDaily: 5 });
    pastRun(r.id, bot.id, '2026-12-12T01:00:00.000Z', 0.5);
    // The bot's own chat today counts against its budget, not the routine's cap.
    n += 1;
    db.prepare("INSERT INTO run (id, thread_id, bot_id, engine, status, started_at) VALUES ('chat', ?, ?, 'anthropic', 'done', ?)").run(
      THREAD,
      bot.id,
      '2026-12-12T02:00:00.000Z',
    );
    db.prepare(
      `INSERT INTO usage_event (id, run_id, bot_id, engine, source, cost_usd, created_at, purpose)
       VALUES ('uchat', 'chat', ?, 'anthropic', 'result', 0.3, ?, 'foreground')`,
    ).run(bot.id, '2026-12-12T02:00:00.000Z');
    ledger.refreshOnStart();
    const f = forecast(r.id);
    expect(f.cap).toEqual({ source: 'bot', capUsd: 1, spentUsd: 0.8 });
    expect(f.overCap).toBe(true);
    expect(f.passesAtRun).toBe(1);
    // With no routine cap at all the bot's budget is still the one that applies.
    routines.update(r.id, { capDaily: null });
    expect(forecast(r.id).cap?.source).toBe('bot');
  });

  it('no cap and no budget: nothing to pass', () => {
    const bot = bots.create({ name: 'A', avatar: 'sky' });
    const r = routines.create({ name: 'R', botId: bot.id, prompt: 'p', schedule: every4h });
    pastRun(r.id, bot.id, '2026-12-12T01:00:00.000Z', 3);
    ledger.refreshOnStart();
    const f = forecast(r.id);
    expect(f.cap).toBeNull();
    expect(f.projectedUsd).toBeCloseTo(3 + 3 * 3, 9);
    expect(f.overCap).toBe(false);
    expect(firingWouldPassCap(f)).toBe(false);
  });

  it('an event routine has no clock forecast, only its average', () => {
    const bot = bots.create({ name: 'A', avatar: 'sky' });
    const r = routines.create({
      name: 'R',
      botId: bot.id,
      prompt: 'p',
      schedule: { kind: 'event', source: 'github', name: 'push' },
      capDaily: 0.1,
    });
    pastRun(r.id, bot.id, '2026-12-12T01:00:00.000Z', 0.5);
    ledger.refreshOnStart();
    const f = forecast(r.id);
    expect(f).toMatchObject({ runsNext24h: null, runsLeftToday: null, avgCostUsd: 0.5, projectedUsd: null, overCap: false, passesAtRun: null });
  });

  it('an interval counts from its next stored time; a paused routine is forecast as if on', () => {
    const bot = bots.create({ name: 'A', avatar: 'sky' });
    const r = routines.create({ name: 'R', botId: bot.id, prompt: 'p', schedule: { kind: 'interval', minutes: 60 } });
    expect(forecast(r.id).runsNext24h).toBe(24);
    // 09:00 .. 23:00 Riyadh: 15 firings before midnight.
    expect(forecast(r.id).runsLeftToday).toBe(15);
    routines.update(r.id, { enabled: false });
    expect(forecast(r.id).runsNext24h).toBe(24);
  });

  it('a room firing is several runs: the average is per firing (the runs after one prompt), not per run', () => {
    const a = bots.create({ name: 'A', avatar: 'sky' });
    const b = bots.create({ name: 'B', avatar: 'oasis' });
    const room = rooms.create({ name: 'Room', memberIds: [a.id, b.id] });
    const r = routines.create({ name: 'R', roomId: room.id, prompt: 'p', schedule: every4h, capDaily: 1 });
    // Yesterday's firing: its prompt, then three members' runs at 0.2 each.
    prompt('2026-12-11T05:00:00.000Z');
    pastRun(r.id, a.id, '2026-12-11T05:00:00.000Z', 0.2);
    pastRun(r.id, b.id, '2026-12-11T05:01:00.000Z', 0.2);
    pastRun(r.id, a.id, '2026-12-11T05:02:00.000Z', 0.2);
    // The person's own message in that thread later is not a routine run and starts no firing.
    prompt('2026-12-11T09:00:00.000Z');
    // Today's 04:00 firing: two runs at 0.3.
    prompt('2026-12-12T01:00:00.000Z');
    pastRun(r.id, a.id, '2026-12-12T01:00:00.000Z', 0.3);
    pastRun(r.id, b.id, '2026-12-12T01:00:30.000Z', 0.3);
    ledger.refreshOnStart();
    const f = forecast(r.id);
    expect(f.runsAveraged).toBe(2);
    expect(f.avgCostUsd).toBeCloseTo(0.6, 9);
    expect(f.cap).toEqual({ source: 'routine', capUsd: 1, spentUsd: 0.6 });
    // 0.6 spent and about 0.6 a firing: the next firing would pass 1, so the notice is due.
    expect(f.passesAtRun).toBe(1);
    expect(firingWouldPassCap(f)).toBe(true);
  });

  it('onPlan: a subscription CLI target, not an API key; a room counts any member on one', () => {
    const api = bots.create({ name: 'Api', avatar: 'sky', engine: 'openai', model: 'gpt-5-mini' });
    const cli = bots.create({ name: 'Cli', avatar: 'oasis', engine: 'codex' });
    const onApi = routines.create({ name: 'A', botId: api.id, prompt: 'p', schedule: every4h });
    expect(forecast(onApi.id).onPlan).toBe(false);
    const room = rooms.create({ name: 'Room', memberIds: [api.id, cli.id] });
    const onRoom = routines.create({ name: 'B', roomId: room.id, prompt: 'p', schedule: every4h });
    expect(forecast(onRoom.id).onPlan).toBe(true);
    // A room has no bot budget of its own.
    expect(forecast(onRoom.id).cap).toBeNull();
  });
});

/** The routine's prompt (or the person's message) in the thread, as the orchestrator writes it before the runs. */
function prompt(at: string): void {
  n += 1;
  db.prepare("INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, 'user', 'p', ?)").run(`m${n}`, THREAD, at);
}

function forecast(id: string) {
  const f = forecaster.forecast(id);
  if (!f) throw new Error('no forecast');
  return f;
}
