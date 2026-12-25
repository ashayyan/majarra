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
  b = bots.create({ name: 'Writer', avatar: 'sky' }).id;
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

  it('old rooms keep the lead; the pick is stored and given to the router with what each member does', () => {
    const room = rooms.create({ name: 'Pick', memberIds: [a, b] });
    expect(room.pick).toBe('lead');
    const thread = threads.create({ title: 't', roomId: room.id }).id;
    expect(rooms.routing(thread)?.pick).toBe('lead');
    expect(rooms.update(room.id, { pick: 'best' }).pick).toBe('best');
    expect(rooms.update(room.id, { name: 'Renamed' }).pick).toBe('best');
    bots.update(a, { description: 'Reads papers', rolePrompt: 'You find sources.' });
    expect(rooms.routing(thread)).toMatchObject({ pick: 'best', members: [{ botId: a, description: 'Reads papers', rolePrompt: 'You find sources.' }, { botId: b }] });
    expect(rooms.list()[0]?.pick).toBe('best');
    expect(rooms.update(room.id, { pick: 'lead' }).pick).toBe('lead');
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
      pick: 'lead',
      members: [
        { botId: b, name: 'Writer', description: '', rolePrompt: '', engine: 'claude', approvalLevel: 'ask_risky' },
        { botId: a, name: 'Researcher', description: '', rolePrompt: 'You research.', instructions: 'You research.', model: 'haiku', engine: 'claude', approvalLevel: 'ask_risky' },
      ],
    });
    expect(rooms.routing(threads.create({ title: 'plain' }).id)).toBeUndefined();
  });

  it('a member keeps its backups and light model in a room (P3-B7)', () => {
    const l = bots.create({ name: 'Light', avatar: 'gold', engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5-mini', fallbacks: [{ engine: 'groq', model: null }] }).id;
    const room = rooms.create({ name: 'T', memberIds: [l, a] });
    const members = rooms.routing(threads.create({ title: 't', roomId: room.id }).id)?.members;
    expect(members?.[0]).toMatchObject({ botId: l, model: 'gpt-5', lightModel: 'gpt-5-mini', fallbacks: [{ engine: 'groq', model: null }] });
    expect(members?.[1]).not.toHaveProperty('lightModel');
    expect(members?.[1]).not.toHaveProperty('fallbacks');
  });

  it('a member keeps "use a backup at once when the plan is out of room" in a room (P3-B12)', () => {
    const p = bots.create({ name: 'Spread', avatar: 'gold', fallbacks: [{ engine: 'codex', model: null }], skipFullPlan: true }).id;
    const room = rooms.create({ name: 'S', memberIds: [p, a] });
    const members = rooms.routing(threads.create({ title: 't', roomId: room.id }).id)?.members;
    expect(members?.[0]).toMatchObject({ botId: p, skipFullPlan: true });
    expect(members?.[1]).not.toHaveProperty('skipFullPlan');
  });

  it('the starter team room has General as its lead and members in team order', () => {
    const fresh = openDatabase(':memory:');
    runMigrations(fresh);
    ensureStarterTeam(fresh, new BotStore(fresh));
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

describe('room chat owner (P12-H3)', () => {
  it('a room chat has one owner: the lead until handed on, and each hand-on is logged', () => {
    const room = rooms.create({ name: 'Team', memberIds: [a, b, c], leadBotId: b });
    const chat = threads.create({ title: 'launch', roomId: room.id }).id;
    expect(rooms.owner(chat)).toEqual({ threadId: chat, ownerBotId: b, log: [] });
    expect(rooms.routing(chat)?.leadBotId).toBe(b);

    const moved = rooms.setOwner(chat, c);
    expect(moved.ownerBotId).toBe(c);
    expect(moved.log).toEqual([{ fromBotId: b, toBotId: c, at: expect.any(String) }]);
    // Untagged messages now go to the owner; the room's own lead and other chats stay as they were.
    expect(rooms.routing(chat)?.leadBotId).toBe(c);
    expect(rooms.get(room.id)?.leadBotId).toBe(b);
    const other = threads.create({ title: 'other', roomId: room.id }).id;
    expect(rooms.owner(other).ownerBotId).toBe(b);

    // The same owner again logs nothing; a second change is logged newest first.
    expect(rooms.setOwner(chat, c).log).toHaveLength(1);
    expect(rooms.setOwner(chat, a).log.map((l) => [l.fromBotId, l.toBotId])).toEqual([
      [c, a],
      [b, c],
    ]);
  });

  it('refuses a bot outside the room and a chat outside a room', () => {
    const room = rooms.create({ name: 'Team', memberIds: [a, b] });
    const chat = threads.create({ title: 'launch', roomId: room.id }).id;
    const solo = threads.create({ title: 'solo', botId: a }).id;
    expect(code(() => rooms.setOwner(chat, c))).toBe('ROOM_LEAD_NOT_MEMBER');
    expect(code(() => rooms.setOwner(solo, a))).toBe('THREAD_NOT_IN_ROOM');
    expect(code(() => rooms.owner(solo))).toBe('THREAD_NOT_IN_ROOM');
    expect(code(() => rooms.owner('no-such-thread'))).toBe('THREAD_NOT_IN_ROOM');
    expect(rooms.owner(chat).log).toEqual([]);
  });

  it('an owner that leaves the room hands back to the lead', () => {
    const room = rooms.create({ name: 'Team', memberIds: [a, b, c], leadBotId: a });
    const chat = threads.create({ title: 'launch', roomId: room.id }).id;
    rooms.setOwner(chat, c);
    rooms.update(room.id, { memberIds: [a, b] });
    expect(rooms.owner(chat).ownerBotId).toBe(a);
    expect(rooms.routing(chat)?.leadBotId).toBe(a);
  });
});
