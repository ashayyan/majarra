/** P2-B2: rooms with ordered members and one lead. */
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import {
  BotStore,
  RoomStore,
  RoomStoreError,
  ThreadStore,
  ensureStarterTeam,
  openDatabase,
  runMigrations,
} from '../../src/store/index.js';

let db: DatabaseSync;
let bots: BotStore;
let rooms: RoomStore;
let threads: ThreadStore;
let a: string;
let b: string;
let c: string;
let tick = 0;
const now = (): Date => new Date(Date.UTC(2026, 11, 11, 8, 0, tick++));

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  bots = new BotStore(db, { now });
  rooms = new RoomStore(db, { now });
  threads = new ThreadStore(db, { now });
  a = bots.create({ name: 'Researcher', avatar: 'oasis' }).id;
  b = bots.create({ name: 'الباحث', avatar: 'sky' }).id;
  c = bots.create({ name: 'Computer operator', avatar: 'rose' }).id;
});
afterEach(() => db.close());

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof RoomStoreError) return error.code;
    throw error;
  }
  return 'none';
};

describe('RoomStore (P2-B2)', () => {
  it('creates a room; the lead defaults to the first member', () => {
    const room = rooms.create({ name: ' Team ', memberIds: [b, a] });
    expect(room).toMatchObject({ name: 'Team', memberIds: [b, a], leadBotId: b });
    expect(rooms.get(room.id)).toEqual(room);
    expect(rooms.list()).toEqual([room]);
    expect(rooms.create({ name: 'T2', memberIds: [a, b], leadBotId: b }).leadBotId).toBe(b);
  });

  it('keeps a daily cap (P2-B7): none by default, set on create or update, null removes it', () => {
    const room = rooms.create({ name: 'Capped', memberIds: [a] });
    expect(room.capDaily).toBeNull();
    expect(rooms.create({ name: 'C2', memberIds: [a], capDaily: 2.5 }).capDaily).toBe(2.5);
    expect(rooms.update(room.id, { capDaily: 0.75 })).toMatchObject({ name: 'Capped', capDaily: 0.75 });
    expect(rooms.update(room.id, { name: 'Renamed' }).capDaily).toBe(0.75);
    expect(rooms.update(room.id, { capDaily: null }).capDaily).toBeNull();
    expect(code(() => rooms.update(room.id, { capDaily: -1 }))).toBe('ROOM_INVALID');
    expect(code(() => rooms.create({ name: 'C3', memberIds: [a], capDaily: 1001 }))).toBe('ROOM_INVALID');
  });

  it('refuses a bad input, an unknown or archived bot, and a lead outside the members', () => {
    expect(code(() => rooms.create({ name: '', memberIds: [a] }))).toBe('ROOM_INVALID');
    expect(code(() => rooms.create({ name: 'T', memberIds: [a, a] }))).toBe('ROOM_INVALID');
    expect(code(() => rooms.create({ name: 'T', memberIds: [a], leadBotId: b }))).toBe('ROOM_INVALID');
    expect(code(() => rooms.create({ name: 'T', memberIds: [a, '00000000-0000-4000-8000-000000000000'] }))).toBe(
      'BOT_NOT_FOUND',
    );
    threads.create({ title: 't', botId: c });
    expect(bots.delete(c)).toEqual({ archived: true });
    expect(code(() => rooms.create({ name: 'T', memberIds: [c] }))).toBe('BOT_NOT_FOUND');
    expect(rooms.list()).toEqual([]);
  });

  it('renames, replaces members, sets the lead; a removed lead hands over to the first member', () => {
    const room = rooms.create({ name: 'T', memberIds: [a, b], leadBotId: b });
    expect(rooms.update(room.id, { name: 'Renamed' })).toMatchObject({ name: 'Renamed', memberIds: [a, b], leadBotId: b });
    expect(rooms.update(room.id, { leadBotId: a }).leadBotId).toBe(a);
    expect(code(() => rooms.update(room.id, { leadBotId: c }))).toBe('ROOM_LEAD_NOT_MEMBER');
    expect(rooms.update(room.id, { memberIds: [c, b] })).toMatchObject({ memberIds: [c, b], leadBotId: c });
    expect(code(() => rooms.update('00000000-0000-4000-8000-000000000000', { name: 'x' }))).toBe('ROOM_NOT_FOUND');
  });

  it('addMember, removeMember and setLead', () => {
    const room = rooms.create({ name: 'T', memberIds: [a] });
    expect(rooms.addMember(room.id, b).memberIds).toEqual([a, b]);
    expect(rooms.addMember(room.id, b).memberIds).toEqual([a, b]);
    expect(rooms.setLead(room.id, b).leadBotId).toBe(b);
    expect(rooms.removeMember(room.id, b)).toMatchObject({ memberIds: [a], leadBotId: a });
    expect(code(() => rooms.removeMember(room.id, a))).toBe('ROOM_INVALID');
  });

  it('a deleted or archived bot leaves its rooms; the lead moves to the next member', () => {
    const room = rooms.create({ name: 'T', memberIds: [a, b, c], leadBotId: a });
    threads.create({ title: 't', botId: a });
    expect(bots.delete(a)).toEqual({ archived: true });
    expect(rooms.get(room.id)).toMatchObject({ memberIds: [b, c], leadBotId: b });
    expect(bots.delete(b)).toEqual({ archived: false });
    expect(rooms.get(room.id)).toMatchObject({ memberIds: [c], leadBotId: c });
  });

  it('delete removes a room without threads and archives one with threads (they keep working)', () => {
    const empty = rooms.create({ name: 'E', memberIds: [a] });
    expect(rooms.delete(empty.id)).toEqual({ archived: false });
    expect(db.prepare('SELECT COUNT(*) AS n FROM room').get()).toEqual({ n: 0 });

    const used = rooms.create({ name: 'U', memberIds: [a, b] });
    const thread = threads.create({ title: 'room chat', roomId: used.id });
    expect(thread.roomId).toBe(used.id);
    expect(rooms.delete(used.id)).toEqual({ archived: true });
    expect(rooms.get(used.id)).toBeNull();
    expect(rooms.list()).toEqual([]);
    expect(threads.get(thread.id)?.roomId).toBe(used.id);
    expect(rooms.routing(thread.id)?.members.map((m) => m.botId)).toEqual([a, b]);
    expect(code(() => rooms.delete(used.id))).toBe('ROOM_NOT_FOUND');
  });

  it('a room thread needs a live room; a thread is never both a bot and a room thread', () => {
    expect(code(() => threads.create({ title: 't', roomId: '00000000-0000-4000-8000-000000000000' }))).toBe('ROOM_NOT_FOUND');
    const room = rooms.create({ name: 'T', memberIds: [a] });
    expect(code(() => threads.create({ title: 't', roomId: room.id, botId: a }))).toBe('ROOM_INVALID');
    expect(threads.list()).toEqual([]);
  });

  it('routing gives members in order with name, role prompt and model, and the lead', () => {
    bots.update(a, { rolePrompt: 'You research.', model: 'haiku' });
    const room = rooms.create({ name: 'T', memberIds: [b, a], leadBotId: a });
    const thread = threads.create({ title: 't', roomId: room.id });
    expect(rooms.routing(thread.id)).toEqual({
      roomId: room.id,
      leadBotId: a,
      members: [
        { botId: b, name: 'الباحث', engine: 'claude', approvalLevel: 'ask_risky' },
        { botId: a, name: 'Researcher', instructions: 'You research.', model: 'haiku', engine: 'claude', approvalLevel: 'ask_risky' },
      ],
    });
    expect(rooms.routing(threads.create({ title: 'plain' }).id)).toBeUndefined();
  });

  it('the starter team room has General as its lead and members in team order', () => {
    const fresh = openDatabase(':memory:');
    runMigrations(fresh);
    ensureStarterTeam(fresh, new BotStore(fresh), { locale: 'en' });
    const [room] = new RoomStore(fresh).list();
    const names = new BotStore(fresh).list();
    expect(room?.memberIds).toEqual(names.map((x) => x.id));
    expect(room?.leadBotId).toBe(names.find((x) => x.name === 'General')?.id);
    fresh.close();
  });
});

describe('room members describe themselves (P12-B12)', () => {
  it("a member's description joins its role in the room instructions", () => {
    const db2 = openDatabase(':memory:');
    runMigrations(db2);
    const store = new BotStore(db2);
    const roomStore = new RoomStore(db2);
    const member = store.create({ name: 'Planner', avatar: 'sky', description: 'I plan trips.' });
    const room = roomStore.create({ name: 'Trip', memberIds: [member.id] });
    const thread = new ThreadStore(db2).create({ title: 't', roomId: room.id });
    expect(roomStore.routing(thread.id)?.members[0]?.instructions).toContain('"I plan trips."');
    db2.close();
  });
});
