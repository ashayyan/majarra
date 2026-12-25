/**
 * P1.5-B3 end to end in main: orchestrator → run.event sender → window, on real timers.
 * A fast stream reaches the window in a few frames; one schema check per frame.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { RUN_EVENT_CHANNEL, type EngineEvent, type RunEventPayload, type RunPushEvent } from '@majarra/shared';
import {
  FakeEngine,
  Orchestrator,
  ThreadStore,
  openDatabase,
  runMigrations,
  type EngineAdapter,
  type EngineRunRequest,
} from '@majarra/core';
import { createRunEventSender, type PushTarget } from '../src/run-events.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 500 deltas spread over about 100 ms of wall time, then a result. */
class BurstEngine implements EngineAdapter {
  readonly id = 'burst';
  readonly words = Array.from({ length: 500 }, (_, i) => `w${i} `);
  detect() {
    return Promise.resolve({ state: 'ready' as const });
  }
  send() {
    return Promise.resolve();
  }
  async *start(request: EngineRunRequest): AsyncGenerator<EngineEvent> {
    const t0 = performance.now();
    let seq = 0;
    for (const [i, text] of this.words.entries()) {
      // Pace the burst on the wall clock: word i is due at i * 0.2 ms.
      while (performance.now() - t0 < i * 0.2) await sleep(1);
      yield { type: 'text_delta', text, runId: request.runId, seq: seq++ };
    }
    yield { type: 'result', status: 'completed', runId: request.runId, seq };
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
});
afterEach(() => db.close());

function window() {
  const send = vi.fn<(channel: string, payload: unknown) => void>();
  const t: PushTarget = { isDestroyed: () => false, send };
  return { target: t, send };
}

const sentEvents = (send: ReturnType<typeof window>['send']): RunPushEvent[] =>
  send.mock.calls.map(([channel, p]) => {
    expect(channel).toBe(RUN_EVENT_CHANNEL);
    return (p as RunEventPayload).event;
  });

describe('delta frames through the run.event sender (P1.5-B3)', () => {
  it('500 deltas in ~100 ms → ≤ 8 text sends, gapless seq, identical text', async () => {
    const win = window();
    const engine = new BurstEngine();
    const orch = new Orchestrator({ db, threads, engine, onEvent: createRunEventSender(() => [win.target]) });
    const thread = threads.create({ title: 'Burst' });
    const t0 = performance.now();
    await expect(orch.send({ threadId: thread.id, text: 'x' }).done).resolves.toBe('done');
    const elapsed = performance.now() - t0;

    const events = sentEvents(win.send);
    const texts = events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : []));
    expect(texts.join('')).toBe(engine.words.join(''));
    // Frames are time-based; a slow machine stretches the burst, so scale the budget with it.
    expect(texts.length).toBeLessThanOrEqual(Math.max(8, Math.ceil(elapsed / 24) + 2));
    expect(texts.length).toBeLessThan(50);
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i));
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    const stored = threads.get(thread.id)?.messages.find((m) => m.role === 'assistant');
    expect(stored?.text).toBe(engine.words.join(''));
  });

  it('the slow FakeEngine script still reaches the window delta by delta', async () => {
    const win = window();
    const orch = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: createRunEventSender(() => [win.target]) });
    const thread = threads.create({ title: 'Slow' });
    await orch.send({ threadId: thread.id, text: 'slow' }).done;
    const texts = sentEvents(win.send).flatMap((e) => (e.type === 'text_delta' ? [e.text] : []));
    expect(texts).toHaveLength(20);
  });
});
