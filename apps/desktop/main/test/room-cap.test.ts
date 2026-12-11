/**
 * P2-B7: room.create / room.update carry a room's daily cap; thread.send in a room at its cap
 * answers ROOM_CAP_REACHED with the room id, cap and today's spend (schema-checked), nothing stored.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import {
  BotStore,
  FakeEngine,
  Orchestrator,
  RoomCaps,
  RoomStore,
  ThreadStore,
  openDatabase,
  runMigrations,
} from '@majarra/core';
import { CapReachedError, createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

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

describe('room cap over IPC (P2-B7)', () => {
  it('room.create and room.update set and clear capDaily', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, bots, rooms });
    const a = bots.create({ name: 'A', avatar: 'oasis' }).id;
    const dispatch = createIpcDispatcher(handlers);
    const created = await dispatch('room.create', { name: 'Team', memberIds: [a], capDaily: 2 });
    expect(created).toMatchObject({ ok: true, data: { capDaily: 2 } });
    const roomId = (created as { data: { id: string } }).data.id;
    await expect(dispatch('room.update', { roomId, capDaily: null })).resolves.toMatchObject({ ok: true, data: { capDaily: null } });
    await expect(dispatch('room.get', { roomId })).resolves.toMatchObject({ ok: true, data: { capDaily: null } });
    await expect(dispatch('room.update', { roomId, capDaily: -1 })).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it('a room at its cap is refused with ROOM_CAP_REACHED and the figures; nothing is stored', async () => {
    const a = bots.create({ name: 'A', avatar: 'oasis' }).id;
    const room = rooms.create({ name: 'Zero', memberIds: [a], capDaily: 0 });
    const thread = threads.create({ title: 't', roomId: room.id });
    const orchestrator = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine(),
      onEvent: () => undefined,
      roomFor: (id) => rooms.routing(id),
      caps: new RoomCaps({ db }),
    });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator, bots, rooms });
    await expect(handlers['thread.send']({ threadId: thread.id, text: 'hi' })).rejects.toBeInstanceOf(CapReachedError);

    const onError = vi.fn();
    const res = await createIpcDispatcher(handlers, { onError })('thread.send', { threadId: thread.id, text: 'hi' });
    expect(res).toEqual({
      ok: false,
      error: {
        code: 'ROOM_CAP_REACHED',
        message: "The room reached today's cap",
        cap: { scope: 'room', scopeId: room.id, capUsd: 0, spentUsd: 0 },
      },
    });
    expect(onError).not.toHaveBeenCalled();
    expect(threads.get(thread.id)?.messages).toEqual([]);
  });
});
