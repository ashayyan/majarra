/** P2-B2: room.* handlers, room threads, and thread.send routed by @mention. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { RunEventPayload } from '@majarra/shared';
import { BotStore, FakeEngine, Orchestrator, RoomStore, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
import { NotFoundError, NotImplementedError, RoomRuleError, createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

const UNKNOWN = '00000000-0000-4000-8000-00000000ffff';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let rooms: RoomStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
});
afterEach(() => db.close());

describe('room.* without a room store', () => {
  it('are not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads });
    await expect(handlers['room.list']({})).rejects.toBeInstanceOf(NotImplementedError);
  });
});

describe('room.* (P2-B2)', () => {
  it('create, list, get, update and delete', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, bots, rooms });
    const a = bots.create({ name: 'Researcher', avatar: 'oasis' }).id;
    const b = bots.create({ name: 'الكاتب', avatar: 'sky' }).id;
    const room = await handlers['room.create']({ name: 'الفريق', memberIds: [a, b] });
    expect(room).toMatchObject({ name: 'الفريق', memberIds: [a, b], leadBotId: a });
    await expect(handlers['room.list']({})).resolves.toEqual({ rooms: [room] });
    await expect(handlers['room.get']({ roomId: room.id })).resolves.toEqual(room);
    await expect(handlers['room.get']({ roomId: UNKNOWN })).resolves.toBeNull();
    await expect(handlers['room.update']({ roomId: room.id, leadBotId: b })).resolves.toMatchObject({ leadBotId: b });
    await expect(handlers['room.update']({ roomId: room.id, memberIds: [a] })).resolves.toMatchObject({
      memberIds: [a],
      leadBotId: a,
    });
    await expect(handlers['room.update']({ roomId: room.id, leadBotId: b })).rejects.toBeInstanceOf(RoomRuleError);
    await expect(handlers['room.update']({ roomId: UNKNOWN, name: 'x' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(handlers['room.create']({ name: 'x', memberIds: [UNKNOWN] })).rejects.toBeInstanceOf(NotFoundError);
    await expect(handlers['room.delete']({ roomId: room.id })).resolves.toEqual({ deleted: true, archived: false });
    await expect(handlers['room.delete']({ roomId: room.id })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('thread.create in a room; an unknown room is NOT_FOUND', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, bots, rooms });
    const a = bots.create({ name: 'A', avatar: 'oasis' }).id;
    const room = rooms.create({ name: 'R', memberIds: [a] });
    await expect(handlers['thread.create']({ title: 't', roomId: room.id })).resolves.toMatchObject({ roomId: room.id });
    await expect(handlers['thread.create']({ title: 't', roomId: UNKNOWN })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('thread.send in a room routes by @mention and tags each event with the member; an empty room answers ROOM_EMPTY', async () => {
    const a = bots.create({ name: 'Researcher', avatar: 'oasis' }).id;
    const b = bots.create({ name: 'الكاتب', avatar: 'sky' }).id;
    const room = rooms.create({ name: 'R', memberIds: [a, b], leadBotId: b });
    const threadId = threads.create({ title: 't', roomId: room.id }).id;
    const events: RunEventPayload[] = [];
    const orchestrator = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine(),
      onEvent: (p) => events.push(p),
      roomFor: (id) => rooms.routing(id),
    });
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads, bots, rooms, orchestrator }));
    await expect(dispatch('thread.send', { threadId, text: '@Researcher @الكاتب hi' })).resolves.toMatchObject({ ok: true });
    const runs = (): unknown[] => db.prepare('SELECT bot_id, status FROM run ORDER BY rowid').all();
    await vi.waitFor(() => expect(runs()).toEqual([
      { bot_id: a, status: 'done' },
      { bot_id: b, status: 'done' },
    ]));
    expect(new Set(events.map((e) => e.botId))).toEqual(new Set([a, b]));

    await expect(dispatch('thread.send', { threadId, text: 'untagged' })).resolves.toMatchObject({ ok: true });
    await vi.waitFor(() => expect(runs()).toHaveLength(3));
    expect(runs()[2]).toMatchObject({ bot_id: b });
    await orchestrator.cancelAll();

    db.prepare('DELETE FROM room_member WHERE room_id = ?').run(room.id);
    await expect(dispatch('thread.send', { threadId, text: 'hi' })).resolves.toEqual({
      ok: false,
      error: { code: 'ROOM_EMPTY', message: 'The room has no members' },
    });
  });
});

describe('room.owner / room.setOwner (P12-H3)', () => {
  it('hands a room chat to another member, logs it, and routes untagged messages there', async () => {
    const recorded: { kind: string; roomId?: string; summary: string }[] = [];
    const audit = { record: (e: { kind: string; roomId?: string; summary: string }) => void recorded.push(e) };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, bots, rooms, audit: audit as never });
    const a = bots.create({ name: 'Researcher', avatar: 'oasis' }).id;
    const b = bots.create({ name: 'الكاتب', avatar: 'sky' }).id;
    const outsider = bots.create({ name: 'Operator', avatar: 'rose' }).id;
    const room = rooms.create({ name: 'Team', memberIds: [a, b] });
    const threadId = threads.create({ title: 't', roomId: room.id }).id;
    const solo = threads.create({ title: 'solo', botId: a }).id;

    await expect(handlers['room.owner']({ threadId })).resolves.toEqual({ threadId, ownerBotId: a, log: [] });
    const moved = await handlers['room.setOwner']({ threadId, botId: b });
    expect(moved).toMatchObject({ ownerBotId: b, log: [{ fromBotId: a, toBotId: b }] });
    expect(recorded).toEqual([{ kind: 'room_change', roomId: room.id, summary: 'chat owner changed' }]);
    // The same owner again changes and records nothing.
    await handlers['room.setOwner']({ threadId, botId: b });
    expect(recorded).toHaveLength(1);
    expect(rooms.routing(threadId)?.leadBotId).toBe(b);

    await expect(handlers['room.setOwner']({ threadId, botId: outsider })).rejects.toBeInstanceOf(RoomRuleError);
    await expect(handlers['room.owner']({ threadId: solo })).rejects.toBeInstanceOf(NotFoundError);
  });
});
