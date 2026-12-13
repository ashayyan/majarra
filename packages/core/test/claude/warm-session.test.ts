/**
 * P1.5-B1 / ADR 0001: one warm `claude` process per thread. Runs against the recorded fake CLI
 * (fixtures/claude/replay-claude.mjs), which stays alive across stream-json user messages and,
 * for `echo` prompts, replies with what it received: turn number, pid, earlier turns, input.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  IDLE_CLOSE_MS,
  MAX_WARM_SESSIONS,
  type ClaudeAdapter,
  type SessionClock,
} from '../../src/engines/claude/claude-adapter.js';
import { CANCEL_DEADLINE_MS, type HistoryTurn } from '../../src/engines/types.js';
import { collect, type CollectOptions } from '../contract/engine-contract.js';
import { replayAdapter } from './replay.js';

interface Echo {
  turn: number;
  pid: number;
  earlier: string[];
  input: string;
}

const textOf = (events: readonly EngineEvent[]): string =>
  events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');

function echoOf(events: readonly EngineEvent[]): Echo {
  expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  const text = textOf(events);
  expect(text.startsWith('ECHO')).toBe(true);
  return JSON.parse(text.slice('ECHO'.length)) as Echo;
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  // A killed orphan can stay a zombie where PID 1 does not reap (some sandboxes): it is dead.
  if (process.platform !== 'linux') return true;
  try {
    return readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').charAt(0) !== 'Z';
  } catch {
    return false;
  }
};

/** Our own child is gone only once Node reaped it (and so ran its `exit` handlers): no zombie pass. */
async function waitReaped(pid: number, ms: number): Promise<boolean> {
  const until = performance.now() + ms;
  const exists = (): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  while (exists() && performance.now() < until) await new Promise((r) => setTimeout(r, 20));
  // Let the `exit` handlers queued with the reap run before the next turn starts.
  await new Promise((r) => setImmediate(r));
  return !exists();
}

async function waitGone(pids: readonly number[], ms: number): Promise<boolean> {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    if (pids.every((p) => !alive(p))) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return pids.every((p) => !alive(p));
}

/** Manual clock for the idle timer and LRU order. */
class FakeClock implements SessionClock {
  t = 1_000;
  #timers: { at: number; fn: () => void }[] = [];
  now = (): number => this.t;
  setTimeout = (fn: () => void, ms: number): unknown => {
    const timer = { at: this.t + ms, fn };
    this.#timers.push(timer);
    return timer;
  };
  clearTimeout = (handle: unknown): void => {
    this.#timers = this.#timers.filter((t) => t !== handle);
  };
  advance(ms: number): void {
    this.t += ms;
    const due = this.#timers.filter((t) => t.at <= this.t).sort((a, b) => a.at - b.at);
    this.#timers = this.#timers.filter((t) => t.at > this.t);
    for (const t of due) t.fn();
  }
}

let dir = '';
let engines: ClaudeAdapter[] = [];
let clock: FakeClock;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'majarra-warm-'));
  engines = [];
  clock = new FakeClock();
});
afterEach(async () => {
  await Promise.all(engines.map((e) => e.closeAll()));
  rmSync(dir, { recursive: true, force: true });
});

const make = (env?: Record<string, string>): ClaudeAdapter => {
  const engine = replayAdapter({ clock, ...(env && { env }) });
  engines.push(engine);
  return engine;
};

const turn = (engine: ClaudeAdapter, threadId: string, prompt: string, opts: CollectOptions = {}): Promise<EngineEvent[]> =>
  collect(engine, prompt, { threadId, ...opts });

/** History as the orchestrator builds it: user text, then the assistant's reply text. */
const exchange = (prompt: string, events: readonly EngineEvent[]): HistoryTurn[] => [
  { role: 'user', text: prompt },
  { role: 'assistant', text: textOf(events) },
];

describe('ClaudeAdapter warm session per thread (P1.5-B1)', () => {
  it('the 2nd message goes to the same process, which already saw turn 1 (no recovery block)', async () => {
    const engine = make();
    const first = await turn(engine, 't1', 'echo one');
    const one = echoOf(first);
    expect(one).toMatchObject({ turn: 1, earlier: [], input: 'echo one' });

    const two = echoOf(await turn(engine, 't1', 'echo two', { history: exchange('echo one', first) }));
    expect(two.pid).toBe(one.pid);
    expect(two.turn).toBe(2);
    expect(two.earlier).toEqual(['echo one']);
    expect(two.input).toBe('echo two');
  });

  it('a turn ends at result while the process stays alive; closeAll ends it', async () => {
    const engine = make();
    const { pid } = echoOf(await turn(engine, 't1', 'echo one'));
    await new Promise((r) => setTimeout(r, 100));
    expect(alive(pid)).toBe(true);
    await engine.closeAll();
    expect(await waitGone([pid], CANCEL_DEADLINE_MS)).toBe(true);
  });

  it('each thread gets its own process', async () => {
    const engine = make();
    const a = echoOf(await turn(engine, 'ta', 'echo a'));
    const b = echoOf(await turn(engine, 'tb', 'echo b'));
    expect(a.pid).not.toBe(b.pid);
    expect(b).toMatchObject({ turn: 1, earlier: [] });
  });

  it('cancel interrupts the turn over stdin and leaves the process usable for the next turn', async () => {
    const engine = make();
    const { pid } = echoOf(await turn(engine, 't1', 'echo one'));
    let abortedAt = 0;
    const events = await turn(engine, 't1', 'slow', {
      onEvent: (e, run) => {
        if (e.type === 'text_delta' && abortedAt === 0) {
          abortedAt = performance.now();
          run.abort();
        }
      },
    });
    expect(performance.now() - abortedAt).toBeLessThan(CANCEL_DEADLINE_MS);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    expect(events.filter((e) => e.type === 'result' || e.type === 'error')).toHaveLength(1);

    const next = echoOf(await turn(engine, 't1', 'echo three'));
    expect(next.pid).toBe(pid);
    expect(next.turn).toBe(3);
  });

  it('cancel while an approval is pending denies it, interrupts, and keeps the process', async () => {
    const engine = make();
    const { pid } = echoOf(await turn(engine, 't1', 'echo one'));
    const events = await turn(engine, 't1', 'approval', {
      onEvent: (e, run) => {
        if (e.type === 'approval_request') run.abort();
      },
    });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    expect(echoOf(await turn(engine, 't1', 'echo again')).pid).toBe(pid);
  });

  it('approvals still work per turn on a warm process', async () => {
    const engine = make();
    const { pid } = echoOf(await turn(engine, 't1', 'echo one'));
    const runId = 'warm-approval';
    const events = await turn(engine, 't1', 'approval', {
      runId,
      onEvent: async (e) => {
        if (e.type === 'approval_request') {
          await engine.send(runId, { type: 'approval_decision', approvalId: e.approvalId, decision: 'approve' });
        }
      },
    });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    const three = echoOf(await turn(engine, 't1', 'echo three'));
    expect(three).toMatchObject({ pid, turn: 3 });
  });

  it('a second turn on a busy thread is rejected with BUSY; the running turn is unaffected', async () => {
    const engine = make();
    const controller = new AbortController();
    const run = engine.start({ runId: 'busy-1', threadId: 't1', prompt: 'slow' }, controller.signal);
    const iter = run[Symbol.asyncIterator]();
    await iter.next();
    await expect(turn(engine, 't1', 'echo two')).rejects.toMatchObject({ name: 'EngineInputError', code: 'BUSY' });
    controller.abort();
    const rest: EngineEvent[] = [];
    for (let r = await iter.next(); !r.done; r = await iter.next()) rest.push(r.value);
    expect(rest.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
  });

  it('a crash drops the session; the next message recovers with history in the injected block', async () => {
    const engine = make();
    const first = await turn(engine, 't1', 'echo one');
    const one = echoOf(first);
    const crashed = await turn(engine, 't1', 'crash');
    expect(crashed.at(-1)).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED', retryable: true });

    const history = [...exchange('echo one', first), { role: 'user' as const, text: 'crash' }];
    const three = echoOf(await turn(engine, 't1', 'echo three', { history }));
    expect(three.pid).not.toBe(one.pid);
    expect(three.turn).toBe(1);
    expect(three.input).toMatch(/^<conversation_so_far>\n/);
    expect(three.input).toContain('{"role":"user","text":"echo one"}');
    expect(three.input).toContain('{"role":"assistant","text":"ECHO');
    expect(three.input.endsWith('</conversation_so_far>\n\necho three')).toBe(true);
  });

  it(`closes an idle session after ${IDLE_CLOSE_MS / 60_000} minutes; the next turn recovers`, async () => {
    const engine = make();
    const first = await turn(engine, 't1', 'echo one');
    const { pid } = echoOf(first);

    clock.advance(IDLE_CLOSE_MS - 1);
    await new Promise((r) => setTimeout(r, 100));
    expect(alive(pid)).toBe(true);
    clock.advance(1);
    expect(await waitGone([pid], 3_000)).toBe(true);

    const two = echoOf(await turn(engine, 't1', 'echo two', { history: exchange('echo one', first) }));
    expect(two.pid).not.toBe(pid);
    expect(two.turn).toBe(1);
    expect(two.input).toContain('{"role":"user","text":"echo one"}');
  });

  it('a new turn resets the idle timer', async () => {
    const engine = make();
    const { pid } = echoOf(await turn(engine, 't1', 'echo one'));
    clock.advance(IDLE_CLOSE_MS - 1_000);
    echoOf(await turn(engine, 't1', 'echo two'));
    clock.advance(IDLE_CLOSE_MS - 1_000);
    expect(echoOf(await turn(engine, 't1', 'echo three')).pid).toBe(pid);
  });

  it('a changed config fingerprint closes the process and starts a new one with recovery', async () => {
    const engine = make();
    const first = await turn(engine, 't1', 'echo one', { instructions: 'role A' });
    const one = echoOf(first);
    const same = echoOf(await turn(engine, 't1', 'echo same', { instructions: 'role A' }));
    expect(same.pid).toBe(one.pid);

    const changed = echoOf(
      await turn(engine, 't1', 'echo two', { instructions: 'role B', history: exchange('echo one', first) }),
    );
    expect(changed.pid).not.toBe(one.pid);
    expect(changed.turn).toBe(1);
    expect(changed.input).toContain('{"role":"user","text":"echo one"}');
    expect(await waitGone([one.pid], 3_000)).toBe(true);
  });

  it('a fresh turn (P3-Q1: another engine answered since) leaves the warm process and starts over from history', async () => {
    const engine = make();
    const first = await turn(engine, 't1', 'echo one');
    const one = echoOf(first);
    const history: HistoryTurn[] = [
      ...exchange('echo one', first),
      { role: 'user', text: 'asked codex' },
      { role: 'assistant', text: 'codex answered' },
    ];
    const back = echoOf(await turn(engine, 't1', 'echo two', { history, fresh: true }));
    expect(back.pid).not.toBe(one.pid);
    expect(back.turn).toBe(1);
    expect(back.input).toContain('{"role":"user","text":"asked codex"}');
    expect(back.input).toContain('{"role":"assistant","text":"codex answered"}');
    expect(await waitGone([one.pid], 3_000)).toBe(true);
    // The new process is the warm one from here on.
    expect(echoOf(await turn(engine, 't1', 'echo three', { history })).pid).toBe(back.pid);
  });

  it('a fresh turn keeps a prewarmed process that has seen nothing of the thread yet', async () => {
    const engine = make();
    await expect(engine.prewarm({ threadId: 't1' })).resolves.toBe(true);
    const warmed = echoOf(await turn(engine, 't1', 'echo one', { history: [{ role: 'user', text: 'earlier' }], fresh: true }));
    expect(warmed.turn).toBe(1);
    expect(warmed.input).toContain('{"role":"user","text":"earlier"}');
    const again = echoOf(await turn(engine, 't1', 'echo two'));
    expect(again.pid).toBe(warmed.pid);
  });

  it(`opening session ${MAX_WARM_SESSIONS + 1} closes the least recently used idle one`, async () => {
    const engine = make();
    const pids = new Map<string, number>();
    for (const t of ['t1', 't2', 't3', 't4']) {
      pids.set(t, echoOf(await turn(engine, t, `echo ${t}`)).pid);
      clock.advance(1_000);
    }
    // Touch t1 again: t2 is now the least recently used.
    echoOf(await turn(engine, 't1', 'echo t1 again'));
    clock.advance(1_000);
    const fifth = echoOf(await turn(engine, 't5', 'echo t5'));
    expect(await waitGone([pids.get('t2') as number], 3_000)).toBe(true);
    for (const t of ['t1', 't3', 't4']) expect(alive(pids.get(t) as number)).toBe(true);
    expect(alive(fifth.pid)).toBe(true);
    expect(echoOf(await turn(engine, 't2', 'echo back')).turn).toBe(1);
  });

  it('never evicts a session whose turn is running', async () => {
    const engine = make();
    const controller = new AbortController();
    const run = engine.start({ runId: 'busy-oldest', threadId: 'busy', prompt: 'slow' }, controller.signal);
    const iter = run[Symbol.asyncIterator]();
    await iter.next();
    clock.advance(1_000);
    const pids: number[] = [];
    for (const t of ['t2', 't3', 't4']) {
      pids.push(echoOf(await turn(engine, t, `echo ${t}`)).pid);
      clock.advance(1_000);
    }
    echoOf(await turn(engine, 't5', 'echo t5'));
    expect(await waitGone([pids[0] as number], 3_000)).toBe(true);

    const rest: EngineEvent[] = [];
    for (let r = await iter.next(); !r.done; r = await iter.next()) rest.push(r.value);
    expect(rest.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('closeAll ends a running turn as cancelled and kills every process', async () => {
    const engine = make();
    const idle = echoOf(await turn(engine, 'idle', 'echo idle'));
    let closing = false;
    const events = await turn(engine, 'busy', 'slow', {
      onEvent: (e) => {
        if (e.type === 'text_delta' && !closing) {
          closing = true;
          void engine.closeAll();
        }
      },
    });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    expect(await waitGone([idle.pid], CANCEL_DEADLINE_MS)).toBe(true);
  });

  it('after a cancel that had to kill, the next turn starts a new process with recovery', async () => {
    const engine = make();
    const first = await turn(engine, 't1', 'echo one');
    const one = echoOf(first);
    await turn(engine, 't1', 'stuck', {
      onEvent: (e, run) => {
        if (e.type === 'text_delta') run.abort();
      },
    });
    const next = echoOf(await turn(engine, 't1', 'echo two', { history: exchange('echo one', first) }));
    expect(next.pid).not.toBe(one.pid);
    expect(next.input).toContain('{"role":"user","text":"echo one"}');
  });

  it('a CLI that exits between turns while a grandchild holds its stdout is dropped; the next turn recovers', async () => {
    const pidfile = join(dir, 'pids');
    const engine = make({ MAJARRA_REPLAY_PIDFILE: pidfile });
    const first = await turn(engine, 't1', 'orphan-exit');
    const one = echoOf(first);
    expect(await waitReaped(one.pid, 3_000)).toBe(true);
    const grandchild = Number(readFileSync(pidfile, 'utf8').trim().split(' ')[1]);

    const next = await Promise.race([
      turn(engine, 't1', 'echo two', { history: exchange('orphan-exit', first) }),
      new Promise<'hung'>((r) => setTimeout(() => r('hung'), 3_000)),
    ]);
    expect(next).not.toBe('hung');
    const two = echoOf(next as EngineEvent[]);
    expect(two.pid).not.toBe(one.pid);
    expect(two.turn).toBe(1);
    expect(two.input).toMatch(/^<conversation_so_far>/);

    await engine.closeAll();
    const gone = await waitGone([grandchild], CANCEL_DEADLINE_MS);
    if (!gone) process.kill(grandchild, 'SIGKILL');
    expect(gone).toBe(true);
  }, 15_000);

  it('a turn sent to a warm CLI that dies before answering is retried once on a fresh process', async () => {
    const engine = make();
    const first = await turn(engine, 't1', 'orphan-exit');
    const one = echoOf(first);
    // No wait: the CLI is still alive (it exits 100 ms after its result) but reads nothing more.
    const next = await Promise.race([
      turn(engine, 't1', 'echo two', { history: exchange('orphan-exit', first) }),
      new Promise<'hung'>((r) => setTimeout(() => r('hung'), 5_000)),
    ]);
    expect(next).not.toBe('hung');
    const two = echoOf(next as EngineEvent[]);
    expect(two.pid).not.toBe(one.pid);
    expect(two.turn).toBe(1);
    expect(two.input).toMatch(/^<conversation_so_far>/);
    // One run, one sequence: the failed attempt left no events behind.
    expect((next as EngineEvent[]).map((e) => e.seq)).toEqual((next as EngineEvent[]).map((_, i) => i));
    await engine.closeAll();
  }, 15_000);

  it('a turn started on a CLI that is dying ends with exactly one terminal event, never hangs', async () => {
    const engine = make();
    await turn(engine, 't1', 'orphan-exit');
    // The CLI exits 100 ms after the result: this turn races its death.
    const events = await Promise.race([
      turn(engine, 't1', 'slow'),
      new Promise<'hung'>((r) => setTimeout(() => r('hung'), 5_000)),
    ]);
    expect(events).not.toBe('hung');
    const terminal = (events as EngineEvent[]).filter((e) => e.type === 'result' || e.type === 'error');
    expect(terminal).toHaveLength(1);
    expect((events as EngineEvent[]).at(-1)).toBe(terminal[0]);
  }, 15_000);

  it('closeAll also kills sessions still in their close grace period', async () => {
    const engine = make({ MAJARRA_REPLAY_IGNORE_EOF: '1' });
    const a = echoOf(await turn(engine, 't1', 'echo one', { instructions: 'role A' }));
    // Changed fingerprint: the old process is closed (stdin EOF) but ignores it.
    const b = echoOf(await turn(engine, 't1', 'echo two', { instructions: 'role B' }));
    expect(b.pid).not.toBe(a.pid);
    await engine.closeAll();
    expect(await waitGone([a.pid, b.pid], 1_000)).toBe(true);
  });

  it('usage on a warm process carries only this turn\'s cost (the CLI reports a running total)', async () => {
    const engine = make();
    const costOf = (events: readonly EngineEvent[]): number => {
      const usage = events.find((e) => e.type === 'usage');
      expect(usage).toBeDefined();
      return (usage as Extract<EngineEvent, { type: 'usage' }>).costUsd ?? Number.NaN;
    };
    const first = await turn(engine, 't1', 'echo one');
    const second = await turn(engine, 't1', 'echo two');
    const third = await turn(engine, 't1', 'echo three');
    expect(echoOf(second).pid).toBe(echoOf(first).pid);
    const one = costOf(first);
    expect(one).toBeGreaterThan(0);
    expect(costOf(second)).toBeCloseTo(one, 12);
    expect(costOf(third)).toBeCloseTo(one, 12);
    // Per-turn token usage stays as reported.
    const tokens = (events: readonly EngineEvent[]): unknown => {
      const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = events.find(
        (e) => e.type === 'usage',
      ) as Extract<EngineEvent, { type: 'usage' }>;
      return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens };
    };
    expect(tokens(second)).toEqual(tokens(first));
    expect(tokens(first)).toMatchObject({ inputTokens: 2, outputTokens: 15 });
  });

  it('a new process starts a new cost baseline', async () => {
    const engine = make();
    const first = await turn(engine, 't1', 'echo one', { instructions: 'A' });
    const again = await turn(engine, 't1', 'echo two', { instructions: 'B' });
    const cost = (events: readonly EngineEvent[]): number | undefined =>
      (events.find((e) => e.type === 'usage') as Extract<EngineEvent, { type: 'usage' }>).costUsd;
    expect(echoOf(again).turn).toBe(1);
    expect(cost(again)).toBeCloseTo(cost(first) as number, 12);
  });
});

describe('ClaudeAdapter steering (P7-B1)', () => {
  it('a note mid-turn goes to the CLI as a stream-json user line, and the process is not kept after that turn', async () => {
    const log = join(dir, 'stdin.log');
    const engine = make({ MAJARRA_REPLAY_STDIN_LOG: log });
    const { pid } = echoOf(await turn(engine, 't1', 'echo one'));
    let noted = false;
    // `slow` streams for 2 s, so the CLI reads the note before its result even on a slow runner.
    const steered = await turn(engine, 't1', 'slow', {
      runId: 'steer-1',
      onEvent: async () => {
        if (noted) return;
        noted = true;
        await engine.send('steer-1', { type: 'user_text', text: 'use the 2025 numbers' });
      },
    });
    expect(steered.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    const lines = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { pid: number; line: string });
    const notes = lines.filter((l) => l.line.includes('use the 2025 numbers'));
    expect(notes.map((l) => [l.pid, JSON.parse(l.line)])).toEqual([
      [pid, { type: 'user', message: { role: 'user', content: 'use the 2025 numbers' } }],
    ]);
    // The CLI may not have taken the note in before its result and would answer it as a turn of
    // its own: that process is not reused, and the next turn starts a fresh one from history.
    const next = echoOf(await turn(engine, 't1', 'echo two', { history: [{ role: 'user', text: 'use the 2025 numbers' }] }));
    expect(next.pid).not.toBe(pid);
    expect(next.turn).toBe(1);
    expect(next.input).toContain('use the 2025 numbers');
  });

  it('a note while a permission prompt waits is refused as AWAITING_APPROVAL and never reaches the CLI', async () => {
    const log = join(dir, 'stdin.log');
    const engine = make({ MAJARRA_REPLAY_STDIN_LOG: log });
    let code: string | undefined;
    const events = await turn(engine, 't1', 'approval', {
      runId: 'steer-ap',
      onEvent: async (e) => {
        if (e.type !== 'approval_request') return;
        await engine.send('steer-ap', { type: 'user_text', text: 'yes go ahead' }).catch((err: { code: string }) => {
          code = err.code;
        });
        await engine.send('steer-ap', { type: 'approval_decision', approvalId: e.approvalId, decision: 'deny' });
      },
    });
    expect(code).toBe('AWAITING_APPROVAL');
    expect(events.at(-1)?.type).toBe('result');
    expect(readFileSync(log, 'utf8')).not.toContain('yes go ahead');
  });
});
