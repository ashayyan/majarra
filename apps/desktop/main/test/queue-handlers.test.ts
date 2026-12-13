/** P7-B1: thread.queue.* handlers over a real orchestrator and the scripted engine. */
import type { DatabaseSync } from 'node:sqlite';
import { QUEUE_MAX_PER_THREAD } from '@majarra/shared';
import { FakeEngine, Orchestrator, QueuedMessages, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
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

const prompts = (): string[] =>
  (db.prepare(`SELECT text FROM message WHERE role = 'user' ORDER BY created_at, rowid`).all() as { text: string }[]).map((r) => r.text);
const runs = (): string[] => (db.prepare('SELECT status FROM run ORDER BY rowid').all() as { status: string }[]).map((r) => r.status);

describe('thread.queue.* (P7-B1)', () => {
  it('without an orchestrator they are not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads });
    await expect(handlers['thread.queue.list']({ threadId: UNKNOWN })).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['thread.queue.add']({ threadId: UNKNOWN, text: 'x' })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('a message written during a run waits, then goes out after it; full and unknown threads answer plainly', async () => {
    const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined, queue: new QueuedMessages(db) });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    const threadId = threads.create({ title: 't' }).id;

    // Idle: it goes out at once.
    const now = await handlers['thread.queue.add']({ threadId, text: 'plain' });
    expect(now).toMatchObject({ queued: [], problem: null });
    expect(now.runId).toBeTruthy();
    await vi.waitFor(() => expect(runs()).toEqual(['done']));

    // Live: it waits behind the slow turn.
    await handlers['thread.send']({ threadId, text: 'slow' });
    const waiting = await handlers['thread.queue.add']({ threadId, text: 'tool_call' });
    expect(waiting).toMatchObject({ runId: null, problem: null });
    expect(waiting.queued.map((q) => q.text)).toEqual(['tool_call']);
    await expect(handlers['thread.queue.list']({ threadId })).resolves.toEqual({ queued: waiting.queued });
    // Nothing goes out next to a live run.
    await expect(handlers['thread.queue.sendNext']({ threadId })).resolves.toMatchObject({ runId: null });

    await vi.waitFor(() => expect(runs()).toEqual(['done', 'done', 'done']), { timeout: 5_000 });
    expect(prompts()).toEqual(['plain', 'slow', 'tool_call']);
    await expect(handlers['thread.queue.list']({ threadId })).resolves.toEqual({ queued: [] });

    await handlers['thread.send']({ threadId, text: 'slow' });
    for (let i = 0; i < QUEUE_MAX_PER_THREAD; i++) await handlers['thread.queue.add']({ threadId, text: `m${i}` });
    const full = await handlers['thread.queue.add']({ threadId, text: 'one more' });
    expect(full.problem).toBe('full');
    expect(full.queued).toHaveLength(QUEUE_MAX_PER_THREAD);
    const [first] = full.queued;
    await expect(handlers['thread.queue.remove']({ threadId, id: first?.id ?? '' })).resolves.toMatchObject({ removed: true });
    await expect(handlers['thread.queue.remove']({ threadId, id: first?.id ?? '' })).resolves.toMatchObject({ removed: false });
    await expect(handlers['thread.queue.add']({ threadId: UNKNOWN, text: 'x' })).rejects.toBeInstanceOf(NotFoundError);
    orchestrator.cancelThread(threadId);
    await vi.waitFor(() => expect(runs().at(-1)).toBe('cancelled'));
  });

  it('thread.queue.steer: a note for the live run, read at its next step; stored on that run', async () => {
    const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine({ steerable: true }), onEvent: () => undefined, queue: new QueuedMessages(db) });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    const threadId = threads.create({ title: 't' }).id;
    await handlers['thread.send']({ threadId, text: 'steer' });
    await vi.waitFor(() => expect(runs()).toEqual(['running']));
    const r = await handlers['thread.queue.steer']({ threadId, text: 'use the 2025 numbers' });
    expect(r).toMatchObject({ outcome: 'steered', reason: null, queued: [] });
    expect(r.note?.text).toBe('use the 2025 numbers');
    await vi.waitFor(() => expect(runs()).toEqual(['done']), { timeout: 5_000 });
    const shown = (await handlers['thread.get']({ threadId }))?.messages ?? [];
    expect(shown.filter((m) => m.steering === true).map((m) => m.text)).toEqual(['use the 2025 numbers']);
    await expect(handlers['thread.queue.steer']({ threadId: UNKNOWN, text: 'x' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('thread.queue.steer: an engine that cannot take notes mid-run queues it and says so', async () => {
    const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined, queue: new QueuedMessages(db) });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    const threadId = threads.create({ title: 't' }).id;
    await handlers['thread.send']({ threadId, text: 'slow' });
    const r = await handlers['thread.queue.steer']({ threadId, text: 'tool_call' });
    expect(r).toMatchObject({ outcome: 'queued', reason: 'engine', note: null, runId: null });
    await vi.waitFor(() => expect(prompts()).toEqual(['slow', 'tool_call']), { timeout: 5_000 });
    await vi.waitFor(() => expect(runs()).toEqual(['done', 'done']), { timeout: 5_000 });
  });

  it('thread.queue.steer without an orchestrator is not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads });
    await expect(handlers['thread.queue.steer']({ threadId: UNKNOWN, text: 'x' })).rejects.toBeInstanceOf(NotImplementedError);
  });
});
