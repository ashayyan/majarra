/**
 * Agents (2026-12-19): thread.helpers and thread.setHelpers through the real store and Delegator.
 */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Delegator, FakeEngine, Orchestrator, RoomStore, BotStore, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
import { createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

let db: DatabaseSync;
let threads: ThreadStore;
let dispatch: ReturnType<typeof createIpcDispatcher>;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine({ scripts: {} }), onEvent: () => undefined });
  const helpers = new Delegator({ db, threads, orchestrator });
  dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator, helpers }));
});
afterEach(() => db.close());

const call = (channel: string, payload: unknown) => dispatch(channel, payload);

describe('helper limits over IPC (agents)', () => {
  it('reads the defaults, saves new limits, and goes back to the defaults', async () => {
    const id = threads.create({ title: 'Chat' }).id;
    await expect(call('thread.helpers', { threadId: id })).resolves.toEqual({ ok: true, data: { perTask: 16, parallel: 3 } });
    await expect(call('thread.setHelpers', { threadId: id, limits: { perTask: 40, parallel: 6 } })).resolves.toEqual({
      ok: true,
      data: { perTask: 40, parallel: 6 },
    });
    await expect(call('thread.helpers', { threadId: id })).resolves.toEqual({ ok: true, data: { perTask: 40, parallel: 6 } });
    await expect(call('thread.setHelpers', { threadId: id, limits: null })).resolves.toEqual({ ok: true, data: { perTask: 16, parallel: 3 } });
  });

  it("refuses limits out of range, a missing chat and a room's chat", async () => {
    const id = threads.create({ title: 'Chat' }).id;
    expect(await call('thread.setHelpers', { threadId: id, limits: { perTask: 51, parallel: 3 } })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    const missing = '0f8fad5b-d9cb-469f-a165-70867728950e';
    expect(await call('thread.helpers', { threadId: missing })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    const bot = new BotStore(db).create({ name: 'Lead', avatar: 'sky' });
    const room = new RoomStore(db).create({ name: 'Team', memberIds: [bot.id] });
    const roomChat = threads.create({ title: 'Room', roomId: room.id }).id;
    expect(await call('thread.setHelpers', { threadId: roomChat, limits: { perTask: 5, parallel: 2 } })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});
