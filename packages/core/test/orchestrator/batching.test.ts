/**
 * P1.5-B3: consecutive text deltas are coalesced into frames of DELTA_FRAME_MS before the
 * SQLite write and the push to the renderer. Order is kept, seq stays gapless as pushed, and
 * the stored text equals the pushed text equals the engine's text.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { parseEngineEvent, type EngineEvent, type EngineEventBody, type RunEventPayload, type RunPushEvent } from '@majarra/shared';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { DELTA_FRAME_MS, Orchestrator, type FrameTimers } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

/** Manual monotonic clock with timers that fire as the clock passes them. */
class ManualTime implements FrameTimers {
  t = 0;
  #timers: { at: number; fn: () => void }[] = [];
  now = (): number => this.t;
  set = (fn: () => void, ms: number): unknown => {
    const timer = { at: this.t + ms, fn };
    this.#timers.push(timer);
    return timer;
  };
  clear = (handle: unknown): void => {
    this.#timers = this.#timers.filter((t) => t !== handle);
  };
  advanceTo(t: number): void {
    for (;;) {
      const due = this.#timers.filter((x) => x.at <= t).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.#timers = this.#timers.filter((x) => x !== due);
      this.t = due.at;
      due.fn();
    }
    this.t = t;
  }
}

type Step =
  | { at: number; body: EngineEventBody }
  | { at: number; throws: true }
  | { at: number; check: () => void };

/** Plays steps on the manual clock; yields to the event loop between steps like a real stream. */
class ScriptedEngine implements EngineAdapter {
  readonly id = 'scripted';
  constructor(
    private readonly time: ManualTime,
    private readonly steps: readonly Step[],
  ) {}
  detect() {
    return Promise.resolve({ state: 'ready' as const });
  }
  send() {
    return Promise.resolve();
  }
  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    let seq = 0;
    for (const step of this.steps) {
      await Promise.resolve();
      if (signal.aborted) {
        yield { type: 'result', status: 'cancelled', runId: request.runId, seq };
        return;
      }
      this.time.advanceTo(step.at);
      if ('throws' in step) throw new Error('engine died');
      if ('check' in step) {
        step.check();
        continue;
      }
      yield { ...step.body, runId: request.runId, seq: seq++ } as EngineEvent;
    }
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let threadId: string;
let pushed: RunEventPayload[];
let time: ManualTime;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  threadId = threads.create({ title: 'Batches' }).id;
  pushed = [];
  time = new ManualTime();
  // Count every write to message rows, inserts and updates alike.
  db.exec(`
    CREATE TEMP TABLE writes (n INTEGER NOT NULL);
    INSERT INTO writes VALUES (0);
    CREATE TEMP TRIGGER count_insert AFTER INSERT ON message BEGIN UPDATE writes SET n = n + 1; END;
    CREATE TEMP TRIGGER count_update AFTER UPDATE ON message BEGIN UPDATE writes SET n = n + 1; END;
  `);
});
afterEach(() => db.close());

const messageWrites = (): number => (db.prepare('SELECT n FROM writes').get() as { n: number }).n;
const assistantText = (): string =>
  (db.prepare("SELECT text FROM message WHERE role = 'assistant'").get() as { text: string } | undefined)?.text ?? '';
const events = (): RunPushEvent[] => pushed.map((p) => p.event);
const deltas = (): string[] => events().flatMap((e) => (e.type === 'text_delta' ? [e.text] : []));
const delta = (at: number, text: string): Step => ({ at, body: { type: 'text_delta', text } });

const make = (steps: readonly Step[]): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine: new ScriptedEngine(time, steps),
    onEvent: (p) => pushed.push(p),
    monotonicNow: time.now,
    frameTimers: time,
  });

function expectGaplessAndValid(): void {
  expect(events().map((e) => e.seq)).toEqual(events().map((_, i) => i));
  for (const e of events()) expect(parseEngineEvent(e).ok).toBe(true);
}

describe('delta batching (P1.5-B3)', () => {
  it('frames are 16–33 ms', () => {
    expect(DELTA_FRAME_MS).toBeGreaterThanOrEqual(16);
    expect(DELTA_FRAME_MS).toBeLessThanOrEqual(33);
  });

  it('500 deltas within 100 ms → ≤ 8 DB writes and ≤ 8 pushes, order kept, final text identical', async () => {
    const words = Array.from({ length: 500 }, (_, i) => `w${i} `);
    const steps: Step[] = words.map((w, i) => delta(i * 0.2, w));
    steps.push({ at: 100, body: { type: 'usage', inputTokens: 1, outputTokens: 500 } });
    steps.push({ at: 100, body: { type: 'result', status: 'completed' } });
    const run = make(steps).send({ threadId, text: 'x' });
    await expect(run.done).resolves.toBe('done');

    expect(messageWrites()).toBeLessThanOrEqual(8);
    expect(deltas().length).toBeLessThanOrEqual(8);
    expect(deltas().length).toBeGreaterThan(1);
    expect(deltas().join('')).toBe(words.join(''));
    expect(assistantText()).toBe(words.join(''));
    expect(events().slice(-2).map((e) => e.type)).toEqual(['usage', 'result']);
    expectGaplessAndValid();
  });

  it('a slow stream still arrives delta by delta', async () => {
    const steps: Step[] = Array.from({ length: 20 }, (_, i) => delta(i * 50, `word${i} `));
    steps.push({ at: 1_000, body: { type: 'result', status: 'completed' } });
    await make(steps).send({ threadId, text: 'x' }).done;
    expect(deltas()).toHaveLength(20);
    expectGaplessAndValid();
  });

  it('a pending frame goes out when its time is up, while the engine is quiet', async () => {
    const steps: Step[] = [
      delta(0, 'a'),
      delta(5, 'b'),
      delta(6, 'c'),
      {
        at: 5 + DELTA_FRAME_MS + 1,
        check: () => {
          expect(deltas()).toEqual(['a', 'bc']);
          expect(assistantText()).toBe('abc');
        },
      },
      { at: 500, body: { type: 'result', status: 'completed' } },
    ];
    await make(steps).send({ threadId, text: 'x' }).done;
    expect(deltas()).toEqual(['a', 'bc']);
    expectGaplessAndValid();
  });

  it('a non-text event flushes the pending frame first, so order is kept', async () => {
    const steps: Step[] = [
      delta(0, 'a'),
      delta(1, 'b'),
      delta(2, 'c'),
      { at: 3, body: { type: 'tool_call', toolCallId: 'tc1', name: 'list_files', input: {} } },
      delta(4, 'd'),
      delta(5, 'e'),
      { at: 6, body: { type: 'result', status: 'completed' } },
    ];
    await make(steps).send({ threadId, text: 'x' }).done;
    expect(events().map((e) => (e.type === 'text_delta' ? `t:${e.text}` : e.type))).toEqual([
      't:a',
      't:bc',
      'tool_call',
      't:de',
      'result',
    ]);
    expect(assistantText()).toBe('abcde');
    expectGaplessAndValid();
  });

  it('an engine crash still stores and pushes the pending text before the error', async () => {
    const steps: Step[] = [delta(0, 'a'), delta(1, 'b'), { at: 2, throws: true }];
    await expect(make(steps).send({ threadId, text: 'x' }).done).resolves.toBe('error');
    expect(events().map((e) => e.type)).toEqual(['text_delta', 'text_delta', 'error']);
    expect(deltas().join('')).toBe('ab');
    expect(assistantText()).toBe('ab');
    expectGaplessAndValid();
  });

  it('an invalid engine event ends the run with an error at the next pushed seq', async () => {
    const steps: Step[] = [delta(0, 'a'), delta(1, 'b'), delta(2, 'c'), { at: 3, body: { type: 'bogus' } as never }];
    await make(steps).send({ threadId, text: 'x' }).done;
    expect(events().at(-1)).toMatchObject({ type: 'error', code: 'INVALID_OUTPUT' });
    expect(assistantText()).toBe('abc');
    expectGaplessAndValid();
  });

  it('a burst of large deltas is split so no frame breaks the event schema', async () => {
    const big = 'é'.repeat(10_000);
    const steps: Step[] = [
      ...Array.from({ length: 10 }, () => delta(0, big)),
      { at: 0, body: { type: 'result', status: 'completed' } },
    ];
    await make(steps).send({ threadId, text: 'x' }).done;
    expect(deltas().join('')).toBe(big.repeat(10));
    expect(deltas().length).toBeGreaterThan(1);
    expectGaplessAndValid();
  });

  it('abortAll (app quit) stores the pending frame before marking the run cancelled', async () => {
    let orch: Orchestrator | null = null;
    const steps: Step[] = [
      delta(0, 'a'),
      delta(1, 'b'),
      {
        at: 2,
        check: () => {
          orch?.abortAll();
          // The store closes right after abortAll on quit: the text must already be there.
          expect(assistantText()).toBe('ab');
        },
      },
      { at: 3, body: { type: 'result', status: 'completed' } },
    ];
    orch = make(steps);
    const run = orch.send({ threadId, text: 'x' });
    await run.done;
    expect(assistantText()).toBe('ab');
    expect(db.prepare('SELECT status FROM run').get()).toEqual({ status: 'cancelled' });
  });
});
