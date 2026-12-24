import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, RunEventPayload } from '@majarra/shared';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter } from '../../src/engines/types.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { ThreadNotFoundError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let pushed: RunEventPayload[];
let threads: ThreadStore;
let threadId: string;

function make(extra: Partial<OrchestratorOptions> = {}): Orchestrator {
  threads = new ThreadStore(db);
  threadId = threads.create({ title: 'Command' }).id;
  return new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: (p) => pushed.push(p), ...extra });
}

async function waitFor(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
}
const approvalsOf = (runId: string): string[] =>
  pushed.flatMap((p) => (p.event.runId === runId && p.event.type === 'approval_request' ? [p.event.approvalId] : []));

/**
 * Raises two approvals, then waits until `release` is called and ends the way it was told:
 * a completed result, or a thrown stream (an engine crash).
 */
function gatedEngine(): { engine: EngineAdapter; release: (end: 'crash' | 'complete') => void } {
  let release: (end: 'crash' | 'complete') => void = () => undefined;
  const gate = new Promise<'crash' | 'complete'>((resolve) => {
    release = resolve;
  });
  const engine: EngineAdapter = {
    id: 'gated',
    detect: async () => ({ state: 'ready', version: '1' }),
    send: async () => undefined,
    async *start(request): AsyncIterable<EngineEvent> {
      const { runId } = request;
      yield { type: 'tool_call', runId, seq: 0, toolCallId: 'tc-a', name: 'Bash', input: { command: 'ls', token: 'sk-secret' } };
      yield {
        type: 'approval_request',
        runId,
        seq: 1,
        approvalId: 'eng-a',
        toolCallId: 'tc-a',
        tool: 'Bash',
        summary: 'ls',
        risk: 'high',
      };
      yield {
        type: 'approval_request',
        runId,
        seq: 2,
        approvalId: 'eng-b',
        toolCallId: 'tc-b',
        tool: 'Write',
        summary: 'notes.txt',
        risk: 'medium',
      };
      if ((await gate) === 'crash') throw new Error('engine died');
      yield { type: 'result', runId, seq: 3, status: 'completed' };
    },
  };
  return { engine, release: (end) => release(end) };
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  pushed = [];
});
afterEach(() => db.close());

describe('Orchestrator.pendingApprovals (P1-B9)', () => {
  it('lists a waiting approval of the thread with the fields its card shows', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(() => approvalsOf(started.runId).length === 1);

    expect(orch.pendingApprovals(threadId)).toEqual([
      {
        approvalId: approvalsOf(started.runId)[0],
        runId: started.runId,
        toolCallId: 'tc-shell',
        tool: 'shell',
        summary: 'dir',
        risk: 'high',
      },
    ]);
    orch.cancel(started.runId);
    await started.done;
  });

  it('lists approvals in the order they were raised and never carries the tool input', async () => {
    const { engine, release } = gatedEngine();
    const orch = make({ engine });
    const started = orch.send({ threadId, text: 'go' });
    await waitFor(() => approvalsOf(started.runId).length === 2);

    const listed = orch.pendingApprovals(threadId);
    expect(listed.map((a) => a.approvalId)).toEqual(approvalsOf(started.runId));
    expect(listed.map((a) => a.tool)).toEqual(['Bash', 'Write']);
    expect(JSON.stringify(listed)).not.toContain('sk-secret');
    release('complete');
    await started.done;
  });

  it('names the chats that wait for the person, each once, for the tray', async () => {
    const { engine, release } = gatedEngine();
    const orch = make({ engine });
    expect(orch.waitingThreadIds()).toEqual([]);
    const started = orch.send({ threadId, text: 'go' });
    await waitFor(() => approvalsOf(started.runId).length === 2);
    expect(orch.waitingThreadIds()).toEqual([threadId]);

    for (const id of approvalsOf(started.runId)) await orch.decide(id, 'deny');
    expect(orch.waitingThreadIds()).toEqual([]);
    release('complete');
    await started.done;
  });

  it('does not list a decided approval', async () => {
    const { engine, release } = gatedEngine();
    const orch = make({ engine });
    const started = orch.send({ threadId, text: 'go' });
    await waitFor(() => approvalsOf(started.runId).length === 2);

    await orch.decide(approvalsOf(started.runId)[0] ?? '', 'deny');
    expect(orch.pendingApprovals(threadId).map((a) => a.approvalId)).toEqual([approvalsOf(started.runId)[1]]);
    release('complete');
    await started.done;
  });

  it('does not list an approval that timed out to Deny', async () => {
    const { engine, release } = gatedEngine();
    const orch = make({ engine, approvalTimeoutMs: 20 });
    const started = orch.send({ threadId, text: 'go' });
    await waitFor(() => approvalsOf(started.runId).length === 2);
    await waitFor(() => orch.pendingApprovals(threadId).length === 0);

    expect(db.prepare('SELECT decided_by FROM approval').all()).toEqual([
      { decided_by: 'timeout' },
      { decided_by: 'timeout' },
    ]);
    release('complete');
    await started.done;
  });

  it('does not list approvals of a cancelled run', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(() => approvalsOf(started.runId).length === 1);
    orch.cancel(started.runId);
    await expect(started.done).resolves.toBe('cancelled');
    expect(orch.pendingApprovals(threadId)).toEqual([]);
  });

  it('stops listing a run the moment it is cancelled, before it settles', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(() => approvalsOf(started.runId).length === 1);
    orch.cancel(started.runId);
    expect(orch.pendingApprovals(threadId)).toEqual([]);
    await started.done;
  });

  it('does not list approvals of a run whose engine crashed', async () => {
    const { engine, release } = gatedEngine();
    const orch = make({ engine });
    const started = orch.send({ threadId, text: 'go' });
    await waitFor(() => approvalsOf(started.runId).length === 2);
    release('crash');
    await expect(started.done).resolves.toBe('error');
    expect(orch.pendingApprovals(threadId)).toEqual([]);
  });

  it('does not list approvals after abortAll (app quit)', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(() => approvalsOf(started.runId).length === 1);
    orch.abortAll();
    expect(orch.pendingApprovals(threadId)).toEqual([]);
    await started.done;
  });

  it("does not list another thread's approvals", async () => {
    const orch = make();
    const other = threads.create({ title: 'Other' }).id;
    const started = orch.send({ threadId: other, text: 'approval' });
    await waitFor(() => approvalsOf(started.runId).length === 1);

    expect(orch.pendingApprovals(threadId)).toEqual([]);
    expect(orch.pendingApprovals(other)).toHaveLength(1);
    orch.cancel(started.runId);
    await started.done;
  });

  it('answers an empty list for a thread with no live run', () => {
    const orch = make();
    expect(orch.pendingApprovals(threadId)).toEqual([]);
  });

  it('throws ThreadNotFoundError for an unknown thread', () => {
    const orch = make();
    expect(() => orch.pendingApprovals('00000000-0000-4000-8000-000000000000')).toThrow(ThreadNotFoundError);
  });
});
