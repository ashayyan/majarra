import { describe, expect, it, vi } from 'vitest';
import { COSTED_TURN_USD, FAKE_SCRIPTS, FakeEngine, fakeRecallText, fakeSteerText, type FakeScript } from '../src/engines/fake-engine.js';
import { EngineInputError } from '../src/engines/types.js';
import { collect } from './contract/engine-contract.js';

describe('FakeEngine', () => {
  it('ships the thirteen recorded scripts', () => {
    expect(Object.keys(FAKE_SCRIPTS).sort()).toEqual([
      'approval',
      'auth_expired',
      'clarify',
      'costed',
      'error',
      'plain',
      'recall',
      'slow',
      'steer',
      'stream',
      'timed',
      'todo',
      'tool_call',
    ]);
  });

  it('stream (P7-Q1): a long reply in many small pieces, markdown included, at a steady pace', async () => {
    // Fake timers: the pacing is checked on the script's own clock, so a slow runner (Windows timers
    // tick every ~15 ms) neither times the test out nor makes it flaky.
    vi.useFakeTimers();
    let events: Awaited<ReturnType<typeof collect>>;
    let elapsed: number;
    try {
      const engine = new FakeEngine({ scripts: { plain: FAKE_SCRIPTS.stream } });
      const started = Date.now();
      const pending = collect(engine, 'x', { threadId: 't' });
      await vi.runAllTimersAsync();
      events = await pending;
      elapsed = Date.now() - started;
    } finally {
      vi.useRealTimers();
    }
    const deltas = events.filter((e) => e.type === 'text_delta');
    expect(deltas.length).toBeGreaterThanOrEqual(200);
    const text = deltas.map((e) => (e.type === 'text_delta' ? e.text : '')).join('');
    expect(text).toContain('```');
    expect(text).toContain('\n- ');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    // Paced, not a burst: a few seconds of streaming for the frame budget to watch.
    expect(elapsed).toBeGreaterThan(1_500);
  });

  it('recall (P3-Q1): a thread\'s session remembers its turns, starts from history, and over again on fresh or a new model', async () => {
    const engine = new FakeEngine({ scripts: { plain: FAKE_SCRIPTS.recall } });
    const reply = async (prompt: string, opts: Parameters<typeof collect>[2] = {}): Promise<string> => {
      const events = await collect(engine, prompt, { threadId: 't', ...opts });
      expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
      return events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');
    };
    const earlier = [
      { role: 'user' as const, text: 'before' },
      { role: 'assistant' as const, text: 'answer' },
    ];
    const one = await reply('one', { history: earlier });
    expect(one).toBe(fakeRecallText(earlier));
    const kept = [...earlier, { role: 'user' as const, text: 'one' }, { role: 'assistant' as const, text: one }];
    // Warm: the session ignores the history it is handed and keeps its own.
    expect(await reply('two', { history: [] })).toBe(fakeRecallText(kept));
    // Fresh, or another model: it starts over from the history it is handed.
    expect(await reply('three', { history: earlier, fresh: true })).toBe(fakeRecallText(earlier));
    expect(await reply('four', { history: [], model: 'sonnet' })).toBe(fakeRecallText([]));
    expect(fakeRecallText([])).toBe('My context: no earlier messages.');
    expect(fakeRecallText(earlier)).toBe('My context: 2 earlier messages, the first is "before".');
  });

  it('auth_expired (AC8): one AUTH_REQUIRED error, not retryable', async () => {
    const events = await collect(new FakeEngine(), 'auth_expired', { runId: 'r1' });
    expect(events).toEqual([expect.objectContaining({ type: 'error', code: 'AUTH_REQUIRED', retryable: false })]);
  });

  it('todo: a TodoWrite list updated in place, each call finished (P8-F2 todo card)', async () => {
    const results: string[] = [];
    const events = await collect(new FakeEngine(), 'todo', { runId: 'r1', onToolResult: (id) => results.push(id) });
    const calls = events.filter((e) => e.type === 'tool_call');
    expect(calls.map((c) => (c.type === 'tool_call' ? c.name : ''))).toEqual(['TodoWrite', 'TodoWrite']);
    expect(calls[1]).toMatchObject({ input: { todos: [{ status: 'completed' }, { status: 'in_progress' }, { status: 'pending' }] } });
    expect(results).toEqual(['tc-todo-1', 'tc-todo-2']);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('clarify: an AskUserQuestion call with choices, never answered, then the turn ends (P8-F2 clarify card)', async () => {
    const events = await collect(new FakeEngine(), 'clarify', { runId: 'r1' });
    const call = events.find((e) => e.type === 'tool_call');
    expect(call).toMatchObject({ name: 'AskUserQuestion', input: { questions: [{ options: [{ label: expect.any(String) }, { label: expect.any(String) }] }] } });
    expect(events.some((e) => e.type === 'approval_request')).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('costed: a priced turn whose usage carries COSTED_TURN_USD (P2-Q1)', async () => {
    const events = await collect(new FakeEngine(), 'costed', { runId: 'r1' });
    expect(events.map((e) => e.type)).toEqual(['text_delta', 'text_delta', 'usage', 'result']);
    expect(events[2]).toMatchObject({ type: 'usage', costUsd: COSTED_TURN_USD });
    expect(COSTED_TURN_USD).toBe(0.02);
  });

  it('reports timing marks through onTiming, never as events (P1.5-B5)', async () => {
    const marks: string[] = [];
    const engine = new FakeEngine();
    const events: string[] = [];
    for await (const e of engine.start({ runId: 'r1', threadId: 't1', prompt: 'timed', onTiming: (m) => marks.push(`${m}@${events.length}`) }, new AbortController().signal)) {
      events.push(e.type);
    }
    expect(marks).toEqual(['spawn@0', 'init@0']);
    expect(events).toEqual(['text_delta', 'text_delta', 'usage', 'result']);
  });

  it('a later turn on the same thread is warm: no spawn/init marks (P1.5-Q1)', async () => {
    const engine = new FakeEngine();
    const marksOf = async (runId: string, threadId: string): Promise<string[]> => {
      const marks: string[] = [];
      const signal = new AbortController().signal;
      for await (const e of engine.start({ runId, threadId, prompt: 'timed', onTiming: (m) => marks.push(m) }, signal)) {
        void e;
      }
      return marks;
    };
    expect(await marksOf('r1', 't1')).toEqual(['spawn', 'init']);
    expect(await marksOf('r2', 't1')).toEqual([]);
    expect(await marksOf('r3', 't1')).toEqual([]);
    // Another thread starts cold.
    expect(await marksOf('r4', 't2')).toEqual(['spawn', 'init']);
  });

  it('replays the plain script exactly, stamping runId and seq', async () => {
    const events = await collect(new FakeEngine(), 'plain', { runId: 'r1' });
    const bodies = FAKE_SCRIPTS.plain.filter((s) => s.kind === 'emit').map((s) => s.event);
    expect(events.map(({ runId, seq, ...body }) => ({ runId, seq, body }))).toEqual(
      bodies.map((body, seq) => ({ runId: 'r1', seq, body })),
    );
  });

  it('the plain reply says it is a test engine', async () => {
    const events = await collect(new FakeEngine(), 'plain');
    const text = events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');
    expect(text).toBe('Hello! I am a test engine, and this is a short reply.');
  });

  it('falls back to the plain script for an unknown prompt', async () => {
    const events = await collect(new FakeEngine(), 'hello');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('reports the configured detect state', async () => {
    expect(await new FakeEngine().detect()).toEqual({ state: 'ready', version: 'fake-1' });
    expect(await new FakeEngine({ detect: { state: 'signed_out' } }).detect()).toEqual({ state: 'signed_out' });
  });

  it('refuses a script event that breaks the schema, as INVALID_OUTPUT', async () => {
    const bad: FakeScript = [{ kind: 'emit', event: { type: 'text_delta', text: 1 } as never }];
    const events = await collect(new FakeEngine({ scripts: { ...FAKE_SCRIPTS, bad } }), 'bad');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'error', code: 'INVALID_OUTPUT', retryable: false });
  });

  it('adds a completed result if a script forgets its terminal event', async () => {
    const open: FakeScript = [{ kind: 'emit', event: { type: 'text_delta', text: 'hi' } }];
    const events = await collect(new FakeEngine({ scripts: { ...FAKE_SCRIPTS, open } }), 'open');
    expect(events.map((e) => e.type)).toEqual(['text_delta', 'result']);
  });

  it('rejects a decision for the wrong approval id and keeps waiting', async () => {
    const engine = new FakeEngine();
    let wrongRejected = false;
    const events = await collect(engine, 'approval', {
      runId: 'ap',
      onEvent: async (e) => {
        if (e.type !== 'approval_request') return;
        await engine
          .send('ap', { type: 'approval_decision', approvalId: 'wrong', decision: 'approve' })
          .catch((err: unknown) => {
            wrongRejected = err instanceof EngineInputError && err.code === 'NOT_WAITING';
          });
        await engine.send('ap', { type: 'approval_decision', approvalId: e.approvalId, decision: 'deny' });
      },
    });
    expect(wrongRejected).toBe(true);
    expect(events.at(-1)?.type).toBe('result');
  });

  it('rejects user_text as UNSUPPORTED on a live run', async () => {
    const engine = new FakeEngine();
    let code: string | undefined;
    await collect(engine, 'approval', {
      runId: 'ut',
      onEvent: async (e) => {
        if (e.type !== 'approval_request') return;
        await engine.send('ut', { type: 'user_text', text: 'go on' }).catch((err: EngineInputError) => {
          code = err.code;
        });
        await engine.send('ut', { type: 'approval_decision', approvalId: e.approvalId, decision: 'deny' });
      },
    });
    expect(code).toBe('UNSUPPORTED');
  });

  it('steerable (P7-B1): a note sent while it works is read at its next step, and the run goes on', async () => {
    const engine = new FakeEngine({ steerable: true });
    let sent = false;
    const events = await collect(engine, 'steer', {
      runId: 'st',
      threadId: 'thread-st',
      onEvent: async (e) => {
        if (e.type !== 'tool_call' || sent) return;
        sent = true;
        await engine.send('st', { type: 'user_text', text: 'use the 2025 numbers' });
      },
    });
    const text = events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');
    expect(text).toContain(fakeSteerText('use the 2025 numbers'));
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    // The session remembers the note as the person's words.
    const recall = new FakeEngine({ steerable: true, scripts: { steer: FAKE_SCRIPTS.steer, plain: FAKE_SCRIPTS.recall } });
    let once = false;
    await collect(recall, 'steer', {
      runId: 'st2',
      threadId: 'thread-st2',
      onEvent: async (e) => {
        if (e.type !== 'tool_call' || once) return;
        once = true;
        await recall.send('st2', { type: 'user_text', text: 'note' });
      },
    });
    const after = await collect(recall, 'again', { runId: 'st3', threadId: 'thread-st2' });
    expect(after.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('')).toContain('3 earlier messages');
  });

  it('steerable: a note never answers an approval; while one waits it is refused as AWAITING_APPROVAL', async () => {
    const engine = new FakeEngine({ steerable: true });
    let code: string | undefined;
    const events = await collect(engine, 'approval', {
      runId: 'sa',
      onEvent: async (e) => {
        if (e.type !== 'approval_request') return;
        await engine.send('sa', { type: 'user_text', text: 'yes, approve it' }).catch((err: EngineInputError) => {
          code = err.code;
        });
        await engine.send('sa', { type: 'approval_decision', approvalId: e.approvalId, decision: 'deny' });
      },
    });
    expect(code).toBe('AWAITING_APPROVAL');
    expect(events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('')).toContain('The command did not run.');
  });

  it('rejects starting a second run with a live runId', async () => {
    const engine = new FakeEngine();
    const c = new AbortController();
    const first = engine.start({ runId: 'dup', threadId: 'thread-dup', prompt: 'slow' }, c.signal)[Symbol.asyncIterator]();
    await first.next();
    const second = engine.start({ runId: 'dup', threadId: 'thread-dup-2', prompt: 'plain' }, new AbortController().signal);
    await expect(second[Symbol.asyncIterator]().next()).rejects.toMatchObject({ code: 'DUPLICATE_RUN' });
    c.abort();
    while (!(await first.next()).done) {
      /* drain */
    }
  });

  it('forgets a run once it ends, so send() then reports UNKNOWN_RUN', async () => {
    const engine = new FakeEngine();
    await collect(engine, 'plain', { runId: 'gone' });
    await expect(
      engine.send('gone', { type: 'approval_decision', approvalId: 'a', decision: 'deny' }),
    ).rejects.toMatchObject({ code: 'UNKNOWN_RUN' });
  });

  it('stops cleanly when the consumer breaks out early', async () => {
    const engine = new FakeEngine();
    for await (const e of engine.start({ runId: 'brk', threadId: 'thread-brk', prompt: 'slow' }, new AbortController().signal)) {
      if (e.seq === 1) break;
    }
    await expect(
      engine.send('brk', { type: 'approval_decision', approvalId: 'a', decision: 'deny' }),
    ).rejects.toMatchObject({ code: 'UNKNOWN_RUN' });
  });
});
