import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { RunEventPayload } from '@majarra/shared';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { ApprovalNotFoundError } from '../../src/policy/policy-engine.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let pushed: RunEventPayload[];
let threadId: string;

interface Row {
  [k: string]: unknown;
}
const all = (sql: string, ...args: string[]): Row[] => db.prepare(sql).all(...args) as Row[];

function make(extra: Partial<OrchestratorOptions> = {}): Orchestrator {
  const threads = new ThreadStore(db);
  threadId = threads.create({ title: 'Command' }).id;
  return new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: (p) => pushed.push(p), ...extra });
}

async function waitFor(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
}
const approvalIds = (): string[] =>
  pushed.flatMap((p) => (p.event.type === 'approval_request' ? [p.event.approvalId] : []));
const sawApproval = (): boolean => approvalIds().length > 0;
const approvalOf = (runId: string): string => {
  const ev = pushed.find((p) => p.event.runId === runId && p.event.type === 'approval_request');
  if (ev?.event.type !== 'approval_request') throw new Error('no approval');
  return ev.event.approvalId;
};
const assistantText = (): unknown => all("SELECT text FROM message WHERE role = 'assistant'")[0]?.['text'];

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  pushed = [];
});
afterEach(() => db.close());

describe('Orchestrator approvals (P1-B6)', () => {
  it('a recorded shell tool call produces a pending approval', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(sawApproval);

    expect(all('SELECT run_id, tool, input_json, risk_class, status FROM tool_run')).toEqual([
      { run_id: started.runId, tool: 'shell', input_json: '{"command":"dir"}', risk_class: 'high', status: 'pending' },
    ]);
    expect(all('SELECT * FROM approval')).toEqual([]);
    orch.cancel(started.runId);
    await started.done;
  });

  it('Deny means the tool does not run', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(sawApproval);

    await expect(orch.decide(approvalOf(started.runId), 'deny')).resolves.toBe('denied');
    await expect(started.done).resolves.toBe('done');

    expect(assistantText()).toBe('I need to run a command.The command did not run.');
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'denied', decided_by: 'user' }]);
  });

  it('Approve lets the tool run', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(sawApproval);
    await expect(orch.decide(approvalOf(started.runId), 'approve')).resolves.toBe('approved');
    await expect(started.done).resolves.toBe('done');
    expect(assistantText()).toBe('I need to run a command.The command ran.');
    // The FakeEngine reports the tool finished after Approve, so the row moves on to 'done' (P1-B6b).
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'done' }]);
  });

  it('an unanswered approval times out to Deny', async () => {
    const orch = make({ approvalTimeoutMs: 30 });
    const started = orch.send({ threadId, text: 'approval' });
    await expect(started.done).resolves.toBe('done');
    expect(assistantText()).toBe('I need to run a command.The command did not run.');
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'denied', decided_by: 'timeout' }]);
  });

  it('respond() with an approval decision goes through the same gate and is recorded', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(sawApproval);
    await orch.respond(started.runId, { type: 'approval_decision', approvalId: approvalOf(started.runId), decision: 'deny' });
    await started.done;
    expect(all('SELECT decision FROM approval')).toEqual([{ decision: 'denied' }]);
  });

  it('cancelling a run with a pending approval records it as denied', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(sawApproval);
    orch.cancel(started.runId);
    await expect(started.done).resolves.toBe('cancelled');
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
    expect(all('SELECT decided_by FROM approval')).toEqual([{ decided_by: 'run_ended' }]);
    await expect(orch.decide(approvalOf(started.runId), 'approve')).rejects.toBeInstanceOf(ApprovalNotFoundError);
  });

  it('records plain tool calls that need no approval', async () => {
    const orch = make();
    await orch.send({ threadId, text: 'tool_call' }).done;
    expect(all('SELECT tool, status FROM tool_run')).toEqual([{ tool: 'list_files', status: 'pending' }]);
  });

  it('two chats waiting on the same engine approval id are kept apart', async () => {
    const orch = make({ approvalTimeoutMs: 60 });
    const firstThread = threadId;
    const secondThread = new ThreadStore(db).create({ title: 'Second' }).id;
    const first = orch.send({ threadId: firstThread, text: 'approval' });
    const second = orch.send({ threadId: secondThread, text: 'approval' });
    await waitFor(() => approvalIds().length === 2);
    expect(new Set(approvalIds()).size).toBe(2);

    await orch.decide(approvalOf(first.runId), 'approve');
    await expect(first.done).resolves.toBe('done');
    await expect(second.done).resolves.toBe('done');
    expect(all('SELECT decision, decided_by FROM approval ORDER BY decided_by DESC')).toEqual([
      { decision: 'approved', decided_by: 'user' },
      { decision: 'denied', decided_by: 'timeout' },
    ]);
    // The second chat is free again.
    await expect(orch.send({ threadId: secondThread, text: 'hi' }).done).resolves.toBe('done');
  });

  it('respond() refuses an approval decision for another run', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitFor(sawApproval);
    await expect(
      orch.respond('other-run', { type: 'approval_decision', approvalId: approvalOf(started.runId), decision: 'approve' }),
    ).rejects.toBeInstanceOf(ApprovalNotFoundError);
    orch.cancel(started.runId);
    await started.done;
  });
});
