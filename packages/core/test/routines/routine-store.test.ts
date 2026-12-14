import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RoutineStore, RoutineStoreError } from '../../src/routines/routine-store.js';
import { BotStore, RoomStore, openDatabase, runMigrations } from '../../src/store/index.js';

/** P5-B1: routine CRUD, checked again with the shared schemas; next_run_at kept in step. */
let db: DatabaseSync;
let bots: BotStore;
let rooms: RoomStore;
let store: RoutineStore;
let now: Date;
let botId: string;
const daily9 = { kind: 'cron', expr: '0 9 * * *' } as const;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  now = new Date('2026-12-11T05:00:00Z');
  store = new RoutineStore(db, { now: () => now, defaultTimeZone: () => 'Asia/Riyadh' });
  botId = bots.create({ name: 'General', avatar: 'sky' }).id;
});
afterEach(() => db.close());

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return error instanceof RoutineStoreError ? error.code : 'OTHER';
  }
  return undefined;
};

describe('RoutineStore (P5-B1)', () => {
  it('creates with defaults: the computer zone, enabled, run_once, same thread, no cap, the next time', () => {
    const r = store.create({ name: '  Morning  ', botId, prompt: 'brief me', schedule: daily9 });
    expect(r).toMatchObject({
      name: 'Morning',
      botId,
      roomId: null,
      timezone: 'Asia/Riyadh',
      enabled: true,
      capDaily: null,
      catchUp: 'run_once',
      threadMode: 'same',
      notify: true,
      threadId: null,
      lastRunAt: null,
      lastStatus: null,
      nextRunAt: '2026-12-11T06:00:00.000Z',
      createdAt: '2026-12-11T05:00:00.000Z',
    });
    expect(store.list().map((x) => x.id)).toEqual([r.id]);
    expect(store.get(r.id)).toEqual(r);
    expect(store.get('nope')).toBeNull();
  });

  it('notify: on by default, off when asked, and an update changes only it', () => {
    const quiet = store.create({ name: 'Quiet', botId, prompt: 'x', schedule: daily9, notify: false });
    expect(quiet.notify).toBe(false);
    const loud = store.update(quiet.id, { notify: true });
    expect(loud).toEqual({ ...quiet, notify: true, updatedAt: loud.updatedAt });
    expect(store.update(quiet.id, { name: 'Renamed' }).notify).toBe(true);
    expect(code(() => store.update(quiet.id, { notify: 1 } as never))).toBe('ROUTINE_INVALID');
  });

  it('a routine for a room', () => {
    const roomId = rooms.create({ name: 'Team', memberIds: [botId] }).id;
    expect(store.create({ name: 'Standup', roomId, prompt: 'x', schedule: daily9 })).toMatchObject({ roomId, botId: null });
  });

  it('refuses bad input, unknown or archived targets, past one-shots, and a 51st routine', () => {
    expect(code(() => store.create({ name: '', botId, prompt: 'x', schedule: daily9 }))).toBe('ROUTINE_INVALID');
    expect(code(() => store.create({ name: 'x', prompt: 'x', schedule: daily9 } as never))).toBe('ROUTINE_INVALID');
    expect(code(() => store.create({ name: 'x', botId: crypto.randomUUID(), prompt: 'x', schedule: daily9 }))).toBe('BOT_NOT_FOUND');
    expect(code(() => store.create({ name: 'x', roomId: crypto.randomUUID(), prompt: 'x', schedule: daily9 }))).toBe('ROOM_NOT_FOUND');
    expect(
      code(() => store.create({ name: 'x', botId, prompt: 'x', schedule: { kind: 'once', at: '2026-12-10T00:00:00.000Z' } })),
    ).toBe('SCHEDULE_OUT_OF_RANGE');
    const archived = bots.create({ name: 'Old', avatar: 'rose' }).id;
    db.prepare('UPDATE bot SET archived_at = ? WHERE id = ?').run('x', archived);
    expect(code(() => store.create({ name: 'x', botId: archived, prompt: 'x', schedule: daily9 }))).toBe('BOT_NOT_FOUND');
    for (let i = 0; i < 50; i++) store.create({ name: `R${i}`, botId, prompt: 'x', schedule: daily9 });
    expect(code(() => store.create({ name: 'one too many', botId, prompt: 'x', schedule: daily9 }))).toBe('ROUTINE_LIMIT');
    expect(store.list()).toHaveLength(50);
  });

  it('update changes only what it is given, and moves next_run_at when the timing changes', () => {
    const r = store.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9, capDaily: 0.5 });
    now = new Date('2026-12-11T05:30:00Z');
    const renamed = store.update(r.id, { name: 'Brief', capDaily: null });
    expect(renamed).toMatchObject({ name: 'Brief', capDaily: null, nextRunAt: r.nextRunAt, prompt: 'x' });
    expect(store.update(r.id, { timezone: 'UTC' }).nextRunAt).toBe('2026-12-11T09:00:00.000Z');
    expect(store.update(r.id, { enabled: false }).nextRunAt).toBeNull();
    expect(store.update(r.id, { enabled: true, schedule: { kind: 'interval', minutes: 60 } }).nextRunAt).toBe(
      '2026-12-11T06:30:00.000Z',
    );
    expect(code(() => store.update(r.id, {} as never))).toBe('ROUTINE_INVALID');
    expect(code(() => store.update('missing', { name: 'x' }))).toBe('ROUTINE_NOT_FOUND');
  });

  it('a new target replaces the old one and drops the old thread', () => {
    const r = store.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9 });
    db.prepare("INSERT INTO thread (id, title, bot_id, created_at, updated_at) VALUES ('t', 'T', ?, 'x', 'x')").run(botId);
    store.recordFiring(r.id, { at: now.getTime(), status: 'done', threadId: 't' });
    const roomId = rooms.create({ name: 'Team', memberIds: [botId] }).id;
    expect(store.update(r.id, { roomId })).toMatchObject({ roomId, botId: null, threadId: null });
  });

  it('a time already fired is never scheduled again by an update', () => {
    const r = store.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9 });
    store.recordFiring(r.id, { at: Date.parse('2026-12-11T06:00:00Z'), status: 'done' });
    // The clock reads earlier than the last run (changed by hand): still tomorrow, not 06:00 again.
    now = new Date('2026-12-11T05:59:00Z');
    expect(store.update(r.id, { timezone: 'Asia/Riyadh' }).nextRunAt).toBe('2026-12-12T06:00:00.000Z');
  });

  it('delete removes the routine only', () => {
    const r = store.create({ name: 'Morning', botId, prompt: 'x', schedule: daily9 });
    store.delete(r.id);
    expect(store.get(r.id)).toBeNull();
    expect(code(() => store.delete(r.id))).toBe('ROUTINE_NOT_FOUND');
    expect(bots.get(botId)).not.toBeNull();
  });

  it('due() and nextDueAt() read enabled routines by next_run_at', () => {
    const a = store.create({ name: 'A', botId, prompt: 'x', schedule: daily9 });
    store.create({ name: 'B', botId, prompt: 'x', schedule: { kind: 'interval', minutes: 120 } });
    store.create({ name: 'C', botId, prompt: 'x', schedule: daily9, enabled: false });
    expect(store.nextDueAt()).toBe(Date.parse('2026-12-11T06:00:00Z'));
    expect(store.due(Date.parse('2026-12-11T06:00:00Z')).map((r) => r.id)).toEqual([a.id]);
    expect(store.due(Date.parse('2026-12-11T07:00:00Z')).map((r) => r.name)).toEqual(['A', 'B']);
    const plan = (db.prepare("EXPLAIN QUERY PLAN SELECT id FROM routine WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= 'x'").all() as { detail: string }[])
      .map((r) => r.detail)
      .join(';');
    expect(plan).toContain('routine_next_run');
  });

  it('a row whose schedule JSON was edited by hand into the wrong shape is left out, never thrown', () => {
    const r = store.create({ name: 'A', botId, prompt: 'x', schedule: daily9 });
    db.prepare(`UPDATE routine SET schedule_json = '{"kind":"weekly"}' WHERE id = ?`).run(r.id);
    expect(store.list()).toEqual([]);
    expect(store.get(r.id)).toBeNull();
  });
});

describe('routines per bot (P12-S5)', () => {
  it('each bot runs up to 50; another bot still has room; moving onto a full bot is refused', () => {
    const other = bots.create({ name: 'Second', avatar: 'sky' }).id;
    for (let i = 0; i < 50; i++) store.create({ name: `R${i}`, botId, prompt: 'x', schedule: daily9 });
    expect(code(() => store.create({ name: 'one too many', botId, prompt: 'x', schedule: daily9 }))).toBe('ROUTINE_LIMIT');
    const mine = store.create({ name: 'Theirs', botId: other, prompt: 'x', schedule: daily9 });
    expect(code(() => store.update(mine.id, { botId }))).toBe('ROUTINE_LIMIT');
    expect(store.get(mine.id)?.botId).toBe(other);
    // A routine already on the full bot can still be edited.
    const first = store.list()[0];
    expect(first && store.update(first.id, { name: 'Renamed', botId })).toMatchObject({ name: 'Renamed' });
    expect(store.list()).toHaveLength(51);
  });
});
