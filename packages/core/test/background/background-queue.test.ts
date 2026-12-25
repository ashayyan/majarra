/**
 * P1.5-B6: background job queue (thread titles). Jobs run on their own cheap engine, one at a
 * time, only after a run's `result`, never while a reply is in flight, under a daily cap.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, EngineEventBody } from '@majarra/shared';
import {
  BACKGROUND_DAILY_CAP_USD,
  BackgroundQueue,
  type BackgroundLogEntry,
  type BackgroundQueueOptions,
} from '../../src/background/background-queue.js';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { planPrompt } from '../../src/jobs/job-protocol.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const NOW = new Date(2026, 11, 11, 15, 0, 0);

let db: DatabaseSync;
let threads: ThreadStore;
let logs: BackgroundLogEntry[];
let titles: { threadId: string; title: string }[];
const queues: BackgroundQueue[] = [];

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  logs = [];
  titles = [];
});
afterEach(async () => {
  await Promise.all(queues.splice(0).map((q) => q.closeAll()));
  db.close();
});

/** Wraps an engine and records every request it starts, with the abort signal it got. */
class RecordingEngine implements EngineAdapter {
  readonly requests: EngineRunRequest[] = [];
  readonly signals: AbortSignal[] = [];
  constructor(private readonly inner: EngineAdapter) {}
  get id(): string {
    return this.inner.id;
  }
  detect() {
    return this.inner.detect();
  }
  send() {
    return Promise.resolve();
  }
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.requests.push(request);
    this.signals.push(signal);
    return this.inner.start(request, signal);
  }
}

const emit = (event: EngineEventBody) => ({ kind: 'emit', event }) as const;
const delay = (ms: number) => ({ kind: 'delay', ms }) as const;
const titleScript = (text: string, costUsd = 0.001): FakeScript => [
  emit({ type: 'text_delta', text }),
  emit({ type: 'usage', inputTokens: 120, outputTokens: 8, costUsd }),
  emit({ type: 'result', status: 'completed' }),
];
const bgEngine = (script: FakeScript = titleScript('Launch plan for version one')) =>
  new RecordingEngine(new FakeEngine({ scripts: { plain: script } }));

function makeQueue(engine: EngineAdapter | null, extra: Partial<BackgroundQueueOptions> = {}): BackgroundQueue {
  const q = new BackgroundQueue({
    db,
    engine,
    model: 'haiku',
    now: () => NOW,
    onThreadTitle: (u) => titles.push(u),
    log: (e) => logs.push(e),
    ...extra,
  });
  queues.push(q);
  return q;
}

/** A thread whose first exchange is already stored, as after a completed run. */
function seedThread(user: string, assistant: string, title = user.slice(0, 20)): string {
  const id = threads.create({ title }).id;
  threads.send({ threadId: id, text: user });
  db.prepare(
    "INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'fake', 'done', '2026-12-11T00:00:00.000Z')",
  ).run(`run-${id}`, id);
  db.prepare(
    "INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES (?, ?, ?, 'assistant', ?, '2026-12-11T00:00:01.000Z')",
  ).run(`msg-${id}`, id, `run-${id}`, assistant);
  return id;
}

const titleOf = (id: string): string => (db.prepare('SELECT title FROM thread WHERE id = ?').get(id) as { title: string }).title;

/** An engine that streams one delta and then waits for `open()` before its `result`. */
class GatedEngine implements EngineAdapter {
  readonly id = 'gated';
  #open: () => void = () => undefined;
  readonly #gate = new Promise<void>((r) => (this.#open = r));
  sawDelta = false;
  constructor(private readonly ending: 'completed' | 'cancelled' | 'error' = 'completed') {}
  open(): void {
    this.#open();
  }
  detect() {
    return Promise.resolve({ state: 'ready' as const });
  }
  send() {
    return Promise.resolve();
  }
  async *start(request: EngineRunRequest): AsyncGenerator<EngineEvent> {
    yield { type: 'text_delta', runId: request.runId, seq: 0, text: 'Hello there.' };
    this.sawDelta = true;
    await this.#gate;
    if (this.ending === 'error') {
      yield { type: 'error', runId: request.runId, seq: 1, code: 'RATE_LIMITED', message: 'x', retryable: true };
    } else {
      yield { type: 'result', runId: request.runId, seq: 1, status: this.ending };
    }
  }
}

const tick = () => new Promise((r) => setTimeout(r, 10));

describe('BackgroundQueue: when jobs run', () => {
  it('never starts a title job before the run reports its result', async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg);
    const fg = new GatedEngine();
    const orch = new Orchestrator({ db, threads, engine: fg, onEvent: () => undefined, background: queue });
    const threadId = threads.create({ title: 'Launch plan for the first release of the app' }).id;

    const run = orch.send({ threadId, text: 'Help me plan the launch of the first release' });
    await tick();
    expect(fg.sawDelta).toBe(true);
    expect(bg.requests).toHaveLength(0);

    fg.open();
    expect(await run.done).toBe('done');
    await queue.idle();
    expect(bg.requests).toHaveLength(1);
  });

  it.each(['cancelled', 'error'] as const)('starts no job after a %s run', async (ending) => {
    const bg = bgEngine();
    const queue = makeQueue(bg);
    const fg = new GatedEngine(ending);
    const orch = new Orchestrator({ db, threads, engine: fg, onEvent: () => undefined, background: queue });
    const threadId = threads.create({ title: 'x' }).id;
    const run = orch.send({ threadId, text: 'hi' });
    await tick();
    fg.open();
    await run.done;
    await queue.idle();
    expect(bg.requests).toHaveLength(0);
    expect(titleOf(threadId)).toBe('x');
  });

  it('starts no job when the user cancels the run', async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg);
    const orch = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined, background: queue });
    const threadId = threads.create({ title: 'x' }).id;
    const run = orch.send({ threadId, text: 'slow' });
    await tick();
    orch.cancel(run.runId);
    expect(await run.done).toBe('cancelled');
    await queue.idle();
    expect(bg.requests).toHaveLength(0);
  });

  it('starts no job after a failed run, even on a thread with one completed run', async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg);
    const threadId = seedThread('Hello', 'Hi', 'Hello');
    const fg = new GatedEngine('error');
    const orch = new Orchestrator({ db, threads, engine: fg, onEvent: () => undefined, background: queue });
    const run = orch.send({ threadId, text: 'again' });
    fg.open();
    expect(await run.done).toBe('error');
    await queue.idle();
    expect(bg.requests).toHaveLength(0);
  });

  it("holds queued jobs while the orchestrator's reply is in flight", async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg);
    const fg = new GatedEngine();
    const orch = new Orchestrator({ db, threads, engine: fg, onEvent: () => undefined, background: queue });
    const other = seedThread('Plan the launch', 'Sure.');
    const threadId = threads.create({ title: 'x' }).id;
    const run = orch.send({ threadId, text: 'hi' });
    queue.enqueueTitle(other);
    await tick();
    expect(bg.requests).toHaveLength(0);
    fg.open();
    await run.done;
    await queue.idle();
    expect(bg.requests.length).toBeGreaterThanOrEqual(1);
  });

  it('titles a thread only after its first completed run', async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg);
    const orch = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined, background: queue });
    const threadId = threads.create({ title: 'Hello' }).id;
    await orch.send({ threadId, text: 'plain' }).done;
    await queue.idle();
    await orch.send({ threadId, text: 'plain' }).done;
    await queue.idle();
    expect(bg.requests).toHaveLength(1);
  });

  it('holds jobs while any reply is in flight and starts them once none is', async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg);
    const release = queue.foreground();
    const a = seedThread('Plan the launch', 'Sure, here is a plan.');
    expect(queue.enqueueTitle(a)).toBe(true);
    await tick();
    expect(bg.requests).toHaveLength(0);
    expect(queue.pending).toBe(1);
    release();
    await queue.idle();
    expect(bg.requests).toHaveLength(1);
  });

  it('runs one job at a time', async () => {
    let live = 0;
    let peak = 0;
    const inner = new FakeEngine({ scripts: { plain: [delay(15), ...titleScript('Title')] } });
    const engine: EngineAdapter = {
      id: 'fake',
      detect: () => inner.detect(),
      send: () => Promise.resolve(),
      async *start(request, signal) {
        live += 1;
        peak = Math.max(peak, live);
        try {
          yield* inner.start(request, signal);
        } finally {
          live -= 1;
        }
      },
    };
    const queue = makeQueue(engine);
    for (let i = 0; i < 3; i += 1) queue.enqueueTitle(seedThread(`Question ${i}`, 'Answer'));
    await queue.idle();
    expect(peak).toBe(1);
  });
});

describe('BackgroundQueue: the title job', () => {
  it('asks a separate one-shot session, not the thread, with no history', async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg);
    const threadId = seedThread('Help me plan the launch of version one', 'Sure, here is a short plan.');
    queue.enqueueTitle(threadId);
    await queue.idle();
    const [req] = bg.requests;
    expect(req?.threadId).not.toBe(threadId);
    expect(req?.history ?? []).toEqual([]);
    expect(req?.prompt).toContain('Help me plan the launch of version one');
    expect(req?.instructions).toContain("in the language of the user's message");
  });

  it("titles a goal's chat by the sentence of the person", async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg);
    queue.enqueueTitle(seedThread(planPrompt('Put Northlight online', []), 'Two steps.\n\n```majarra-plan\n[]\n```', 'x'));
    await queue.idle();
    expect(bg.requests[0]?.prompt).toBe('Write a title for this conversation.\n\nUser: Put Northlight online\n\nAssistant: Two steps.');
  });

  it('stores the title on the thread and reports it, keeping the thread order', async () => {
    const queue = makeQueue(bgEngine());
    const threadId = seedThread('Help me plan the launch of version one', 'Sure.');
    const before = db.prepare('SELECT updated_at FROM thread WHERE id = ?').get(threadId);
    queue.enqueueTitle(threadId);
    await queue.idle();
    expect(titleOf(threadId)).toBe('Launch plan for version one');
    expect(titles).toEqual([{ threadId, title: 'Launch plan for version one' }]);
    expect(db.prepare('SELECT updated_at FROM thread WHERE id = ?').get(threadId)).toEqual(before);
  });

  it('keeps the title plain text: one line, no quotes or markdown, at most 6 words', async () => {
    const queue = makeQueue(bgEngine(titleScript('**"One two three four five six seven."**\nSecond line')));
    const threadId = seedThread('Count to seven', 'One two three…');
    queue.enqueueTitle(threadId);
    await queue.idle();
    expect(titleOf(threadId)).toBe('One two three four five six');
  });

  it('leaves the title alone when the model returns nothing usable', async () => {
    const queue = makeQueue(bgEngine(titleScript('  "" ')));
    const threadId = seedThread('Hello', 'Hi', 'Hello');
    queue.enqueueTitle(threadId);
    await queue.idle();
    expect(titleOf(threadId)).toBe('Hello');
    expect(titles).toEqual([]);
  });

  it('does not overwrite a title that changed while the job waited', async () => {
    const queue = makeQueue(bgEngine());
    const release = queue.foreground();
    const threadId = seedThread('Hello', 'Hi', 'Hello');
    queue.enqueueTitle(threadId);
    db.prepare("UPDATE thread SET title = 'Renamed by me' WHERE id = ?").run(threadId);
    release();
    await queue.idle();
    expect(titleOf(threadId)).toBe('Renamed by me');
    expect(titles).toEqual([]);
  });
});

describe('BackgroundQueue: ledger and budget', () => {
  interface UsageRow {
    run_id: string | null;
    engine: string;
    model: string | null;
    purpose: string;
    input_tokens: number;
    output_tokens: number;
    cost_usd: number | null;
  }
  const usage = (): UsageRow[] =>
    db
      .prepare('SELECT run_id, engine, model, purpose, input_tokens, output_tokens, cost_usd FROM usage_event')
      .all() as unknown as UsageRow[];

  it('records job usage with purpose=background', async () => {
    const queue = makeQueue(bgEngine());
    queue.enqueueTitle(seedThread('Hello there', 'Hi'));
    await queue.idle();
    expect(usage()).toEqual([
      {
        run_id: null,
        engine: 'fake',
        model: 'haiku',
        purpose: 'background',
        input_tokens: 120,
        output_tokens: 8,
        cost_usd: 0.001,
      },
    ]);
  });

  it('tells the ledger after each usage row it wrote (P1-B5), and a throwing hook changes nothing', async () => {
    let told = 0;
    const queue = makeQueue(bgEngine(), {
      onUsage: () => {
        told += 1;
        expect(usage()).toHaveLength(told);
        throw new Error('ledger down');
      },
    });
    const id = seedThread('Hello there', 'Hi');
    queue.enqueueTitle(id);
    await queue.idle();
    expect(told).toBe(1);
    expect(titles).toHaveLength(1);
  });

  it('keeps reply usage as purpose=foreground', async () => {
    const orch = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined });
    const threadId = threads.create({ title: 'x' }).id;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(usage().map((u) => u.purpose)).toEqual(['foreground']);
  });

  it('has a small default daily cap', () => {
    expect(BACKGROUND_DAILY_CAP_USD).toBeGreaterThan(0);
    expect(BACKGROUND_DAILY_CAP_USD).toBeLessThanOrEqual(0.1);
  });

  const spend = (cost: number, at: Date, purpose = 'background'): void => {
    db.prepare(
      "INSERT INTO usage_event (id, engine, source, cost_usd, created_at, purpose) VALUES (?, 'fake', 'result', ?, ?, ?)",
    ).run(`u-${Math.random()}`, cost, at.toISOString(), purpose);
  };

  it("skips jobs, without queueing them, once today's background spend reaches the cap", async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg, { dailyCapUsd: 0.05 });
    spend(0.03, new Date(2026, 11, 11, 9, 0));
    spend(0.02, new Date(2026, 11, 11, 10, 0));
    const threadId = seedThread('Hello', 'Hi', 'Hello');
    queue.enqueueTitle(threadId);
    await queue.idle();
    expect(bg.requests).toHaveLength(0);
    expect(queue.pending).toBe(0);
    expect(titleOf(threadId)).toBe('Hello');
    expect(logs).toContainEqual({ event: 'background-job-skipped', kind: 'title', reason: 'daily-cap' });
  });

  it('skips queued jobs when the cap is reached while they wait', async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg, { dailyCapUsd: 0.05 });
    const release = queue.foreground();
    queue.enqueueTitle(seedThread('A', 'a'));
    queue.enqueueTitle(seedThread('B', 'b'));
    spend(0.05, new Date(2026, 11, 11, 14, 0));
    release();
    await queue.idle();
    expect(bg.requests).toHaveLength(0);
    expect(queue.pending).toBe(0);
  });

  it("counts only today's background spend toward the cap", async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg, { dailyCapUsd: 0.05 });
    spend(1, new Date(2026, 11, 10, 23, 0));
    spend(1, new Date(2026, 11, 11, 9, 0), 'foreground');
    queue.enqueueTitle(seedThread('Hello', 'Hi'));
    await queue.idle();
    expect(bg.requests).toHaveLength(1);
  });
});

describe('BackgroundQueue: bounds, failures and shutdown', () => {
  it('keeps one title job per thread', () => {
    const queue = makeQueue(bgEngine());
    queue.foreground();
    const id = seedThread('Hello', 'Hi');
    queue.enqueueTitle(id);
    queue.enqueueTitle(id);
    expect(queue.pending).toBe(1);
  });

  it('drops the oldest job once the queue is full', async () => {
    const bg = bgEngine();
    const queue = makeQueue(bg, { maxQueued: 3 });
    const release = queue.foreground();
    const ids = [0, 1, 2, 3, 4].map((i) => seedThread(`Question ${i}`, 'Answer'));
    for (const id of ids) queue.enqueueTitle(id);
    expect(queue.pending).toBe(3);
    release();
    await queue.idle();
    expect(bg.requests.map((r) => r.prompt.match(/Question \d/)?.[0])).toEqual([
      'Question 2',
      'Question 3',
      'Question 4',
    ]);
  });

  it('logs a failed job without engine text, never surfaces it, and runs the next one', async () => {
    const failing: FakeScript = [
      emit({ type: 'text_delta', text: 'SECRET-ENGINE-TEXT' }),
      emit({ type: 'error', code: 'RATE_LIMITED', message: 'SECRET-ENGINE-TEXT', retryable: true }),
    ];
    const engine = new RecordingEngine(
      new FakeEngine({ scripts: { plain: titleScript('Second title'), 'fail-me': failing } }),
    );
    const queue = makeQueue(engine);
    const release = queue.foreground();
    const a = seedThread('First', 'x', 'First');
    const b = seedThread('Second', 'y');
    queue.enqueueTitle(a);
    queue.enqueueTitle(b);
    // Route the first job to the failing script.
    const start = engine.start.bind(engine);
    let first = true;
    engine.start = (req, signal) => {
      const r = first ? { ...req, prompt: 'fail-me' } : req;
      first = false;
      return start(r, signal);
    };
    release();
    await queue.idle();
    expect(titleOf(a)).toBe('First');
    expect(titleOf(b)).toBe('Second title');
    expect(titles).toEqual([{ threadId: b, title: 'Second title' }]);
    expect(logs).toContainEqual({ event: 'background-job-failed', kind: 'title', reason: 'RATE_LIMITED' });
    expect(JSON.stringify(logs)).not.toContain('SECRET');
    expect(JSON.stringify(logs)).not.toContain('First');
  });

  it('survives an engine that throws', async () => {
    const engine: EngineAdapter = {
      id: 'broken',
      detect: () => Promise.resolve({ state: 'ready' }),
      send: () => Promise.resolve(),
      start: () => {
        throw new Error('C:\\Users\\someone\\secret path');
      },
    };
    const queue = makeQueue(engine);
    queue.enqueueTitle(seedThread('Hello', 'Hi', 'Hello'));
    await queue.idle();
    expect(logs).toContainEqual({ event: 'background-job-failed', kind: 'title', reason: 'exception' });
    expect(JSON.stringify(logs)).not.toContain('someone');
  });

  it('does nothing without an engine', async () => {
    const queue = makeQueue(null);
    expect(queue.enqueueTitle(seedThread('Hello', 'Hi'))).toBe(false);
    await queue.idle();
    expect(queue.pending).toBe(0);
  });

  it('closeAll cancels the running job, drops the queued ones and refuses new ones', async () => {
    const slow: FakeScript = [...Array.from({ length: 50 }, () => [delay(20), emit({ type: 'text_delta', text: 'w ' })]).flat()];
    const bg = bgEngine(slow);
    const queue = makeQueue(bg);
    const ids = [0, 1, 2].map((i) => seedThread(`Q${i}`, 'A', `T${i}`));
    for (const id of ids) queue.enqueueTitle(id);
    await tick();
    expect(bg.requests).toHaveLength(1);
    expect(queue.pending).toBe(2);

    const started = performance.now();
    await queue.closeAll();
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(bg.signals[0]?.aborted).toBe(true);
    expect(queue.pending).toBe(0);
    expect(queue.enqueueTitle(seedThread('Late', 'A'))).toBe(false);
    await tick();
    expect(bg.requests).toHaveLength(1);
    expect(ids.map(titleOf)).toEqual(['T0', 'T1', 'T2']);
    expect(titles).toEqual([]);
  });

  it('stopAll (kill switch, P1-B7) cancels the running job and drops the queued ones, but stays open', async () => {
    const slow: FakeScript = [...Array.from({ length: 50 }, () => [delay(20), emit({ type: 'text_delta', text: 'w ' })]).flat()];
    const bg = bgEngine(slow);
    const queue = makeQueue(bg);
    const ids = [0, 1, 2].map((i) => seedThread(`Q${i}`, 'A', `T${i}`));
    for (const id of ids) queue.enqueueTitle(id);
    await tick();
    expect(bg.requests).toHaveLength(1);

    const started = performance.now();
    await queue.stopAll();
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(bg.signals[0]?.aborted).toBe(true);
    expect(queue.pending).toBe(0);
    await tick();
    expect(bg.requests).toHaveLength(1);
    expect(ids.map(titleOf)).toEqual(['T0', 'T1', 'T2']);
    // A cancelled job is not a failure worth logging.
    expect(logs).toEqual([]);

    // Not closed: the next completed run still gets its title.
    const late = seedThread('Late', 'A', 'Late');
    expect(queue.enqueueTitle(late)).toBe(true);
    await tick();
    expect(bg.requests).toHaveLength(2);
  });

  it("the orchestrator's abortAll (kill switch, quit) closes the queue", async () => {
    const slow: FakeScript = [...Array.from({ length: 50 }, () => [delay(20), emit({ type: 'text_delta', text: 'w ' })]).flat()];
    const bg = bgEngine(slow);
    const queue = makeQueue(bg);
    const orch = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined, background: queue });
    queue.enqueueTitle(seedThread('Q', 'A'));
    await tick();
    orch.abortAll();
    await queue.idle();
    expect(bg.signals[0]?.aborted).toBe(true);
    expect(queue.enqueueTitle(seedThread('Late', 'A'))).toBe(false);
  });
});

describe('BackgroundQueue: reply latency', () => {
  /** Wall time of one reply from send to its settled row, with the timed FakeEngine script. */
  async function replyMs(background?: BackgroundQueue): Promise<number> {
    const orch = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine(),
      onEvent: () => undefined,
      ...(background && { background }),
    });
    const threadId = threads.create({ title: 'latency' }).id;
    const t0 = performance.now();
    const run = orch.send({ threadId, text: 'timed' });
    expect(await run.done).toBe('done');
    return performance.now() - t0;
  }

  it('is unchanged with the queue full and a job running', async () => {
    const baseline: number[] = [];
    for (let i = 0; i < 3; i += 1) baseline.push(await replyMs());

    const slow: FakeScript = [...Array.from({ length: 100 }, () => [delay(10), emit({ type: 'text_delta', text: 'w ' })]).flat()];
    const bg = bgEngine(slow);
    const queue = makeQueue(bg, { maxQueued: 4 });
    for (let i = 0; i < 6; i += 1) queue.enqueueTitle(seedThread(`Q${i}`, 'A'));
    await tick();
    expect(bg.requests).toHaveLength(1);
    expect(queue.pending).toBe(4);

    const loaded: number[] = [];
    for (let i = 0; i < 3; i += 1) loaded.push(await replyMs(queue));
    // No queued job started while the replies ran.
    expect(bg.requests).toHaveLength(1);
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[1] ?? 0;
    // The failure this guards is a reply waiting on the job, which runs ~1 s here. Timers tick
    // every ~15.6 ms on Windows, so a tighter bound only measures timer noise (29.7 ms seen on CI).
    expect(median(loaded) - median(baseline)).toBeLessThan(100);
  });
});

describe('BackgroundQueue: ask (P12-B10)', () => {
  const request = { prompt: 'Describe: a bot that books my dentist', instructions: 'Answer in JSON.', maxOutputChars: 12 };

  it('answers at once on its own one-shot session, with usage as background work', async () => {
    const bg = bgEngine(titleScript('{"name":"Dentist helper"}'));
    const queue = makeQueue(bg);
    await expect(queue.ask(request)).resolves.toBe('{"name":"Den');
    expect(bg.requests).toHaveLength(1);
    expect(bg.requests[0]?.threadId).toMatch(/^background-/);
    expect(bg.requests[0]?.instructions).toBe('Answer in JSON.');
    const rows = db.prepare('SELECT purpose FROM usage_event').all() as { purpose: string }[];
    expect(rows).toEqual([{ purpose: 'background' }]);
  });

  it('is null without an engine, over the daily cap, after closeAll, or when the engine fails', async () => {
    await expect(makeQueue(null).ask(request)).resolves.toBeNull();

    const capped = makeQueue(bgEngine(), { dailyCapUsd: 0.01 });
    db.prepare(
      "INSERT INTO usage_event (id, engine, source, cost_usd, created_at, purpose) VALUES ('u-cap', 'fake', 'result', 0.02, ?, 'background')",
    ).run(NOW.toISOString());
    await expect(capped.ask(request)).resolves.toBeNull();

    const closed = makeQueue(bgEngine());
    await closed.closeAll();
    await expect(closed.ask(request)).resolves.toBeNull();

    const gate = new GatedEngine('error');
    const answer = makeQueue(gate).ask(request);
    gate.open();
    await expect(answer).resolves.toBeNull();
    expect(logs).toContainEqual({ event: 'background-job-failed', kind: 'ask', reason: 'RATE_LIMITED' });
  });

  it("stops with the caller's signal and with closeAll", async () => {
    const slow: FakeScript = [...Array.from({ length: 50 }, () => [delay(20), emit({ type: 'text_delta', text: 'w ' })]).flat()];
    const bg = bgEngine(slow);
    const queue = makeQueue(bg);
    const caller = new AbortController();
    const first = queue.ask(request, caller.signal);
    await tick();
    caller.abort();
    await expect(first).resolves.toBeNull();
    expect(bg.signals[0]?.aborted).toBe(true);

    const second = queue.ask(request);
    await tick();
    await queue.closeAll();
    await expect(second).resolves.toBeNull();
    expect(bg.signals[1]?.aborted).toBe(true);
  });
});
