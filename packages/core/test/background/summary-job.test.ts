/**
 * P2-B4: the running summary is a background job (P1.5-B6): queued only after a run's
 * `result: completed`, never after a cancelled or failed run, never while a reply is in
 * flight, on the cheap engine, with its usage on the background budget line.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, EngineEventBody } from '@majarra/shared';
import { BackgroundQueue, type BackgroundLogEntry } from '../../src/background/background-queue.js';
import { ContextBudgeter } from '../../src/context/context-budgeter.js';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { FIXTURE_IDS, FIXTURE_MESSAGES } from '../context/fixture.js';

const NOW = new Date(2026, 11, 11, 15, 0, 0);
const CAP = 4000;

let db: DatabaseSync;
let threads: ThreadStore;
let logs: BackgroundLogEntry[];
const queues: BackgroundQueue[] = [];
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  logs = [];
});
afterEach(async () => {
  await Promise.all(queues.splice(0).map((q) => q.closeAll()));
  db.close();
});

class RecordingEngine implements EngineAdapter {
  readonly requests: EngineRunRequest[] = [];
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
    return this.inner.start(request, signal);
  }
}

/** Streams one delta, then waits for `open()` before ending as told. */
class GatedEngine implements EngineAdapter {
  readonly id = 'gated';
  #open: () => void = () => undefined;
  readonly #gate = new Promise<void>((r) => (this.#open = r));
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
    yield { type: 'text_delta', runId: request.runId, seq: 0, text: 'Sure.' };
    await this.#gate;
    if (this.ending === 'error') {
      yield { type: 'error', runId: request.runId, seq: 1, code: 'RATE_LIMITED', message: 'x', retryable: true };
    } else {
      yield { type: 'result', runId: request.runId, seq: 1, status: this.ending };
    }
  }
}

const emit = (event: EngineEventBody) => ({ kind: 'emit', event }) as const;
const summaryScript = (text = 'SUMMARY:\nDebugging the crash.\nDECISIONS:\n- Keep SQLite'): FakeScript => [
  emit({ type: 'text_delta', text }),
  emit({ type: 'usage', inputTokens: 3000, outputTokens: 120, costUsd: 0.003 }),
  emit({ type: 'result', status: 'completed' }),
];
const bgEngine = (script: FakeScript = summaryScript()) =>
  new RecordingEngine(new FakeEngine({ scripts: { plain: script } }));

function setup(bg: EngineAdapter | null, fg: EngineAdapter, dailyCapUsd?: number) {
  const budgeter = new ContextBudgeter({ db, capTokens: CAP });
  const queue = new BackgroundQueue({
    db,
    engine: bg,
    model: 'haiku',
    now: () => NOW,
    log: (e) => logs.push(e),
    summaries: budgeter,
    ...(dailyCapUsd !== undefined && { dailyCapUsd }),
  });
  queues.push(queue);
  const orch = new Orchestrator({ db, threads, engine: fg, onEvent: () => undefined, background: queue });
  return { budgeter, queue, orch };
}

/** A thread with a long stored history and one completed run already (so no title job). */
function longThread(messages = 60): string {
  const id = threads.create({ title: 'Long thread' }).id;
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'fake', 'done', ?)").run(
    `seed-${id}`,
    id,
    NOW.toISOString(),
  );
  const insert = db.prepare('INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)');
  const all = [
    ...FIXTURE_MESSAGES,
    ...Array.from({ length: messages }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      text: `message ${i} ${'some words to fill the history '.repeat(12)}`,
    })),
  ];
  all.forEach((m, i) => insert.run(`${id}-m${String(i).padStart(3, '0')}`, id, m.role, m.text, NOW.toISOString()));
  return id;
}

const tick = () => new Promise((r) => setTimeout(r, 10));
const backgroundRows = () =>
  db.prepare("SELECT input_tokens, cost_usd, run_id FROM usage_event WHERE purpose = 'background'").all();

describe('summary job (P2-B4 via P1.5-B6)', () => {
  it('runs only after the run reports its result, then stores the summary and its exact index', async () => {
    const bg = bgEngine();
    const fg = new GatedEngine();
    const { budgeter, queue, orch } = setup(bg, fg);
    const threadId = longThread();
    const run = orch.send({ threadId, text: 'what was the error again?' });
    await tick();
    expect(bg.requests).toHaveLength(0);
    fg.open();
    expect(await run.done).toBe('done');
    await queue.idle();
    expect(bg.requests).toHaveLength(1);
    // Its own one-shot session, never the thread's warm process.
    expect(bg.requests[0]?.threadId).not.toBe(threadId);
    const summary = budgeter.summaryOf(threadId);
    expect(summary?.text).toBe('Debugging the crash.');
    for (const id of FIXTURE_IDS) expect(summary?.index.ids).toContain(id);
  });

  it('records the job usage as purpose=background', async () => {
    const bg = bgEngine();
    const fg = new GatedEngine();
    const { queue, orch } = setup(bg, fg);
    const run = orch.send({ threadId: longThread(), text: 'next' });
    fg.open();
    await run.done;
    await queue.idle();
    expect(backgroundRows()).toEqual([{ input_tokens: 3000, cost_usd: 0.003, run_id: null }]);
  });

  it.each(['cancelled', 'error'] as const)('queues no summary after a %s run', async (ending) => {
    const bg = bgEngine();
    const fg = new GatedEngine(ending);
    const { budgeter, queue, orch } = setup(bg, fg);
    const threadId = longThread();
    const run = orch.send({ threadId, text: 'next' });
    await tick();
    fg.open();
    await run.done;
    await queue.idle();
    expect(bg.requests).toHaveLength(0);
    expect(budgeter.summaryOf(threadId)).toBeNull();
  });

  it('queues no summary when the user cancels the run', async () => {
    const bg = bgEngine();
    const { budgeter, queue, orch } = setup(bg, new FakeEngine());
    const threadId = longThread();
    const run = orch.send({ threadId, text: 'slow' });
    await tick();
    orch.cancel(run.runId);
    expect(await run.done).toBe('cancelled');
    await queue.idle();
    expect(bg.requests).toHaveLength(0);
    expect(budgeter.summaryOf(threadId)).toBeNull();
  });

  it('queues nothing while the history is under the trigger', async () => {
    const bg = bgEngine();
    const fg = new GatedEngine();
    const { queue, orch } = setup(bg, fg);
    const threadId = longThread(0);
    const run = orch.send({ threadId, text: 'hi' });
    fg.open();
    await run.done;
    await queue.idle();
    expect(bg.requests).toHaveLength(0);
  });

  it('over the daily background cap: skipped, logged, nothing stored', async () => {
    const bg = bgEngine();
    const fg = new GatedEngine();
    const { budgeter, queue, orch } = setup(bg, fg, 0);
    const threadId = longThread();
    const run = orch.send({ threadId, text: 'next' });
    fg.open();
    await run.done;
    await queue.idle();
    expect(bg.requests).toHaveLength(0);
    expect(logs).toContainEqual({ event: 'background-job-skipped', kind: 'summary', reason: 'daily-cap' });
    expect(budgeter.summaryOf(threadId)).toBeNull();
  });

  it('a failing job is logged by code and leaves the thread on the truncation fallback', async () => {
    const bg = bgEngine([emit({ type: 'error', code: 'RATE_LIMITED', message: 'slow down', retryable: true })]);
    const fg = new GatedEngine();
    const { budgeter, queue, orch } = setup(bg, fg);
    const threadId = longThread();
    const run = orch.send({ threadId, text: 'next' });
    fg.open();
    await run.done;
    await queue.idle();
    expect(logs).toContainEqual({ event: 'background-job-failed', kind: 'summary', reason: 'RATE_LIMITED' });
    expect(budgeter.summaryOf(threadId)).toBeNull();
  });
});
