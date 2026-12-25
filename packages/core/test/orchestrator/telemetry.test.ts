/**
 * P1.5-B5: per-run speed telemetry. Times are ms offsets from the run's start on the
 * orchestrator's monotonic clock; spawn/init only for a turn that started an engine process.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, EngineEventBody, RunEventPayload } from '@majarra/shared';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest, EngineTimingMark } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let threadId: string;
let pushed: RunEventPayload[];

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  threadId = threads.create({ title: 'Speed' }).id;
  pushed = [];
});
afterEach(() => db.close());

interface Telemetry {
  t_spawn: number | null;
  t_init: number | null;
  t_first_token: number | null;
  t_first_paint: number | null;
  t_result: number | null;
  cache_read_ratio: number | null;
  warm: number | null;
}
const telemetry = (runId: string): Telemetry =>
  db
    .prepare('SELECT t_spawn, t_init, t_first_token, t_first_paint, t_result, cache_read_ratio, warm FROM run WHERE id = ?')
    .get(runId) as unknown as Telemetry;

type Step = { at: number; mark: EngineTimingMark } | { at: number; body: EngineEventBody };

/** An engine that moves the shared manual clock to `at` before each mark or event. */
class ClockedEngine implements EngineAdapter {
  readonly id = 'clocked';
  constructor(
    private readonly clock: { t: number },
    private readonly steps: readonly Step[],
  ) {}
  detect() {
    return Promise.resolve({ state: 'ready' as const });
  }
  send() {
    return Promise.resolve();
  }
  async *start(request: EngineRunRequest): AsyncGenerator<EngineEvent> {
    let seq = 0;
    for (const step of this.steps) {
      await Promise.resolve();
      this.clock.t = step.at;
      if ('mark' in step) request.onTiming?.(step.mark);
      else yield { ...step.body, runId: request.runId, seq: seq++ } as EngineEvent;
    }
  }
}

const make = (engine: EngineAdapter, monotonicNow?: () => number): Orchestrator =>
  new Orchestrator({ db, threads, engine, onEvent: (p) => pushed.push(p), ...(monotonicNow && { monotonicNow }) });

describe('run speed telemetry', () => {
  it('stores each milestone as ms from run start on the injected monotonic clock', async () => {
    const clock = { t: 1_000 };
    const engine = new ClockedEngine(clock, [
      { at: 1_004, mark: 'spawn' },
      { at: 1_250, mark: 'init' },
      { at: 1_900, body: { type: 'text_delta', text: 'a' } },
      { at: 1_950, body: { type: 'text_delta', text: 'b' } },
      { at: 2_000, body: { type: 'usage', inputTokens: 10, outputTokens: 5, cacheReadTokens: 60, cacheWriteTokens: 30 } },
      { at: 2_100, body: { type: 'result', status: 'completed' } },
    ]);
    const orch = make(engine, () => clock.t);
    const run = orch.send({ threadId, text: 'x' });
    await run.done;
    expect(telemetry(run.runId)).toEqual({
      t_spawn: 4,
      t_init: 250,
      t_first_token: 900,
      t_first_paint: null,
      t_result: 1_100,
      cache_read_ratio: 0.6,
      warm: 0,
    });
    clock.t = 1_930;
    expect(orch.reportPaint(run.runId)).toBe(true);
    expect(telemetry(run.runId).t_first_paint).toBe(930);
  });

  it('a turn on a warm process records no spawn/init and warm = 1', async () => {
    const clock = { t: 0 };
    const engine = new ClockedEngine(clock, [
      { at: 30, body: { type: 'text_delta', text: 'a' } },
      { at: 40, body: { type: 'result', status: 'completed' } },
    ]);
    const run = make(engine, () => clock.t).send({ threadId, text: 'x' });
    await run.done;
    expect(telemetry(run.runId)).toMatchObject({ t_spawn: null, t_init: null, t_first_token: 30, t_result: 40, warm: 1 });
  });

  it('cache_read_ratio is null without usage and 0 when nothing was read from cache', async () => {
    const orch = make(new FakeEngine());
    const none = orch.send({ threadId, text: 'error' });
    await none.done;
    expect(telemetry(none.runId).cache_read_ratio).toBeNull();
    const plain = orch.send({ threadId, text: 'plain' });
    await plain.done;
    expect(telemetry(plain.runId).cache_read_ratio).toBe(0);
    const cached = orch.send({ threadId, text: 'tool_call' });
    await cached.done;
    expect(telemetry(cached.runId).cache_read_ratio).toBeCloseTo(30 / 70, 10);
  });

  it('an error run keeps its first token but has no t_result', async () => {
    const run = make(new FakeEngine()).send({ threadId, text: 'error' });
    await run.done;
    const t = telemetry(run.runId);
    expect(t.t_first_token).not.toBeNull();
    expect(t.t_result).toBeNull();
  });

  it('reportPaint: first report wins; unknown runs are refused', async () => {
    const clock = { t: 0 };
    const engine = new ClockedEngine(clock, [
      { at: 10, body: { type: 'text_delta', text: 'a' } },
      { at: 20, body: { type: 'result', status: 'completed' } },
    ]);
    const orch = make(engine, () => clock.t);
    expect(orch.reportPaint('no-such-run')).toBe(false);
    const run = orch.send({ threadId, text: 'x' });
    await run.done;
    clock.t = 15;
    expect(orch.reportPaint(run.runId)).toBe(true);
    clock.t = 99;
    expect(orch.reportPaint(run.runId)).toBe(false);
    expect(telemetry(run.runId).t_first_paint).toBe(15);
  });

  it('integration: the FakeEngine timed script writes all six values in order', async () => {
    const orch = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine(),
      onEvent: (p) => {
        // The renderer paints the first delta and reports it while the run is still streaming.
        if (p.event.type === 'text_delta' && p.event.seq === 0) orch.reportPaint(p.event.runId);
      },
    });
    const run = orch.send({ threadId, text: 'timed' });
    await expect(run.done).resolves.toBe('done');
    const t = telemetry(run.runId);
    const order = [t.t_spawn, t.t_init, t.t_first_token, t.t_first_paint, t.t_result];
    for (const v of order) expect(v).toEqual(expect.any(Number));
    expect([...(order as number[])].sort((a, b) => a - b)).toEqual(order);
    expect((t.t_init as number) - (t.t_spawn as number)).toBeGreaterThanOrEqual(15);
    expect(t.cache_read_ratio).toBeCloseTo(0.75, 10);
    expect(t.warm).toBe(0);
  });

  it('integration (P1.5-Q1): a follow-up on the same thread runs on the warm FakeEngine, warm = 1', async () => {
    const orch = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined });
    const first = orch.send({ threadId, text: 'timed' });
    await expect(first.done).resolves.toBe('done');
    const second = orch.send({ threadId, text: 'timed' });
    await expect(second.done).resolves.toBe('done');
    expect(telemetry(first.runId)).toMatchObject({ warm: 0, t_spawn: expect.any(Number), t_init: expect.any(Number) });
    expect(telemetry(second.runId)).toMatchObject({
      warm: 1,
      t_spawn: null,
      t_init: null,
      t_first_token: expect.any(Number),
    });
  });
});
