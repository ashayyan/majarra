/**
 * P7-B1 (part one): messages written while a run is live wait in the thread's queue and go out
 * one by one after a run ends done. An error or a stop holds the queue for the person.
 */
import type { DatabaseSync } from 'node:sqlite';
import { QUEUE_MAX_PER_THREAD, type EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator, QueueUnavailableError, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { QueueError, QueuedMessages, ThreadStore, openDatabase, pauseEverything, runMigrations } from '../../src/store/index.js';

/** Each turn waits until the test lets it end, as done or as an error. */
class GateEngine implements EngineAdapter {
  readonly id = 'gate';
  readonly prompts: string[] = [];
  #gates: { end: (how: 'done' | 'error') => void }[] = [];
  detect = () => Promise.resolve({ state: 'ready' as const, version: 'gate' });
  send = (): Promise<void> => Promise.resolve();

  get waiting(): number {
    return this.#gates.length;
  }

  /** Ends the oldest turn still waiting. */
  end(how: 'done' | 'error' = 'done'): void {
    const gate = this.#gates.shift();
    if (!gate) throw new Error('no turn waiting');
    gate.end(how);
  }

  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    this.prompts.push(request.prompt);
    const runId = request.runId;
    yield { runId, seq: 0, type: 'text_delta', text: `reply to ${request.prompt}` };
    const how = await new Promise<'done' | 'error' | 'stop'>((resolve) => {
      this.#gates.push({ end: resolve });
      signal.addEventListener('abort', () => resolve('stop'), { once: true });
    });
    if (how === 'error') {
      yield { runId, seq: 1, type: 'error', code: 'UNKNOWN', message: 'boom', retryable: false };
      return;
    }
    yield { runId, seq: 1, type: 'result', status: how === 'stop' ? 'cancelled' : 'completed' };
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let queue: QueuedMessages;
let engine: GateEngine;
let sent: { threadId: string; runId: string; text: string }[];

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  let n = 0;
  queue = new QueuedMessages(db, { now: () => new Date(Date.UTC(2026, 11, 12, 0, 0, n++)) });
  engine = new GateEngine();
  sent = [];
});
afterEach(() => db.close());

const make = (extra: Partial<OrchestratorOptions> = {}): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine,
    onEvent: () => undefined,
    queue,
    onQueueSent: (s) => sent.push({ threadId: s.threadId, runId: s.runId, text: s.message.text }),
    ...extra,
  });

const tick = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
};

const texts = (orch: Orchestrator, threadId: string): string[] => orch.queuedMessages(threadId).map((q) => q.text);
const userTexts = (threadId: string): string[] =>
  (db.prepare(`SELECT text FROM message WHERE thread_id = ? AND role = 'user' ORDER BY created_at, rowid`).all(threadId) as { text: string }[]).map((r) => r.text);

describe('message queue (P7-B1)', () => {
  it('waits behind the live run and goes out in order, one after each run ends done', async () => {
    const orch = make();
    const threadId = threads.create({ title: 'q' }).id;
    const first = orch.send({ threadId, text: 'one' });
    await tick(() => engine.waiting === 1);

    expect(orch.queueMessage(threadId, 'two')).toMatchObject({ runId: null });
    expect(orch.queueMessage(threadId, 'three').queued.map((q) => q.text)).toEqual(['two', 'three']);
    expect(engine.prompts).toEqual(['one']);

    engine.end();
    expect(await first.done).toBe('done');
    await tick(() => engine.waiting === 1 && engine.prompts.length === 2);
    expect(engine.prompts[1]).toBe('two');
    expect(texts(orch, threadId)).toEqual(['three']);
    expect(sent.map((s) => s.text)).toEqual(['two']);

    engine.end();
    await tick(() => engine.prompts.length === 3 && engine.waiting === 1);
    expect(engine.prompts[2]).toBe('three');
    expect(texts(orch, threadId)).toEqual([]);
    engine.end();
    await tick(() => sent.length === 2 && engine.waiting === 0);
    // Each waiting message is stored as the person's own message, in the order it was written.
    expect(userTexts(threadId)).toEqual(['one', 'two', 'three']);
    expect(sent[1]?.runId).toBeTruthy();
  });

  it('goes out at once when no run is live', async () => {
    const orch = make();
    const threadId = threads.create({ title: 'q' }).id;
    const { runId, queued } = orch.queueMessage(threadId, 'now please');
    expect(runId).toBeTruthy();
    expect(queued).toEqual([]);
    await tick(() => engine.waiting === 1);
    expect(engine.prompts).toEqual(['now please']);
    // Not a queued send: nothing is reported as sent on its own.
    expect(sent).toEqual([]);
    engine.end();
  });

  it('a message that waited in a copy put back goes out only when the person sends it', async () => {
    const orch = make();
    const threadId = threads.create({ title: 'q' }).id;
    queue.add(threadId, 'Send the invoice');
    queue.add(threadId, 'And the report');
    pauseEverything(db);

    // A new message goes out itself, not the old one, and its end sends nothing old.
    orch.queueMessage(threadId, 'hello');
    await tick(() => engine.waiting === 1);
    orch.queueMessage(threadId, 'and this');
    engine.end();
    await tick(() => engine.prompts.length === 2 && engine.waiting === 1);
    engine.end();
    await new Promise((r) => setTimeout(r, 30));
    expect(engine.prompts).toEqual(['hello', 'and this']);
    expect(texts(orch, threadId)).toEqual(['Send the invoice', 'And the report']);

    // One press, one message.
    const pressed = orch.sendQueued(threadId);
    await tick(() => engine.waiting === 1);
    engine.end();
    expect(await pressed?.done).toBe('done');
    await new Promise((r) => setTimeout(r, 30));
    expect(engine.prompts).toEqual(['hello', 'and this', 'Send the invoice']);
    expect(texts(orch, threadId)).toEqual(['And the report']);
  });

  it('holds the queue after an error or a stop, until the person sends the next one', async () => {
    const orch = make();
    const threadId = threads.create({ title: 'q' }).id;
    const first = orch.send({ threadId, text: 'one' });
    await tick(() => engine.waiting === 1);
    orch.queueMessage(threadId, 'two');
    engine.end('error');
    expect(await first.done).toBe('error');
    await new Promise((r) => setTimeout(r, 30));
    expect(engine.prompts).toEqual(['one']);
    expect(texts(orch, threadId)).toEqual(['two']);

    const again = orch.sendQueued(threadId);
    expect(again).not.toBeNull();
    await tick(() => engine.waiting === 1);
    orch.queueMessage(threadId, 'three');
    // Nothing goes out next to a live run.
    expect(orch.sendQueued(threadId)).toBeNull();
    expect(orch.cancelThread(threadId)).toBe(true);
    expect(await again?.done).toBe('cancelled');
    await new Promise((r) => setTimeout(r, 30));
    expect(engine.prompts).toEqual(['one', 'two']);
    expect(texts(orch, threadId)).toEqual(['three']);
    expect(sent).toEqual([]);
  });

  it('a message that a spending limit holds back says so, and goes once there is room', async () => {
    let capped = false;
    const orch = make({ caps: { capsFor: () => (capped ? [{ scope: 'room', scopeId: 'r', capUsd: 1, spentUsd: 1 }] : []), runCostUsd: () => 0 } });
    const threadId = threads.create({ title: 'q' }).id;
    const first = orch.send({ threadId, text: 'one' });
    await tick(() => engine.waiting === 1);
    orch.queueMessage(threadId, 'two');
    capped = true;
    engine.end();
    await first.done;
    await tick(() => orch.queuedMessages(threadId)[0]?.refused !== undefined);
    expect(orch.queuedMessages(threadId)).toMatchObject([{ text: 'two', refused: 'cap' }]);
    expect(engine.prompts).toEqual(['one']);
    capped = false;
    expect(orch.sendQueued(threadId)).not.toBeNull();
    await tick(() => engine.waiting === 1);
    expect(engine.prompts).toEqual(['one', 'two']);
    expect(orch.queuedMessages(threadId)).toEqual([]);
    engine.end();
  });

  it('removes a waiting message without sending it', async () => {
    const orch = make();
    const threadId = threads.create({ title: 'q' }).id;
    const first = orch.send({ threadId, text: 'one' });
    await tick(() => engine.waiting === 1);
    const [two] = orch.queueMessage(threadId, 'two').queued;
    orch.queueMessage(threadId, 'three');
    expect(orch.removeQueued(threadId, two?.id ?? '')).toBe(true);
    expect(orch.removeQueued(threadId, two?.id ?? '')).toBe(false);
    // Another thread's id never removes this thread's message.
    const other = threads.create({ title: 'other' }).id;
    const [three] = orch.queuedMessages(threadId);
    expect(orch.removeQueued(other, three?.id ?? '')).toBe(false);
    engine.end();
    await first.done;
    await tick(() => engine.prompts.length === 2 && engine.waiting === 1);
    expect(engine.prompts[1]).toBe('three');
    engine.end();
  });

  it('refuses an empty message, an unknown thread and a full queue', async () => {
    const orch = make();
    const threadId = threads.create({ title: 'q' }).id;
    orch.send({ threadId, text: 'one' });
    await tick(() => engine.waiting === 1);
    expect(() => orch.queueMessage(threadId, '  ')).toThrow(QueueError);
    expect(() => orch.queueMessage('nope', 'x')).toThrow(expect.objectContaining({ code: 'THREAD_NOT_FOUND' }));
    for (let i = 0; i < QUEUE_MAX_PER_THREAD; i++) orch.queueMessage(threadId, `m${i}`);
    expect(() => orch.queueMessage(threadId, 'one too many')).toThrow(expect.objectContaining({ code: 'QUEUE_FULL' }));
    expect(orch.queuedMessages(threadId)).toHaveLength(QUEUE_MAX_PER_THREAD);
    orch.cancelThread(threadId);
  });

  it('a refused send leaves nothing waiting, and an orchestrator without a queue refuses', async () => {
    const refusing = make({
      caps: { capsFor: () => [{ scope: 'room', scopeId: 'r', capUsd: 1, spentUsd: 1 }], runCostUsd: () => 0 },
    });
    const threadId = threads.create({ title: 'q' }).id;
    expect(() => refusing.queueMessage(threadId, 'over the cap')).toThrow();
    expect(refusing.queuedMessages(threadId)).toEqual([]);

    const plain = new Orchestrator({ db, threads, engine, onEvent: () => undefined });
    expect(() => plain.queueMessage(threadId, 'x')).toThrow(QueueUnavailableError);
    expect(plain.queuedMessages(threadId)).toEqual([]);
    expect(plain.sendQueued(threadId)).toBeNull();
  });

  it('deleting the thread deletes its queue', async () => {
    const orch = make();
    const threadId = threads.create({ title: 'q' }).id;
    orch.send({ threadId, text: 'one' });
    await tick(() => engine.waiting === 1);
    orch.queueMessage(threadId, 'two');
    orch.cancelThread(threadId);
    await new Promise((r) => setTimeout(r, 30));
    db.prepare('DELETE FROM thread WHERE id = ?').run(threadId);
    expect((db.prepare('SELECT COUNT(*) AS n FROM queued_message').get() as { n: number }).n).toBe(0);
  });
});

describe('a waiting message changed', () => {
  it('goes out as it reads now, in its place; once sent, removed or empty it is not changed', async () => {
    const orch = make();
    const threadId = threads.create({ title: 'q' }).id;
    orch.send({ threadId, text: 'one' });
    await tick(() => engine.waiting === 1);
    orch.queueMessage(threadId, 'two');
    const [two] = orch.queueMessage(threadId, 'three').queued;
    if (!two) throw new Error('Nothing waits');
    expect(orch.editQueued(threads.create({ title: 'other' }).id, two.id, 'mine')).toBe(false);
    expect(() => orch.editQueued(threadId, two.id, '  ')).toThrow(QueueError);
    expect(orch.editQueued(threadId, two.id, 'two, better')).toBe(true);
    expect(texts(orch, threadId)).toEqual(['two, better', 'three']);
    engine.end();
    await tick(() => engine.prompts.length === 2);
    expect(engine.prompts[1]).toBe('two, better');
    expect(orch.editQueued(threadId, two.id, 'too late')).toBe(false);
    expect(userTexts(threadId)).toEqual(['one', 'two, better']);
    orch.cancelThread(threadId);
  });
});
