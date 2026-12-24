/** Compact: the person asks for the chat's summary now, and the chat's next run starts over from it, once. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { BackgroundQueue, type BackgroundQueueOptions } from '../../src/background/background-queue.js';
import { ContextBudgeter } from '../../src/context/context-budgeter.js';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadContextStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let budgeter: ContextBudgeter;
let compacted: string[];
let queues: BackgroundQueue[];
let threadId: string;

const script = (text: string): FakeScript => [
  { kind: 'emit', event: { type: 'text_delta', text } },
  { kind: 'emit', event: { type: 'usage', inputTokens: 10, outputTokens: 5, costUsd: 0.003 } },
  { kind: 'emit', event: { type: 'result', status: 'completed' } },
];
class RecordingEngine implements EngineAdapter {
  readonly id = 'claude';
  readonly requests: EngineRunRequest[] = [];
  readonly #inner: FakeEngine;
  constructor(reply = 'SUMMARY:\nThe short version.') {
    this.#inner = new FakeEngine({ scripts: { plain: script(reply) } });
  }
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.requests.push(request);
    return this.#inner.start(request, signal);
  }
}
const queueOf = (options: Partial<BackgroundQueueOptions> = {}): BackgroundQueue => {
  const queue = new BackgroundQueue({ db, engine: new RecordingEngine(), summaries: budgeter, onCompactEnd: (id) => compacted.push(id), ...options });
  queues.push(queue);
  return queue;
};
const flag = (): number => (db.prepare('SELECT compact_next AS n FROM thread WHERE id = ?').get(threadId) as { n: number }).n;
let count = 0;
const talk = (messages: number): void => {
  for (let i = 0; i < messages; i += 1) {
    count += 1;
    db.prepare('INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)').run(
      `m${count}`, threadId, i % 2 === 0 ? 'user' : 'assistant', `message ${count}`, new Date().toISOString(),
    );
  }
};

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  budgeter = new ContextBudgeter({ db });
  compacted = [];
  queues = [];
  threadId = threads.create({ title: 't' }).id;
});
afterEach(async () => {
  await Promise.all(queues.map((q) => q.closeAll()));
  db.close();
});

describe('BackgroundQueue.compact', () => {
  it('sums a short chat up without waiting for its share, and marks the next run', async () => {
    talk(6);
    const queue = queueOf();
    expect(queue.compact(threadId)).toBe('started');
    expect(queue.compacting(threadId)).toBe(true);
    expect(flag()).toBe(0);
    await queue.idle();
    expect(queue.compacting(threadId)).toBe(false);
    expect(budgeter.summaryOf(threadId)).toMatchObject({ text: 'The short version.', coveredMessages: 4 });
    expect(flag()).toBe(1);
    expect(compacted).toEqual([threadId]);
  });

  it('has nothing to do for a chat with only its last exchange, or one that already starts over', async () => {
    talk(2);
    const queue = queueOf();
    expect(queue.compact(threadId)).toBe('nothing');
    talk(4);
    expect(queue.compact(threadId)).toBe('started');
    await queue.idle();
    expect(queue.compact(threadId)).toBe('nothing');
    expect(flag()).toBe(1);
  });

  it('uses the summary that is there when the chat has only its last exchange beyond it', async () => {
    talk(6);
    const plan = budgeter.prepareSummary(threadId, undefined, { force: true });
    if (!plan) throw new Error('No plan');
    budgeter.applySummary(plan, 'SUMMARY:\nAn earlier one.');
    const engine = new RecordingEngine();
    const queue = queueOf({ engine });
    expect(queue.compact(threadId)).toBe('started');
    await queue.idle();
    expect(flag()).toBe(1);
    expect(engine.requests).toEqual([]);
    // The run after it started over from that summary: there is nothing more to gain.
    db.prepare('UPDATE thread SET compact_next = 0 WHERE id = ?').run(threadId);
    const readings = new ThreadContextStore(db);
    readings.put(threadId, { engine: 'claude', model: null }, null);
    readings.startedOver(threadId);
    expect(queue.compact(threadId)).toBe('nothing');
  });

  it('is unavailable without an engine, without summaries, over the daily cap, or once closed', async () => {
    talk(6);
    expect(queueOf({ engine: null }).compact(threadId)).toBe('unavailable');
    const bare = new BackgroundQueue({ db, engine: new RecordingEngine() });
    queues.push(bare);
    expect(bare.compact(threadId)).toBe('unavailable');
    expect(queueOf({ dailyCapUsd: 0 }).compact(threadId)).toBe('unavailable');
    const closed = queueOf();
    await closed.closeAll();
    expect(closed.compact(threadId)).toBe('unavailable');
    expect(flag()).toBe(0);
  });

  it('a reply that finishes meanwhile does not take its place, and it covers what came since', async () => {
    talk(6);
    const engine = new RecordingEngine();
    const queue = queueOf({ engine });
    const release = queue.foreground();
    expect(queue.compact(threadId)).toBe('started');
    talk(2);
    queue.runCompleted({ threadId, runId: 'r' });
    release();
    await queue.idle();
    expect(engine.requests.filter((r) => r.prompt.includes('Messages to fold in'))).toHaveLength(1);
    expect(budgeter.summaryOf(threadId)?.coveredMessages).toBe(6);
    expect(flag()).toBe(1);
  });

  it('says it ended when it failed or was dropped, and leaves the chat as it was', async () => {
    talk(6);
    const failing = queueOf({ engine: new RecordingEngine(' ') });
    failing.compact(threadId);
    await failing.idle();
    expect(compacted).toEqual([threadId]);
    const stopped = queueOf();
    stopped.foreground();
    stopped.compact(threadId);
    await stopped.stopAll();
    expect(compacted).toEqual([threadId, threadId]);
    expect(stopped.compacting(threadId)).toBe(false);
    expect(flag()).toBe(0);
  });

  it("the chat's next run starts over from the summary, and only that one", async () => {
    const chat = new RecordingEngine('ok');
    const queue = queueOf();
    const orch = new Orchestrator({ db, threads, engine: chat, onEvent: () => undefined, background: queue, context: budgeter });
    talk(6);
    expect(orch.compact(threadId)).toBe('started');
    await queue.idle();
    await orch.send({ threadId, text: 'go on' }).done;
    await orch.send({ threadId, text: 'and on' }).done;
    expect(chat.requests.map((r) => r.fresh)).toEqual([true, undefined]);
    expect(chat.requests[0]?.recoveryPrompt?.('go on')).toContain('The short version.');
  });
});
