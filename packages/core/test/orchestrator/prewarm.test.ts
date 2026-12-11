/**
 * P1.5-B4: the orchestrator gives each thread one stable role text (byte-identical on every turn
 * and on prewarm) and forwards prewarm(threadId) to the engine.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest, EngineWarmRequest } from '../../src/engines/types.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { ThreadNotFoundError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let threadId: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  threadId = threads.create({ title: 't' }).id;
});
afterEach(() => db.close());

/** FakeEngine that records what each turn and prewarm was asked with. */
class RecordingEngine implements EngineAdapter {
  readonly id = 'recording';
  readonly runs: EngineRunRequest[] = [];
  readonly warms: EngineWarmRequest[] = [];
  readonly #inner = new FakeEngine();
  warmResult = true;
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    return this.#inner.start(request, signal);
  }
  prewarm(request: EngineWarmRequest): Promise<boolean> {
    this.warms.push(request);
    return Promise.resolve(this.warmResult);
  }
}

const make = (engine: EngineAdapter, extra: Partial<OrchestratorOptions> = {}): Orchestrator =>
  new Orchestrator({ db, threads, engine, onEvent: () => undefined, ...extra });

describe('Orchestrator role text per thread (P1.5-B4)', () => {
  it('passes the same instructions, byte for byte, on 3 turns and on prewarm', async () => {
    const engine = new RecordingEngine();
    let calls = 0;
    const orch = make(engine, {
      // A source that would drift if asked every turn: the orchestrator must not ask again.
      instructionsFor: (id) => `role for ${id}${calls++ > 0 ? ` (asked ${calls} times)` : ''}`,
    });
    for (const text of ['one', 'two', 'three']) await orch.send({ threadId, text }).done;
    await orch.prewarm(threadId);
    const sent = [...engine.runs.map((r) => r.instructions), ...engine.warms.map((w) => w.instructions)];
    expect(sent).toEqual(Array(4).fill(`role for ${threadId}`));
    expect(engine.warms).toEqual([{ threadId, instructions: `role for ${threadId}` }]);
  });

  it('sends no instructions when none are configured', async () => {
    const engine = new RecordingEngine();
    const orch = make(engine);
    await orch.send({ threadId, text: 'one' }).done;
    await orch.prewarm(threadId);
    expect(engine.runs[0]).not.toHaveProperty('instructions');
    expect(engine.warms).toEqual([{ threadId }]);
  });

  it('each thread gets its own role text', async () => {
    const engine = new RecordingEngine();
    const other = threads.create({ title: 'u' }).id;
    const orch = make(engine, { instructionsFor: (id) => `role ${id}` });
    await orch.send({ threadId, text: 'one' }).done;
    await orch.send({ threadId: other, text: 'one' }).done;
    expect(engine.runs.map((r) => r.instructions)).toEqual([`role ${threadId}`, `role ${other}`]);
  });
});

describe('Orchestrator.prewarm (P1.5-B4)', () => {
  it('forwards to the engine and returns its answer', async () => {
    const engine = new RecordingEngine();
    const orch = make(engine);
    await expect(orch.prewarm(threadId)).resolves.toBe(true);
    engine.warmResult = false;
    await expect(orch.prewarm(threadId)).resolves.toBe(false);
  });

  it('is false for an engine without prewarm', async () => {
    await expect(make(new FakeEngine()).prewarm(threadId)).resolves.toBe(false);
  });

  it('is false, not a throw, when the engine prewarm rejects', async () => {
    const engine = new RecordingEngine();
    engine.prewarm = () => Promise.reject(new Error('boom'));
    await expect(make(engine).prewarm(threadId)).resolves.toBe(false);
  });

  it('rejects an unknown thread without touching the engine', async () => {
    const engine = new RecordingEngine();
    await expect(make(engine).prewarm('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(
      ThreadNotFoundError,
    );
    expect(engine.warms).toEqual([]);
  });

  it('writes nothing: no run, no message', async () => {
    const orch = make(new RecordingEngine());
    await orch.prewarm(threadId);
    expect(db.prepare('SELECT COUNT(*) AS n FROM run').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM message').get()).toEqual({ n: 0 });
  });
});
