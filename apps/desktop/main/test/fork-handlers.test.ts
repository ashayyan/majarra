/** P7-B1 "edit from here": thread.fork over a real orchestrator and the scripted engine. */
import type { DatabaseSync } from 'node:sqlite';
import { FakeEngine, Orchestrator, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundError, NotImplementedError, createDefaultHandlers } from '../src/handlers.js';

const UNKNOWN = '00000000-0000-4000-8000-00000000ffff';

let db: DatabaseSync;
let threads: ThreadStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
});
afterEach(() => db.close());

const runs = (): string[] => (db.prepare('SELECT status FROM run ORDER BY rowid').all() as { status: string }[]).map((r) => r.status);

describe('thread.fork (P7-B1)', () => {
  it('without an orchestrator it is not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads });
    await expect(handlers['thread.fork']({ threadId: UNKNOWN, messageId: UNKNOWN, text: 'x' })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('starts a new chat from before the message and sends the new words; a reply or an unknown chat is NOT_FOUND', async () => {
    const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    const threadId = threads.create({ title: 't' }).id;
    await handlers['thread.send']({ threadId, text: 'plain' });
    await vi.waitFor(() => expect(runs()).toEqual(['done']));
    const second = await handlers['thread.send']({ threadId, text: 'plain' });
    await vi.waitFor(() => expect(runs()).toEqual(['done', 'done']));

    const forked = await handlers['thread.fork']({ threadId, messageId: second.id, text: 'plain' });
    expect(forked.thread.id).not.toBe(threadId);
    expect(forked.message).toMatchObject({ threadId: forked.thread.id, role: 'user', text: 'plain' });
    await vi.waitFor(() => expect(runs()).toEqual(['done', 'done', 'done']));
    const copy = threads.get(forked.thread.id)?.messages ?? [];
    expect(copy.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(threads.get(threadId)?.messages).toHaveLength(4);

    const reply = copy.find((m) => m.role === 'assistant')?.id ?? '';
    await expect(handlers['thread.fork']({ threadId: forked.thread.id, messageId: reply, text: 'x' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(handlers['thread.fork']({ threadId: UNKNOWN, messageId: second.id, text: 'x' })).rejects.toBeInstanceOf(NotFoundError);
  });
});
