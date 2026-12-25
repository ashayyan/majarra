import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CANCEL_DEADLINE_MS } from '../../src/engines/types.js';
import { collect } from '../contract/engine-contract.js';
import { closeReplayAdapters, replayAdapter } from './replay.js';

/** A killed process that its new parent has not collected yet (state Z on Linux) runs nothing: it is gone. */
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

async function waitGone(pids: readonly number[], ms: number): Promise<boolean> {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    if (pids.every((p) => !alive(p))) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return pids.every((p) => !alive(p));
}

let dir = '';
let pidfile = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'majarra-claude-'));
  pidfile = join(dir, 'pids');
});
afterEach(async () => {
  await closeReplayAdapters();
  rmSync(dir, { recursive: true, force: true });
});

const readPids = (): number[] => readFileSync(pidfile, 'utf8').trim().split(' ').map(Number);

describe('ClaudeAdapter process handling', () => {
  // `stuck` ignores the stream-json interrupt, so cancel must fall back to killing the tree.
  it(`cancel kills claude and its children within ${CANCEL_DEADLINE_MS} ms`, async () => {
    const engine = replayAdapter({ env: { MAJARRA_REPLAY_PIDFILE: pidfile } });
    let abortedAt = 0;
    const events = await collect(engine, 'stuck', {
      onEvent: (e, run) => {
        if (e.type === 'text_delta' && abortedAt === 0) {
          abortedAt = performance.now();
          run.abort();
        }
      },
    });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    const pids = readPids();
    expect(pids).toHaveLength(2);
    expect(await waitGone(pids, CANCEL_DEADLINE_MS - (performance.now() - abortedAt))).toBe(true);
    expect(performance.now() - abortedAt).toBeLessThan(CANCEL_DEADLINE_MS);
  });

  it('keeps the CLI alive after the result; closeAll ends it', async () => {
    const engine = replayAdapter({ env: { MAJARRA_REPLAY_PIDFILE: pidfile } });
    const events = await collect(engine, 'plain');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    const [pid] = readPids();
    await new Promise((r) => setTimeout(r, 100));
    expect(alive(pid as number)).toBe(true);
    await engine.closeAll();
    expect(await waitGone([pid as number], CANCEL_DEADLINE_MS)).toBe(true);
  });

  it('a CLI that exits before its result ends the run with ENGINE_CRASHED', async () => {
    const events = await collect(replayAdapter(), 'crash');
    expect(events).toEqual([
      expect.objectContaining({ type: 'error', code: 'ENGINE_CRASHED', retryable: true, seq: 0 }),
    ]);
  });

  it('a missing binary ends the run with ENGINE_CRASHED, not a thrown error', async () => {
    const engine = replayAdapter({ command: join(dir, 'no-such-claude'), commandPrefixArgs: [] });
    const events = await collect(engine, 'plain');
    expect(events).toEqual([expect.objectContaining({ type: 'error', code: 'ENGINE_CRASHED', seq: 0 })]);
  });

  it.each(['claude.cmd', 'CLAUDE.BAT'])('refuses a %s shim instead of spawning it through a shell', async (shim) => {
    const engine = replayAdapter({ command: join(dir, shim), commandPrefixArgs: [] });
    const events = await collect(engine, 'plain');
    expect(events).toEqual([expect.objectContaining({ type: 'error', code: 'ENGINE_CRASHED', retryable: false })]);
  });

  it('rejects a second live run with the same id', async () => {
    const engine = replayAdapter();
    const controller = new AbortController();
    const first = engine.start({ runId: 'same', threadId: 'thread-same', prompt: 'slow' }, controller.signal)[Symbol.asyncIterator]();
    await first.next();
    await expect(collect(engine, 'plain', { runId: 'same' })).rejects.toMatchObject({ code: 'DUPLICATE_RUN' });
    controller.abort();
    for (let r = await first.next(); !r.done; r = await first.next());
  });

  it('send() refuses a decision when no approval is pending', async () => {
    const engine = replayAdapter();
    const controller = new AbortController();
    const iter = engine.start({ runId: 'idle', threadId: 'thread-idle', prompt: 'slow' }, controller.signal)[Symbol.asyncIterator]();
    await iter.next();
    await expect(
      engine.send('idle', { type: 'approval_decision', approvalId: 'nope', decision: 'approve' }),
    ).rejects.toMatchObject({ code: 'NOT_WAITING' });
    await expect(engine.send('idle', { type: 'user_text', text: '   ' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    controller.abort();
    for (let r = await iter.next(); !r.done; r = await iter.next());
  });

  it('partial messages: text streams as deltas, appears exactly once, and the tool call still maps (P1.5-B2)', async () => {
    const events = await collect(replayAdapter(), 'partial');
    const text = events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');
    expect(text).toBe('I will read the file first.The file says: majarra notes');
    expect(events.filter((e) => e.type === 'text_delta').length).toBeGreaterThan(2);
    expect(events.filter((e) => e.type === 'tool_call')).toEqual([
      expect.objectContaining({ toolCallId: 'toolu_01Kp7wQx3RfZ9sVb2nTyLc4M', name: 'Read' }),
    ]);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('the prompt reaches the CLI on stdin, every character intact', async () => {
    // The replayer picks its scenario from the stdin user message; an unknown prompt plays `plain`.
    const events: EngineEvent[] = await collect(replayAdapter(), 'Write a naïve “short” reply');
    expect(events[0]).toEqual(expect.objectContaining({ type: 'text_delta', text: 'Hi there, hello from Majarra' }));
  });
});

describe('ClaudeAdapter and AskUserQuestion (P8-F2)', () => {
  it('shows the question as a tool call, never answers it, and tells Claude the person answers next', async () => {
    const events = await collect(replayAdapter({ tools: ['Read', 'AskUserQuestion'] }), 'ask');
    const call = events.find((e) => e.type === 'tool_call');
    expect(call).toMatchObject({ name: 'AskUserQuestion', input: { questions: [{ question: 'Which colour?' }] } });
    expect(events.some((e) => e.type === 'approval_request')).toBe(false);
    const text = events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');
    const answered = JSON.parse(text.slice(text.indexOf('ASKED') + 'ASKED'.length)) as { behavior: string; message: string };
    expect(answered.behavior).toBe('deny');
    expect(answered.message).toMatch(/next message/);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });
});

describe('ClaudeAdapter.detect', () => {
  it('reports ready with the CLI version', async () => {
    await expect(replayAdapter().detect()).resolves.toEqual({ state: 'ready', version: '2.1.337' });
  });

  it('reports signed_out when the CLI says it is not logged in', async () => {
    const engine = replayAdapter({ env: { MAJARRA_REPLAY_AUTH: 'out' } });
    await expect(engine.detect()).resolves.toEqual({ state: 'signed_out', version: '2.1.337' });
  });

  it('reports not_installed when the binary is missing', async () => {
    const engine = replayAdapter({ command: join(dir, 'no-such-claude'), commandPrefixArgs: [] });
    await expect(engine.detect()).resolves.toEqual({ state: 'not_installed' });
  });
});

describe('ClaudeAdapter plan readings (P3-B12)', () => {
  it("passes each rate_limit_event's plan window to onPlanReading, and nothing more into the run", async () => {
    const readings: unknown[] = [];
    const engine = replayAdapter({ onPlanReading: (r) => readings.push(r) });
    const events = await collect(engine, 'plain');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(readings).toEqual([{ usedPercent: 27, windowMins: 300, resetsAt: 1_796_909_400_000, limited: false }]);
  });
});
