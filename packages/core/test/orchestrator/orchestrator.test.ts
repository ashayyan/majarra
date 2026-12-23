import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, RunEventPayload } from '@majarra/shared';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import { CANCEL_DEADLINE_MS, type EngineAdapter, type EngineRunRequest } from '../../src/engines/types.js';
import {
  Orchestrator,
  ThreadBusyError,
  type OrchestratorOptions,
} from '../../src/orchestrator/orchestrator.js';
import { ThreadNotFoundError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

function fixedClock(start = Date.UTC(2026, 11, 10, 9, 0, 0)) {
  let t = start;
  return () => new Date((t += 1_000));
}

let db: DatabaseSync;
let threads: ThreadStore;
let pushed: RunEventPayload[];
let threadId: string;

function make(
  engine: EngineAdapter = new FakeEngine(),
  extra: Pick<OrchestratorOptions, 'model' | 'onRunEnded'> = {},
): Orchestrator {
  return new Orchestrator({
    db,
    threads,
    engine,
    now: fixedClock(Date.UTC(2026, 11, 10, 10, 0, 0)),
    onEvent: (p) => pushed.push(p),
    ...extra,
  });
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db, { now: fixedClock() });
  pushed = [];
  threadId = threads.create({ title: 'Chat' }).id;
});
afterEach(() => db.close());

interface Row {
  [k: string]: unknown;
}
const all = (sql: string, ...args: string[]): Row[] => db.prepare(sql).all(...args) as Row[];

/** Every write, in the order it happened, across the three tables the run touches. */
function timeline(): string[] {
  const rows = [
    ...all('SELECT role, created_at AS at FROM message').map((r) => ({ at: r['at'], what: `message:${String(r['role'])}` })),
    ...all('SELECT started_at AS at FROM run').map((r) => ({ at: r['at'], what: 'run:start' })),
    ...all('SELECT ended_at AS at FROM run WHERE ended_at IS NOT NULL').map((r) => ({ at: r['at'], what: 'run:end' })),
    ...all('SELECT created_at AS at FROM usage_event').map((r) => ({ at: r['at'], what: 'usage' })),
  ];
  return rows.sort((a, b) => String(a.at).localeCompare(String(b.at))).map((r) => r.what);
}

describe('Orchestrator with FakeEngine', () => {
  it('writes message, run and usage rows in order for a plain run', async () => {
    const orch = make(new FakeEngine(), { model: 'fake-model' });
    const started = orch.send({ threadId, text: 'plain' });
    expect(started.message).toMatchObject({ threadId, role: 'user', text: 'plain' });
    await expect(started.done).resolves.toBe('done');

    expect(timeline()).toEqual(['message:user', 'run:start', 'message:assistant', 'usage', 'run:end']);

    const [run] = all('SELECT * FROM run');
    expect(run).toMatchObject({
      id: started.runId,
      thread_id: threadId,
      engine: 'fake',
      model: 'fake-model',
      status: 'done',
      error_code: null,
    });

    const messages = threads.get(threadId)?.messages ?? [];
    expect(messages.map((m) => [m.role, m.text])).toEqual([
      ['user', 'plain'],
      ['assistant', 'Hello! I am a test engine, and this is a short reply.'],
    ]);
    expect(all('SELECT run_id FROM message WHERE role = ?', 'assistant')).toEqual([{ run_id: started.runId }]);

    expect(all('SELECT * FROM usage_event')).toEqual([
      expect.objectContaining({
        run_id: started.runId,
        engine: 'fake',
        model: 'fake-model',
        source: 'result',
        input_tokens: 12,
        output_tokens: 9,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        cost_usd: null,
      }),
    ]);
  });

  it('pushes every event to the renderer side in seq order, tagged with the thread', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'tool_call' });
    await started.done;
    expect(pushed.every((p) => p.threadId === threadId && p.event.runId === started.runId)).toBe(true);
    expect(pushed.map((p) => p.event.seq)).toEqual(pushed.map((_, i) => i));
    expect(pushed.map((p) => p.event.type)).toEqual([
      'text_delta',
      'tool_call',
      'text_delta',
      'usage',
      'result',
    ]);
  });

  it('pushes an event only after its rows are written', async () => {
    const seen: string[] = [];
    const orch = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine(),
      onEvent: (p) => {
        const run = all('SELECT status FROM run')[0];
        const assistant = all('SELECT text FROM message WHERE role = ?', 'assistant')[0];
        const usage = all('SELECT COUNT(*) AS n FROM usage_event')[0];
        seen.push(`${p.event.type}|${String(run?.['status'])}|${String(assistant?.['text'] ?? '')}|${String(usage?.['n'])}`);
      },
    });
    await orch.send({ threadId, text: 'plain' }).done;
    expect(seen).toEqual([
      'text_delta|running|Hello! |0',
      'text_delta|running|Hello! I am a test engine, and this is a short reply.|0',
      'usage|running|Hello! I am a test engine, and this is a short reply.|1',
      'result|done|Hello! I am a test engine, and this is a short reply.|1',
    ]);
  });

  it('records an engine error on the run, keeping the partial text', async () => {
    const orch = make();
    await expect(orch.send({ threadId, text: 'error' }).done).resolves.toBe('error');
    expect(all('SELECT status, error_code FROM run')).toEqual([{ status: 'error', error_code: 'RATE_LIMITED' }]);
    expect(all('SELECT text FROM message WHERE role = ?', 'assistant')).toEqual([{ text: 'One moment…' }]);
    expect(all('SELECT * FROM usage_event')).toEqual([]);
    expect(pushed.at(-1)?.event).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
  });

  it('tells the ledger once per run, after its final rows, whatever the outcome (P1-B5)', async () => {
    const ended: { threadId: string; runId: string; outcome: string; status: unknown }[] = [];
    const orch = make(new FakeEngine(), {
      onRunEnded: (r) => {
        ended.push({ ...r, status: all('SELECT status FROM run WHERE id = ?', r.runId)[0]?.['status'] });
        throw new Error('ledger down');
      },
    });
    const a = orch.send({ threadId, text: 'plain' });
    await expect(a.done).resolves.toBe('done');
    const b = orch.send({ threadId, text: 'error' });
    await expect(b.done).resolves.toBe('error');
    expect(ended).toEqual([
      { threadId, runId: a.runId, outcome: 'done', status: 'done' },
      { threadId, runId: b.runId, outcome: 'error', status: 'error' },
    ]);
  });

  it('cancels a live run within the deadline and marks it cancelled', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'slow' });
    await new Promise((r) => setTimeout(r, 120));
    const t0 = performance.now();
    expect(orch.cancel(started.runId)).toBe(true);
    await expect(started.done).resolves.toBe('cancelled');
    expect(performance.now() - t0).toBeLessThan(CANCEL_DEADLINE_MS);
    expect(all('SELECT status FROM run')).toEqual([{ status: 'cancelled' }]);
    expect(pushed.at(-1)?.event).toMatchObject({ type: 'result', status: 'cancelled' });
    expect(orch.cancel(started.runId)).toBe(false);
  });

  it('passes approval decisions through to the engine', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(() => pushed.some((p) => p.event.type === 'approval_request'));
    const request = pushed.find((p) => p.event.type === 'approval_request')?.event;
    const approvalId = request?.type === 'approval_request' ? request.approvalId : '';
    await orch.respond(started.runId, { type: 'approval_decision', approvalId, decision: 'approve' });
    await expect(started.done).resolves.toBe('done');
    expect(all('SELECT text FROM message WHERE role = ?', 'assistant')).toEqual([
      { text: 'I need to run a command.The command ran.' },
    ]);
  });

  it('allows one live run per thread', async () => {
    const orch = make();
    const first = orch.send({ threadId, text: 'slow' });
    expect(() => orch.send({ threadId, text: 'again' })).toThrow(ThreadBusyError);
    expect(all('SELECT COUNT(*) AS n FROM message')).toEqual([{ n: 1 }]);
    orch.cancel(first.runId);
    await first.done;
    await expect(orch.send({ threadId, text: 'plain' }).done).resolves.toBe('done');
  });

  it('writes nothing for an unknown thread', () => {
    const orch = make();
    expect(() => orch.send({ threadId: '00000000-0000-4000-8000-000000000000', text: 'x' })).toThrow(
      ThreadNotFoundError,
    );
    expect(all('SELECT COUNT(*) AS n FROM run')).toEqual([{ n: 0 }]);
    expect(pushed).toEqual([]);
  });

  it('cancelAll ends every live run', async () => {
    const orch = make();
    const other = threads.create({ title: 'b' }).id;
    const a = orch.send({ threadId, text: 'slow' });
    const b = orch.send({ threadId: other, text: 'slow' });
    await orch.cancelAll();
    await expect(Promise.all([a.done, b.done])).resolves.toEqual(['cancelled', 'cancelled']);
  });

  it('abortAll marks live runs cancelled synchronously, so the store can close right after (app quit)', async () => {
    const orch = make();
    const a = orch.send({ threadId, text: 'slow' });
    orch.abortAll();
    expect(all('SELECT status, ended_at FROM run')).toEqual([{ status: 'cancelled', ended_at: expect.any(String) }]);
    db.close();
    db = openDatabase(':memory:'); // afterEach closes this one
    // The drive loop may still wake up after the store closed; it must settle, never reject.
    await expect(a.done).resolves.toMatch(/^(cancelled|error)$/);
    orch.abortAll();
  });
});

describe('Orchestrator gives the engine the thread and its history (P1.5-B1)', () => {
  /** FakeEngine that records every request it gets. */
  function recording(): { engine: EngineAdapter; requests: EngineRunRequest[]; closed: () => number } {
    const fake = new FakeEngine();
    const requests: EngineRunRequest[] = [];
    let closes = 0;
    return {
      requests,
      closed: () => closes,
      engine: {
        id: fake.id,
        detect: () => fake.detect(),
        send: (runId, input) => fake.send(runId, input),
        start: (request, signal) => {
          requests.push(request);
          return fake.start(request, signal);
        },
        closeAll: async () => {
          closes += 1;
        },
      },
    };
  }

  it('passes threadId, and the earlier user/assistant turns without the current message', async () => {
    const { engine, requests } = recording();
    const orch = make(engine);
    await orch.send({ threadId, text: 'plain' }).done;
    await orch.send({ threadId, text: 'tool_call' }).done;

    expect(requests[0]).toMatchObject({ threadId, prompt: 'plain', history: [] });
    expect(requests[1]).toMatchObject({
      threadId,
      prompt: 'tool_call',
      history: [
        { role: 'user', text: 'plain' },
        { role: 'assistant', text: 'Hello! I am a test engine, and this is a short reply.' },
      ],
    });
  });

  it('history holds only this thread, oldest first', async () => {
    const { engine, requests } = recording();
    const orch = make(engine);
    const other = threads.create({ title: 'b' }).id;
    await orch.send({ threadId: other, text: 'plain' }).done;
    await orch.send({ threadId, text: 'error' }).done;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(requests[2]?.threadId).toBe(threadId);
    expect(requests[2]?.history?.map((h) => [h.role, h.text])).toEqual([
      ['user', 'error'],
      ['assistant', 'One moment…'],
    ]);
  });

  it('abortAll also closes the engine processes (app quit kill switch)', () => {
    const { engine, closed } = recording();
    const orch = make(engine);
    orch.send({ threadId, text: 'slow' });
    orch.abortAll();
    expect(closed()).toBe(1);
  });
});

describe('Orchestrator guards against a misbehaving engine', () => {
  function scripted(events: (req: EngineRunRequest) => unknown[], opts: { throwAfter?: boolean } = {}): EngineAdapter {
    return {
      id: 'scripted',
      detect: async () => ({ state: 'ready' }),
      send: async () => undefined,
      async *start(req: EngineRunRequest) {
        for (const e of events(req)) yield e as EngineEvent;
        if (opts.throwAfter) throw new Error('boom with C:\\Users\\secret path');
      },
    };
  }

  it('turns an out-of-order seq into INVALID_OUTPUT and stops', async () => {
    const orch = make(
      scripted((r) => [
        { type: 'text_delta', runId: r.runId, seq: 0, text: 'a' },
        { type: 'text_delta', runId: r.runId, seq: 5, text: 'b' },
      ]),
    );
    await expect(orch.send({ threadId, text: 'x' }).done).resolves.toBe('error');
    expect(all('SELECT status, error_code FROM run')).toEqual([{ status: 'error', error_code: 'INVALID_OUTPUT' }]);
    expect(pushed.map((p) => [p.event.seq, p.event.type])).toEqual([
      [0, 'text_delta'],
      [1, 'error'],
    ]);
  });

  it('rejects events for another run id or failing the schema', async () => {
    const orch = make(scripted(() => [{ type: 'text_delta', runId: 'someone-else', seq: 0, text: 'a' }]));
    await orch.send({ threadId, text: 'x' }).done;
    expect(all('SELECT error_code FROM run')).toEqual([{ error_code: 'INVALID_OUTPUT' }]);
    expect(pushed.map((p) => p.event.type)).toEqual(['error']);
    expect(all('SELECT COUNT(*) AS n FROM message WHERE role = ?', 'assistant')).toEqual([{ n: 0 }]);
  });

  it('closes a stream that ends without a terminal event as ENGINE_CRASHED', async () => {
    const orch = make(scripted((r) => [{ type: 'text_delta', runId: r.runId, seq: 0, text: 'a' }]));
    await expect(orch.send({ threadId, text: 'x' }).done).resolves.toBe('error');
    expect(all('SELECT error_code FROM run')).toEqual([{ error_code: 'ENGINE_CRASHED' }]);
    expect(pushed.at(-1)?.event).toMatchObject({ type: 'error', seq: 1, code: 'ENGINE_CRASHED', retryable: true });
  });

  it('closes a stream that throws as ENGINE_CRASHED without leaking the error text', async () => {
    const orch = make(scripted(() => [], { throwAfter: true }));
    await expect(orch.send({ threadId, text: 'x' }).done).resolves.toBe('error');
    expect(JSON.stringify(pushed)).not.toContain('secret');
    expect(pushed.map((p) => p.event)).toEqual([
      expect.objectContaining({ type: 'error', seq: 0, code: 'ENGINE_CRASHED' }),
    ]);
  });

  it('settles done as error instead of rejecting when the store fails mid-run', async () => {
    const own = openDatabase(':memory:');
    runMigrations(own);
    const ownThreads = new ThreadStore(own);
    const id = ownThreads.create({ title: 't' }).id;
    const orch = new Orchestrator({
      db: own,
      threads: ownThreads,
      engine: scripted((r) => {
        own.exec('DROP TABLE usage_event');
        return [{ type: 'usage', runId: r.runId, seq: 0, inputTokens: 1, outputTokens: 1 }];
      }),
      onEvent: () => undefined,
    });
    await expect(orch.send({ threadId: id, text: 'x' }).done).resolves.toBe('error');
    own.close();
  });

  it('keeps the model an engine says it used when the run asked for none (P5-B5)', async () => {
    const orch = make(scripted((r) => [{ type: 'usage', runId: r.runId, seq: 0, inputTokens: 1, outputTokens: 1, model: 'gpt-5.1-codex' }]));
    await orch.send({ threadId, text: 'x' }).done;
    expect(db.prepare('SELECT model FROM usage_event').all()).toEqual([{ model: 'gpt-5.1-codex' }]);
  });

  it('keeps going when the renderer sink throws', async () => {
    const orch = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine(),
      onEvent: () => {
        throw new Error('window gone');
      },
    });
    await expect(orch.send({ threadId, text: 'plain' }).done).resolves.toBe('done');
  });
});

async function waitFor(check: () => boolean, ms = 2_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}
