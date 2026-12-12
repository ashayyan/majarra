/**
 * P1-B7 kill switch: Orchestrator.stopAll ends every live run as cancelled, kills every engine
 * process tree (warm, prewarmed, mid-turn) within 1 s (AC4) and drops background jobs, without
 * closing anything for good. cancelThread cancels one thread's live turn only.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, RunEventPayload } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BackgroundScheduler } from '../../src/background/background-queue.js';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { closeReplayAdapters, replayAdapter } from '../claude/replay.js';

let db: DatabaseSync;
let threads: ThreadStore;
let pushed: RunEventPayload[];
let dir: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  pushed = [];
  dir = mkdtempSync(join(tmpdir(), 'majarra-stop-'));
});
afterEach(async () => {
  await closeReplayAdapters();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const make = (engine: EngineAdapter, extra: Partial<OrchestratorOptions> = {}): Orchestrator =>
  new Orchestrator({ db, threads, engine, onEvent: (p) => pushed.push(p), ...extra });

const newThread = (title = 't'): string => threads.create({ title }).id;

/**
 * True while the process exists. A killed orphan can stay a zombie where PID 1 does not reap
 * (some sandboxes): a zombie runs nothing and holds nothing, so it counts as gone.
 */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (process.platform !== 'linux') return true;
  try {
    return readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').charAt(0) !== 'Z';
  } catch {
    return false;
  }
};

async function waitFor(check: () => boolean, ms = 5_000): Promise<void> {
  const until = performance.now() + ms;
  while (!check()) {
    if (performance.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function waitGone(pids: readonly number[], ms: number): Promise<boolean> {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    if (pids.every((p) => !alive(p))) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return pids.every((p) => !alive(p));
}

const eventsOf = (runId: string): EngineEvent[] => pushed.map((p) => p.event).filter((e) => e.runId === runId);
const statusOf = (runId: string): unknown =>
  (db.prepare('SELECT status FROM run WHERE id = ?').get(runId) as { status: string } | undefined)?.status;

const pidsStarted = (log: string): number[] =>
  existsSync(log)
    ? readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => (JSON.parse(l) as { pid: number }).pid)
    : [];

/**
 * Two replay adapters behind one engine, the way main multiplexes Claude adapters: the stuck
 * thread's CLI gets its own pidfile (every replay process writes its pid there on start, so a
 * shared file would race), and every process logs its pid to the shared argv log.
 */
function routedEngine(stuckThread: string, argvLog: string, pidfile: string): EngineAdapter {
  const stuck = replayAdapter({ env: { MAJARRA_REPLAY_ARGV_LOG: argvLog, MAJARRA_REPLAY_PIDFILE: pidfile } });
  const rest = replayAdapter({ env: { MAJARRA_REPLAY_ARGV_LOG: argvLog } });
  const pick = (threadId: string) => (threadId === stuckThread ? stuck : rest);
  return {
    id: 'claude',
    detect: () => rest.detect(),
    start: (request, signal) => pick(request.threadId).start(request, signal),
    send: (runId, input) => rest.send(runId, input),
    prewarm: (request) => pick(request.threadId).prewarm(request),
    closeAll: async () => {
      await Promise.all([stuck.closeAll(), rest.closeAll()]);
    },
  };
}

describe('Orchestrator.stopAll (P1-B7 kill switch)', () => {
  it('ends every live Claude run as cancelled and kills every process tree within 1000 ms (AC4)', async () => {
    const argvLog = join(dir, 'argv.log');
    const pidfile = join(dir, 'pids');
    const [stuckThread, slowThread, warmThread] = [newThread('a'), newThread('b'), newThread('c')];
    const orch = make(routedEngine(stuckThread, argvLog, pidfile));

    // A prewarmed process with no turn, a turn that ignores interrupt and has a grandchild, and a normal turn.
    await expect(orch.prewarm(warmThread)).resolves.toBe(true);
    const stuck = orch.send({ threadId: stuckThread, text: 'stuck' });
    const slow = orch.send({ threadId: slowThread, text: 'slow' });
    await waitFor(() => existsSync(pidfile) && readFileSync(pidfile, 'utf8').includes(' '));
    await waitFor(() => eventsOf(slow.runId).some((e) => e.type === 'text_delta'));
    await waitFor(() => pidsStarted(argvLog).length === 3);
    const grandchild = Number(readFileSync(pidfile, 'utf8').split(' ')[1]);
    const pids = [...pidsStarted(argvLog), grandchild];
    expect(pids.every(alive)).toBe(true);

    const t0 = performance.now();
    await expect(orch.stopAll()).resolves.toEqual({ stopped: 2 });
    expect(await waitGone(pids, Math.max(0, 1_000 - (performance.now() - t0)))).toBe(true);

    await expect(stuck.done).resolves.toBe('cancelled');
    await expect(slow.done).resolves.toBe('cancelled');
    for (const run of [stuck, slow]) {
      expect(eventsOf(run.runId).at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
      expect(statusOf(run.runId)).toBe('cancelled');
    }
  });

  it('closes nothing for good: the next message after a stop gets a reply', async () => {
    const orch = make(replayAdapter());
    const threadId = newThread();
    const slow = orch.send({ threadId, text: 'slow' });
    await waitFor(() => eventsOf(slow.runId).some((e) => e.type === 'text_delta'));
    await orch.stopAll();
    await expect(slow.done).resolves.toBe('cancelled');

    await expect(orch.send({ threadId, text: 'plain' }).done).resolves.toBe('done');
  });

  it('with nothing running it still closes warm processes and background jobs, and stops 0', async () => {
    const calls: string[] = [];
    const engine = new FakeEngine();
    const closing: EngineAdapter = {
      id: engine.id,
      detect: () => engine.detect(),
      send: (runId, input) => engine.send(runId, input),
      start: (request: EngineRunRequest, signal: AbortSignal) => engine.start(request, signal),
      closeAll: async () => void calls.push('engine'),
    };
    const background: BackgroundScheduler = {
      foreground: () => () => undefined,
      runCompleted: () => undefined,
      closeAll: async () => void calls.push('background.closeAll'),
      stopAll: async () => void calls.push('background.stopAll'),
    };
    await expect(make(closing, { background }).stopAll()).resolves.toEqual({ stopped: 0 });
    expect(calls.sort()).toEqual(['background.stopAll', 'engine']);
  });

  it('never rejects, even when the engine and the background queue fail to close', async () => {
    const engine = new FakeEngine();
    const failing: EngineAdapter = {
      id: engine.id,
      detect: () => engine.detect(),
      send: (runId, input) => engine.send(runId, input),
      start: (request: EngineRunRequest, signal: AbortSignal) => engine.start(request, signal),
      closeAll: () => {
        throw new Error('boom');
      },
    };
    const background: BackgroundScheduler = {
      foreground: () => () => undefined,
      runCompleted: () => undefined,
      closeAll: () => Promise.reject(new Error('boom')),
      stopAll: () => Promise.reject(new Error('boom')),
    };
    const orch = make(failing, { background });
    const run = orch.send({ threadId: newThread(), text: 'slow' });
    await expect(orch.stopAll()).resolves.toEqual({ stopped: 1 });
    await expect(run.done).resolves.toBe('cancelled');
  });

  it('ends FakeEngine runs as cancelled events for the renderer', async () => {
    const orch = make(new FakeEngine());
    const runs = [newThread('a'), newThread('b')].map((threadId) => orch.send({ threadId, text: 'slow' }));
    await expect(orch.stopAll()).resolves.toEqual({ stopped: 2 });
    for (const run of runs) {
      expect(eventsOf(run.runId).at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
      expect(statusOf(run.runId)).toBe('cancelled');
    }
  });
});

describe('Orchestrator.busyThreadCount (P5-B6 tray)', () => {
  it('counts the threads with a reply in progress', async () => {
    const orch = make(new FakeEngine());
    expect(orch.busyThreadCount).toBe(0);
    const runs = [newThread('a'), newThread('b')].map((threadId) => orch.send({ threadId, text: 'slow' }));
    expect(orch.busyThreadCount).toBe(2);
    await orch.stopAll();
    await Promise.all(runs.map((r) => r.done));
    expect(orch.busyThreadCount).toBe(0);
  });
});

describe('Orchestrator.cancelThread (P1-B7 run.cancel)', () => {
  it("cancels only that thread's live run", async () => {
    const orch = make(new FakeEngine());
    const [a, b] = [newThread('a'), newThread('b')];
    const runA = orch.send({ threadId: a, text: 'slow' });
    const runB = orch.send({ threadId: b, text: 'plain' });
    expect(orch.cancelThread(a)).toBe(true);
    await expect(runA.done).resolves.toBe('cancelled');
    await expect(runB.done).resolves.toBe('done');
  });

  it('is false for a thread with no live run, or one already cancelling', async () => {
    const orch = make(new FakeEngine());
    const threadId = newThread();
    expect(orch.cancelThread(threadId)).toBe(false);
    const run = orch.send({ threadId, text: 'slow' });
    expect(orch.cancelThread(threadId)).toBe(true);
    expect(orch.cancelThread(threadId)).toBe(false);
    await run.done;
    expect(orch.cancelThread(threadId)).toBe(false);
  });

  it('interrupts a warm Claude turn and leaves the process for the next turn', async () => {
    const argvLog = join(dir, 'argv.log');
    const orch = make(replayAdapter({ env: { MAJARRA_REPLAY_ARGV_LOG: argvLog } }));
    const threadId = newThread();
    const slow = orch.send({ threadId, text: 'slow' });
    await waitFor(() => eventsOf(slow.runId).some((e) => e.type === 'text_delta'));
    expect(orch.cancelThread(threadId)).toBe(true);
    await expect(slow.done).resolves.toBe('cancelled');
    await expect(orch.send({ threadId, text: 'plain' }).done).resolves.toBe('done');
    expect(pidsStarted(argvLog)).toHaveLength(1);
  });
});
