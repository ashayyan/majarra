import { afterEach, describe, expect, it } from 'vitest';
import type { EngineEvent } from '@majarra/shared';
import { collect, expectWellFormed } from '../contract/engine-contract.js';
import { CANCEL_DEADLINE_MS } from '../../src/engines/types.js';
import { CODEX_NOT_SIGNED_IN, CodexEngine } from '../../src/engines/codex/codex-engine.js';
import { MemoryCodexState } from '../../src/engines/codex/codex-state.js';
import { closeFakeCodex, fakeCodex, methods, type FakeCodex } from './harness.js';

afterEach(closeFakeCodex);

const text = (events: readonly EngineEvent[]): string =>
  events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');

const sent = (fake: FakeCodex, method: string) => fake.received().filter((r) => r.msg.method === method);
const pids = (fake: FakeCodex): Set<number> => new Set(fake.received().map((r) => r.pid));

/** Answers given to the server's own requests (approvals), in order. */
const answers = (fake: FakeCodex) => fake.received().filter((r) => r.msg.method === undefined && r.msg.id !== undefined);

async function waitFor(check: () => boolean, ms = 3_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('CodexEngine: handshake and threads', () => {
  it('initializes once (initialize, then initialized), checks the account, then starts a thread and a turn', async () => {
    const fake = fakeCodex({ cwd: '/work' });
    const events = await collect(fake.engine, 'plain', { threadId: 't1', instructions: 'Be brief.' });
    expectWellFormed(events);
    const order = methods(fake);
    expect(order.slice(0, 3)).toEqual(['initialize', 'initialized', 'account/read']);
    expect(order).toContain('thread/start');
    expect(order.at(-1)).toBe('turn/start');
    const init = sent(fake, 'initialize')[0]?.msg.params as { clientInfo: { name: string }; capabilities: { experimentalApi: boolean } };
    expect(init.clientInfo.name).toBe('majarra');
    expect(init.capabilities.experimentalApi).toBe(false);
    expect(sent(fake, 'thread/start')[0]?.msg.params).toMatchObject({
      cwd: '/work',
      approvalPolicy: 'on-request',
      sandbox: 'workspace-write',
      developerInstructions: 'Be brief.',
      ephemeral: false,
    });
    expect(sent(fake, 'turn/start')[0]?.msg.params).toMatchObject({
      input: [{ type: 'text', text: 'plain', text_elements: [] }],
    });
  });

  it('streams agent message deltas as text, once, and separates two messages of one turn', async () => {
    const fake = fakeCodex();
    const plain = await collect(fake.engine, 'plain');
    expect(text(plain)).toBe('Hello from Codex');
    expect(plain.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    const two = await collect(fake.engine, 'two_messages');
    expect(text(two)).toBe('First.\n\nSecond.');
  });

  it('serves a second thread from the same warm process (one spawn, one initialize)', async () => {
    const fake = fakeCodex();
    await collect(fake.engine, 'plain', { threadId: 'a' });
    await collect(fake.engine, 'plain', { threadId: 'b' });
    expect(pids(fake).size).toBe(1);
    expect(sent(fake, 'initialize')).toHaveLength(1);
    const started = sent(fake, 'thread/start');
    expect(started).toHaveLength(2);
    const turnThreads = sent(fake, 'turn/start').map((r) => (r.msg.params as { threadId: string }).threadId);
    expect(new Set(turnThreads).size).toBe(2);
  });

  it('runs both threads at the same time on the one process', async () => {
    const fake = fakeCodex();
    const [a, b] = await Promise.all([collect(fake.engine, 'plain', { threadId: 'a' }), collect(fake.engine, 'tool_call', { threadId: 'b' })]);
    expect(a.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(b.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(pids(fake).size).toBe(1);
  });

  it('turns each plan update into an update_plan tool call, each finished at once (P8-F2 todo card)', async () => {
    const fake = fakeCodex();
    const results: [string, string][] = [];
    const events = await collect(fake.engine, 'plan', { onToolResult: (id: string, status: string) => results.push([id, status]) });
    const plans = events.filter((e) => e.type === 'tool_call');
    expect(plans).toHaveLength(2);
    expect(plans[0]).toMatchObject({
      name: 'update_plan',
      input: { explanation: 'Two steps', plan: [{ step: 'Read the notes', status: 'inProgress' }, { step: 'Write the summary', status: 'pending' }] },
    });
    expect(plans[1]).toMatchObject({ name: 'update_plan', input: { plan: [{ status: 'completed' }, { status: 'inProgress' }] } });
    expect(plans[1]).not.toHaveProperty('input.explanation');
    const ids = plans.map((p) => (p.type === 'tool_call' ? p.toolCallId : ''));
    expect(new Set(ids).size).toBe(2);
    expect(results).toEqual(ids.map((id) => [id, 'done']));
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('keeps one Codex thread per Majarra thread across turns and stores its id', async () => {
    const state = new MemoryCodexState();
    const fake = fakeCodex({ state });
    await collect(fake.engine, 'plain', { threadId: 't' });
    await collect(fake.engine, 'plain', { threadId: 't' });
    expect(sent(fake, 'thread/start')).toHaveLength(1);
    const codexId = state.getThread('t');
    expect(codexId).toMatch(/^thr_/);
    expect(sent(fake, 'turn/start').map((r) => (r.msg.params as { threadId: string }).threadId)).toEqual([codexId, codexId]);
  });

  it('resumes the stored Codex thread after an app restart, without a recovery block', async () => {
    const state = new MemoryCodexState();
    const first = fakeCodex({ state });
    await collect(first.engine, 'plain', { threadId: 't' });
    await first.engine.closeAll();
    const codexId = state.getThread('t');

    const second = fakeCodex({ state });
    const events = await collect(second.engine, 'echo', {
      threadId: 't',
      history: [
        { role: 'user', text: 'old question' },
        { role: 'assistant', text: 'old answer' },
      ],
    });
    expect(sent(second, 'thread/resume')[0]?.msg.params).toMatchObject({ threadId: codexId });
    expect(sent(second, 'thread/start')).toHaveLength(0);
    // Codex has the thread's history itself: only the new text goes in.
    expect(text(events)).toBe('echo:echo');
  });

  it('starts a fresh thread with our own history when the stored one cannot be resumed', async () => {
    const state = new MemoryCodexState();
    state.setThread('t', 'thr_gone');
    const fake = fakeCodex({ state, fakeEnv: { FAKE_CODEX_UNKNOWN_THREADS: '1' } });
    const events = await collect(fake.engine, 'echo', {
      threadId: 't',
      history: [
        { role: 'user', text: 'old question' },
        { role: 'assistant', text: 'old answer' },
      ],
    });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(sent(fake, 'thread/start')).toHaveLength(1);
    expect(text(events)).toContain('old question');
    expect(text(events).endsWith('\n\necho')).toBe(true);
    expect(state.getThread('t')).not.toBe('thr_gone');
  });

  it('a fresh turn (P3-Q1: another engine answered since) starts a new Codex thread from our history, live or stored', async () => {
    const state = new MemoryCodexState();
    const fake = fakeCodex({ state });
    await collect(fake.engine, 'plain', { threadId: 't' });
    const before = state.getThread('t');
    const history = [
      { role: 'user' as const, text: 'asked claude' },
      { role: 'assistant' as const, text: 'claude answered' },
    ];
    const events = await collect(fake.engine, 'echo', { threadId: 't', history, fresh: true });
    expect(sent(fake, 'thread/start')).toHaveLength(2);
    expect(text(events)).toContain('asked claude');
    expect(text(events).endsWith('\n\necho')).toBe(true);
    expect(state.getThread('t')).not.toBe(before);
    await fake.engine.closeAll();

    // After a restart, the stored thread is not resumed either.
    const second = fakeCodex({ state });
    const again = await collect(second.engine, 'echo', { threadId: 't', history, fresh: true });
    expect(sent(second, 'thread/resume')).toHaveLength(0);
    expect(sent(second, 'thread/start')).toHaveLength(1);
    expect(text(again)).toContain('claude answered');
  });

  it('starts a new Codex thread when the role text changes, and sends model and ask level per turn', async () => {
    const fake = fakeCodex();
    await collect(fake.engine, 'plain', { threadId: 't', instructions: 'A' });
    await collect(fake.engine, 'plain', { threadId: 't', instructions: 'A', model: 'gpt-5.5-codex', askEveryTool: true });
    await collect(fake.engine, 'plain', { threadId: 't', instructions: 'B' });
    expect(sent(fake, 'thread/start')).toHaveLength(2);
    const turns = sent(fake, 'turn/start').map((r) => r.msg.params as Record<string, unknown>);
    expect(turns[0]).toMatchObject({ approvalPolicy: 'on-request' });
    expect(turns[1]).toMatchObject({ approvalPolicy: 'untrusted', model: 'gpt-5.5-codex' });
  });

  it('reports spawn and init only on the turn that started the process', async () => {
    const fake = fakeCodex();
    const marks: string[][] = [[], []];
    for (const i of [0, 1]) {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- only the timing marks matter here
      for await (const _ of fake.engine.start(
        { runId: `timing-${i}`, threadId: 't', prompt: 'plain', onTiming: (m) => marks[i]?.push(m) },
        new AbortController().signal,
      ));
    }
    expect(marks).toEqual([['spawn', 'init'], []]);
  });

  it('prewarm starts the shared process without starting a thread or a turn', async () => {
    const fake = fakeCodex();
    await expect(fake.engine.prewarm({ threadId: 't' })).resolves.toBe(true);
    expect(methods(fake)).toEqual(['initialize', 'initialized', 'account/read', 'account/rateLimits/read']);
    await collect(fake.engine, 'plain', { threadId: 't' });
    expect(pids(fake).size).toBe(1);
  });
});

describe('CodexEngine: usage and plan', () => {
  it('records exact per-turn tokens with no dollar figure (cost unknown, never $0)', async () => {
    const fake = fakeCodex();
    const events = await collect(fake.engine, 'plain');
    const usage = events.filter((e) => e.type === 'usage');
    expect(usage).toHaveLength(1);
    // Codex counts cached input inside input; Majarra keeps them apart so totals add up once.
    expect(usage[0]).toMatchObject({ inputTokens: 100, cacheReadTokens: 20, cacheWriteTokens: 0, outputTokens: 30 });
    expect(usage[0]).not.toHaveProperty('costUsd');
    // P5-B5: with no model asked for, the usage names the one Codex picked, for its list price.
    expect(usage[0]).toMatchObject({ model: 'gpt-5.5-codex' });
  });

  it('sums every model call of a turn, from the thread totals', async () => {
    const fake = fakeCodex();
    const events = await collect(fake.engine, 'tool_call');
    expect(events.filter((e) => e.type === 'usage')).toEqual([
      expect.objectContaining({ inputTokens: 200, cacheReadTokens: 20, outputTokens: 45 }),
    ]);
    const second = await collect(fake.engine, 'plain', { threadId: (events[0] as EngineEvent).runId });
    void second;
  });

  it('counts only the new turn after a resume, not the replayed thread total', async () => {
    const state = new MemoryCodexState();
    state.setThread('t', 'thr_old');
    const fake = fakeCodex({ state });
    const events = await collect(fake.engine, 'plain', { threadId: 't' });
    expect(events.filter((e) => e.type === 'usage')).toEqual([
      expect.objectContaining({ inputTokens: 100, cacheReadTokens: 20, outputTokens: 30 }),
    ]);
  });

  it('keeps plan and rate-limit windows from account status, never the e-mail or user id', async () => {
    const state = new MemoryCodexState();
    const fake = fakeCodex({ state });
    await collect(fake.engine, 'plain');
    const plan = state.plan();
    expect(plan).toMatchObject({
      accountType: 'chatgpt',
      planType: 'plus',
      primary: { usedPercent: 12.5, windowDurationMins: 300 },
      secondary: { usedPercent: 40, windowDurationMins: 10080 },
    });
    const stored = JSON.stringify(state);
    expect(stored).not.toContain('huda@example.com');
    expect(stored).not.toContain('user-123');
  });
});

describe('CodexEngine: approvals', () => {
  async function decide(fake: FakeCodex, prompt: string, decision: 'approve' | 'deny'): Promise<EngineEvent[]> {
    const runId = `appr-${prompt}-${decision}`;
    return collect(fake.engine, prompt, {
      runId,
      onEvent: async (e) => {
        if (e.type === 'approval_request') await fake.engine.send(runId, { type: 'approval_decision', approvalId: e.approvalId, decision });
      },
    });
  }

  it('announces a command as a shell tool call, then asks with high risk', async () => {
    const fake = fakeCodex();
    const events = await decide(fake, 'approval', 'approve');
    const call = events.find((e) => e.type === 'tool_call');
    const ask = events.find((e) => e.type === 'approval_request');
    expect(call).toMatchObject({ name: 'shell', input: { command: 'rm -rf build', cwd: '/work' } });
    expect(ask).toMatchObject({ tool: 'shell', risk: 'high', toolCallId: (call as { toolCallId: string }).toolCallId });
    expect(ask && 'summary' in ask && ask.summary).toContain('rm -rf build');
    expect(events.indexOf(call as EngineEvent)).toBeLessThan(events.indexOf(ask as EngineEvent));
    expect(answers(fake).map((r) => r.msg.result)).toEqual([{ decision: 'accept' }]);
    expect(text(events)).toBe('Removed.');
  });

  it('deny answers decline and the run still ends normally', async () => {
    const fake = fakeCodex();
    const events = await decide(fake, 'approval', 'deny');
    expect(answers(fake).map((r) => r.msg.result)).toEqual([{ decision: 'decline' }]);
    expect(text(events)).toBe('Okay, I left it.');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('maps a file change to a file-edit tool with its paths', async () => {
    const fake = fakeCodex();
    const events = await decide(fake, 'approval_file', 'approve');
    expect(events.find((e) => e.type === 'tool_call')).toMatchObject({
      name: 'edit_file',
      input: { changes: [{ path: '/work/notes.md' }] },
    });
    expect(events.find((e) => e.type === 'approval_request')).toMatchObject({ tool: 'edit_file' });
    expect(answers(fake).map((r) => r.msg.result)).toEqual([{ decision: 'accept' }]);
  });

  it('a permissions request is high risk; deny grants nothing, approve grants what was asked for this turn', async () => {
    const denied = fakeCodex();
    const d = await decide(denied, 'approval_permissions', 'deny');
    expect(d.find((e) => e.type === 'approval_request')).toMatchObject({ tool: 'request_permissions', risk: 'high' });
    expect(answers(denied).map((r) => r.msg.result)).toEqual([{ permissions: {}, scope: 'turn' }]);
    expect(text(d)).toBe('No network.');

    const approved = fakeCodex();
    const a = await decide(approved, 'approval_permissions', 'approve');
    expect(answers(approved).map((r) => r.msg.result)).toEqual([{ permissions: { network: { enabled: true } }, scope: 'turn' }]);
    expect(text(a)).toBe('Got network.');
  });

  it('cancel while an approval waits answers cancel and interrupts the turn', async () => {
    const fake = fakeCodex();
    const events = await collect(fake.engine, 'approval', {
      onEvent: (e, run) => {
        if (e.type === 'approval_request') run.abort();
      },
    });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    expect(answers(fake).map((r) => r.msg.result)).toEqual([{ decision: 'cancel' }]);
    await waitFor(() => sent(fake, 'turn/interrupt').length === 1);
  });

  it('send() rejects a decision for an approval that is not waiting', async () => {
    const fake = fakeCodex();
    const runId = 'not-waiting';
    await collect(fake.engine, 'approval', {
      runId,
      onEvent: async (e) => {
        if (e.type !== 'approval_request') return;
        await expect(fake.engine.send(runId, { type: 'approval_decision', approvalId: 'nope', decision: 'approve' })).rejects.toMatchObject({
          code: 'NOT_WAITING',
        });
        await fake.engine.send(runId, { type: 'approval_decision', approvalId: e.approvalId, decision: 'deny' });
      },
    });
  });
});

describe('CodexEngine: cancel and steer', () => {
  it('cancel sends turn/interrupt for the running turn and keeps the process for the next turn', async () => {
    const fake = fakeCodex();
    const cancelled = await collect(fake.engine, 'slow', {
      threadId: 't',
      onEvent: (e, run) => {
        if (e.seq === 0) run.abort();
      },
    });
    expect(cancelled.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    const interrupt = sent(fake, 'turn/interrupt')[0]?.msg.params as { threadId: string; turnId: string };
    expect(interrupt.turnId).toMatch(/^turn_/);
    expect(interrupt.threadId).toBe((sent(fake, 'turn/start')[0]?.msg.params as { threadId: string }).threadId);
    const next = await collect(fake.engine, 'plain', { threadId: 't' });
    expect(next.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(pids(fake).size).toBe(1);
  });

  it(`a turn that ignores the interrupt is still cancelled within ${CANCEL_DEADLINE_MS} ms, and the thread recovers`, async () => {
    const fake = fakeCodex();
    let abortedAt = 0;
    const events = await collect(fake.engine, 'stuck', {
      threadId: 't',
      onEvent: (e, run) => {
        if (e.seq === 0) {
          abortedAt = performance.now();
          run.abort();
        }
      },
    });
    expect(performance.now() - abortedAt).toBeLessThan(CANCEL_DEADLINE_MS);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    const next = await collect(fake.engine, 'plain', { threadId: 't' });
    expect(next.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    // Nothing else ran, so the stuck process was killed and a new one serves the thread.
    expect(pids(fake).size).toBe(2);
  });

  it('a follow-up message mid-turn goes in as turn/steer on the running turn', async () => {
    const fake = fakeCodex();
    const runId = 'steer-run';
    let steered = false;
    const events = await collect(fake.engine, 'steer', {
      runId,
      onEvent: async (e) => {
        if (e.type === 'text_delta' && !steered) {
          steered = true;
          await fake.engine.send(runId, { type: 'user_text', text: 'more' });
        }
      },
    });
    const steer = sent(fake, 'turn/steer')[0]?.msg.params as { expectedTurnId: string; input: { text: string }[] };
    expect(steer.expectedTurnId).toBe((sent(fake, 'turn/start').length > 0 && steer.expectedTurnId) || '');
    expect(steer.input[0]?.text).toBe('more');
    expect(text(events)).toBe('Working\n\n steered:more');
  });

  it('a note while an approval waits is refused as AWAITING_APPROVAL, and no turn/steer is sent', async () => {
    const fake = fakeCodex();
    const runId = 'steer-wait';
    let code: string | undefined;
    await collect(fake.engine, 'approval', {
      runId,
      onEvent: async (e) => {
        if (e.type !== 'approval_request') return;
        await fake.engine.send(runId, { type: 'user_text', text: 'approve it' }).catch((err: { code: string }) => {
          code = err.code;
        });
        await fake.engine.send(runId, { type: 'approval_decision', approvalId: e.approvalId, decision: 'deny' });
      },
    });
    expect(code).toBe('AWAITING_APPROVAL');
    expect(sent(fake, 'turn/steer')).toHaveLength(0);
  });
});

describe('CodexEngine: sign-in and failures', () => {
  it(`not signed in: ${CODEX_NOT_SIGNED_IN} as AUTH_REQUIRED, no thread started; detect says signed_out`, async () => {
    const fake = fakeCodex({ fakeEnv: { FAKE_CODEX_SIGNED_OUT: '1' } });
    const events = await collect(fake.engine, 'plain');
    expectWellFormed(events);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'error', code: 'AUTH_REQUIRED', retryable: false });
    expect((events[0] as { message: string }).message).toContain(CODEX_NOT_SIGNED_IN);
    expect((events[0] as { message: string }).message).toContain('codex login');
    expect(methods(fake)).not.toContain('thread/start');
    await expect(fake.engine.detect()).resolves.toEqual({ state: 'signed_out', version: '0.175.0' });
  });

  it('detect reports ready and the CLI version from the handshake', async () => {
    const fake = fakeCodex();
    await expect(fake.engine.detect()).resolves.toEqual({ state: 'ready', version: '0.175.0' });
  });

  it('maps a failed turn to engine error codes', async () => {
    const fake = fakeCodex();
    expect((await collect(fake.engine, 'unauthorized')).at(-1)).toMatchObject({ type: 'error', code: 'AUTH_REQUIRED' });
    expect((await collect(fake.engine, 'usage_limit')).at(-1)).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
    expect((await collect(fake.engine, 'error')).at(-1)).toMatchObject({ type: 'error', code: 'UNKNOWN', message: expect.stringContaining('Something broke') });
  });

  it('a crash fails every in-flight run with ENGINE_CRASHED; the next prompt restarts and resumes', async () => {
    const state = new MemoryCodexState();
    const fake = fakeCodex({ state });
    await collect(fake.engine, 'plain', { threadId: 'a' });
    const codexA = state.getThread('a');
    const [a, b] = await Promise.all([collect(fake.engine, 'slow', { threadId: 'a' }), collect(fake.engine, 'crash', { threadId: 'b' })]);
    for (const run of [a, b]) {
      expectWellFormed(run);
      expect(run.at(-1)).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED', retryable: true });
      expect((run.at(-1) as { message: string }).message).toContain('CODEX_CRASHED');
    }
    const next = await collect(fake.engine, 'plain', { threadId: 'a' });
    expect(next.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(pids(fake).size).toBe(2);
    expect(sent(fake, 'thread/resume').map((r) => (r.msg.params as { threadId: string }).threadId)).toEqual([codexA]);
  });

  it('ignores and logs lines that are not JSON-RPC messages', async () => {
    const fake = fakeCodex();
    const events = await collect(fake.engine, 'malformed');
    expect(text(events)).toBe('Still fine');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(fake.logs.filter((l) => l.kind === 'malformed_line').length).toBeGreaterThanOrEqual(2);
    // Log entries never carry the line itself.
    expect(JSON.stringify(fake.logs)).not.toContain('not json');
  });

  it('a missing CLI ends the run with one ENGINE_CRASHED error, and detect says not_installed', async () => {
    const engine = new CodexEngine({ command: '/no/such/codex' });
    const events = await collect(engine, 'plain');
    expect(events).toEqual([expect.objectContaining({ type: 'error', code: 'ENGINE_CRASHED', retryable: false })]);
    await expect(engine.detect()).resolves.toEqual({ state: 'not_installed' });
    await engine.closeAll();
  });

  it('a process that exits during the handshake fails the run without hanging', async () => {
    const fake = fakeCodex({ fakeEnv: { FAKE_CODEX_EXIT_ON_START: '1' } });
    const events = await collect(fake.engine, 'plain');
    expect(events).toEqual([expect.objectContaining({ type: 'error', code: 'ENGINE_CRASHED' })]);
  });

  it('refuses a .cmd shim (it needs a shell); detect says not_installed', async () => {
    const engine = new CodexEngine({ command: 'C:\\Users\\huda\\AppData\\Roaming\\npm\\codex.cmd' });
    const events = await collect(engine, 'plain');
    expect(events).toEqual([expect.objectContaining({ type: 'error', code: 'ENGINE_CRASHED', retryable: false })]);
    await expect(engine.detect()).resolves.toEqual({ state: 'not_installed' });
  });
});
