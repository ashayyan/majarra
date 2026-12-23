/**
 * P7-B1 (part three): steering. While a bot works, the person can hand it a short note that it
 * reads at its next step (between tool calls) without the run being stopped. An engine that cannot
 * take input mid-run gets the note through the queue instead. A note never answers an approval.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, RunEventPayload } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeEngine, fakeSteerText } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { QueuedMessages, RunEventLog, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

function fixedClock(start = Date.UTC(2026, 11, 13, 9, 0, 0)) {
  let t = start;
  return () => new Date((t += 1_000));
}

let db: DatabaseSync;
let threads: ThreadStore;
let queue: QueuedMessages;
let log: RunEventLog;
let pushed: RunEventPayload[];
let threadId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  const clock = fixedClock();
  threads = new ThreadStore(db, { now: clock });
  queue = new QueuedMessages(db, { now: clock });
  log = new RunEventLog(db, { now: clock });
  pushed = [];
  threadId = threads.create({ title: 'Steering' }).id;
});
afterEach(() => db.close());

const make = (engine: EngineAdapter = new FakeEngine({ steerable: true }), extra: Partial<OrchestratorOptions> = {}): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine,
    queue,
    now: fixedClock(Date.UTC(2026, 11, 13, 10, 0, 0)),
    onEvent: (p) => pushed.push(p),
    ...extra,
  });

async function waitFor(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
}
const saw = (runId: string, type: EngineEvent['type']): boolean => pushed.some((p) => p.event.runId === runId && p.event.type === type);
const replyOf = (runId: string): string =>
  pushed.flatMap((p) => (p.event.runId === runId && p.event.type === 'text_delta' ? [p.event.text] : [])).join('');
const userRows = (): { text: string; run_id: string | null }[] =>
  db.prepare(`SELECT text, run_id FROM message WHERE thread_id = ? AND role = 'user' ORDER BY created_at, rowid`).all(threadId) as {
    text: string;
    run_id: string | null;
  }[];

describe('steering a live run (P7-B1)', () => {
  it('hands the note to the live run, which reads it at its next step and goes on', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'steer' });
    await waitFor(() => saw(started.runId, 'tool_call'));
    const r = await orch.steer(threadId, 'use the 2025 numbers');
    expect(r).toMatchObject({ outcome: 'steered', runId: started.runId, reason: null, queued: [] });
    expect(r.note?.text).toBe('use the 2025 numbers');
    await expect(started.done).resolves.toBe('done');
    expect(replyOf(started.runId)).toContain(fakeSteerText('use the 2025 numbers'));
    // Stored as the person's message on that run, and shown as a steering note.
    expect(userRows()).toEqual([
      { text: 'steer', run_id: null },
      { text: 'use the 2025 numbers', run_id: started.runId },
    ]);
    const shown = threads.get(threadId)?.messages ?? [];
    expect(shown.find((m) => m.id === r.note?.id)).toMatchObject({ role: 'user', steering: true });
    expect(shown.filter((m) => m.steering === true)).toHaveLength(1);
    // In the run event log too, under the run, and replay shows the same.
    const logged = log.events(threadId).filter((e) => e.kind === 'message' && e.payload['id'] === r.note?.id);
    expect(logged).toEqual([expect.objectContaining({ runId: started.runId })]);
    expect(log.replay(threadId).messages).toEqual(threads.get(threadId)?.messages);
  });

  it('the note is part of the history a later turn is rebuilt from', async () => {
    const prompts: EngineRunRequest[] = [];
    const engine = new FakeEngine({ steerable: true });
    const spy: EngineAdapter = {
      id: 'spy',
      detect: () => engine.detect(),
      send: (runId, input) => engine.send(runId, input),
      start: (request, signal) => {
        prompts.push(request);
        return engine.start(request, signal);
      },
    };
    const orch = make(spy);
    const first = orch.send({ threadId, text: 'steer' });
    await waitFor(() => saw(first.runId, 'tool_call'));
    await orch.steer(threadId, 'note for later');
    await first.done;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(prompts.at(-1)?.history?.map((t) => t.text)).toContain('note for later');
  });

  it('an engine that cannot take input mid-run gets the note through the queue, and says so', async () => {
    const orch = make(new FakeEngine());
    const started = orch.send({ threadId, text: 'steer' });
    await waitFor(() => saw(started.runId, 'tool_call'));
    const r = await orch.steer(threadId, 'after you finish');
    expect(r).toMatchObject({ outcome: 'queued', reason: 'engine', note: null, runId: null });
    expect(r.queued.map((q) => q.text)).toEqual(['after you finish']);
    await started.done;
    // The queue sends it as the next message once the run ends done.
    await waitFor(() => userRows().length === 2);
    expect(userRows()[1]).toEqual({ text: 'after you finish', run_id: null });
  });

  it('with no run live, the note simply goes out as the next message', async () => {
    const orch = make();
    const r = await orch.steer(threadId, 'plain');
    expect(r.outcome).toBe('sent');
    expect(r.runId).not.toBeNull();
    expect(userRows()).toEqual([{ text: 'plain', run_id: null }]);
  });

  it('never stands in for an approval: while one waits nothing is done, and the approval still waits', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(() => saw(started.runId, 'approval_request'));
    const r = await orch.steer(threadId, 'yes, approve it');
    expect(r).toMatchObject({ outcome: 'approval_pending', note: null, runId: null, queued: [] });
    expect(orch.pendingApprovals(threadId)).toHaveLength(1);
    expect(userRows()).toEqual([{ text: 'approval', run_id: null }]);
    expect(db.prepare("SELECT status FROM tool_run").all()).toEqual([{ status: 'pending' }]);
    // The person's own answer still decides it.
    const approval = orch.pendingApprovals(threadId)[0];
    await orch.decide(approval?.approvalId ?? '', 'deny');
    await expect(started.done).resolves.toBe('done');
    expect(db.prepare("SELECT status FROM tool_run").all()).toEqual([{ status: 'denied' }]);
  });

  it('an engine that refuses a note because an approval just arrived leaves nothing behind', async () => {
    // The engine raises its approval between the orchestrator's look and the note.
    const engine = new FakeEngine({ steerable: true });
    const racing: EngineAdapter = {
      id: 'race',
      detect: () => engine.detect(),
      start: (request, signal) => engine.start(request, signal),
      send: async (runId, input) => {
        if (input.type === 'user_text') {
          const { EngineInputError } = await import('../../src/engines/types.js');
          throw new EngineInputError('AWAITING_APPROVAL', 'waiting');
        }
        return engine.send(runId, input);
      },
    };
    const orch = make(racing);
    const started = orch.send({ threadId, text: 'steer' });
    await waitFor(() => saw(started.runId, 'tool_call'));
    const r = await orch.steer(threadId, 'note');
    expect(r.outcome).toBe('approval_pending');
    expect(userRows()).toHaveLength(1);
    expect(orch.queuedMessages(threadId)).toEqual([]);
    await started.done;
  });
});
