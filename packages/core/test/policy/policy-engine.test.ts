import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineInput } from '@majarra/shared';
import {
  APPROVAL_TIMEOUT_MS,
  ApprovalNotFoundError,
  PolicyEngine,
  type PolicyEngineOptions,
} from '../../src/policy/policy-engine.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let sent: { runId: string; input: EngineInput }[];
let ids: number;
const RUN = 'run-1';

interface Row {
  [k: string]: unknown;
}
const all = (sql: string, ...args: string[]): Row[] => db.prepare(sql).all(...args) as Row[];

function make(extra: Partial<PolicyEngineOptions> = {}): PolicyEngine {
  return new PolicyEngine({
    db,
    send: async (runId, input) => {
      sent.push({ runId, input });
    },
    now: () => new Date(Date.UTC(2026, 11, 10, 12, 0, 0)),
    newId: () => `id-${++ids}`,
    ...extra,
  });
}

const shellCall = { toolCallId: 'tc-shell', name: 'Bash', input: { command: 'rm -rf build' } };
const shellApproval = { approvalId: 'ap-shell', toolCallId: 'tc-shell', tool: 'Bash', risk: 'high' as const };

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  const threadId = new ThreadStore(db).create({ title: 't' }).id;
  db.prepare(
    "INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', 'running', '2026-12-10T12:00:00.000Z')",
  ).run(RUN, threadId);
  sent = [];
  ids = 0;
});
afterEach(() => {
  vi.useRealTimers();
  db.close();
});

describe('PolicyEngine v0', () => {
  it('records a shell tool call and its approval request as a pending tool_run, with no decision yet', () => {
    const policy = make();
    policy.recordToolCall(RUN, shellCall);
    policy.requestApproval(RUN, shellApproval);

    expect(all('SELECT run_id, tool, input_json, risk_class, status FROM tool_run')).toEqual([
      { run_id: RUN, tool: 'Bash', input_json: '{"command":"rm -rf build"}', risk_class: 'high', status: 'pending' },
    ]);
    expect(all('SELECT * FROM approval')).toEqual([]);
    expect(sent).toEqual([]);
    expect(policy.isPending('ap-shell')).toBe(true);
  });

  it('creates the tool_run when an approval request arrives without a tool call first', () => {
    const policy = make();
    policy.requestApproval(RUN, shellApproval);
    expect(all('SELECT tool, input_json, risk_class, status FROM tool_run')).toEqual([
      { tool: 'Bash', input_json: null, risk_class: 'high', status: 'pending' },
    ]);
  });

  it('Deny records the decision and tells the engine to deny, so the tool never runs', async () => {
    const policy = make();
    policy.recordToolCall(RUN, shellCall);
    policy.requestApproval(RUN, shellApproval);

    await expect(policy.decide('ap-shell', 'deny')).resolves.toBe('denied');

    expect(sent).toEqual([{ runId: RUN, input: { type: 'approval_decision', approvalId: 'ap-shell', decision: 'deny' } }]);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'denied', decided_by: 'user' }]);
    expect(policy.isPending('ap-shell')).toBe(false);
  });

  it('Approve records the decision and lets the engine run the tool', async () => {
    const policy = make();
    policy.requestApproval(RUN, shellApproval);
    await expect(policy.decide('ap-shell', 'approve')).resolves.toBe('approved');
    expect(sent.map((s) => s.input)).toEqual([{ type: 'approval_decision', approvalId: 'ap-shell', decision: 'approve' }]);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'approved' }]);
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'approved', decided_by: 'user' }]);
  });

  it('decides each approval once; unknown or already decided ids throw ApprovalNotFoundError', async () => {
    const policy = make();
    policy.requestApproval(RUN, shellApproval);
    await policy.decide('ap-shell', 'deny');
    await expect(policy.decide('ap-shell', 'approve')).rejects.toBeInstanceOf(ApprovalNotFoundError);
    await expect(policy.decide('nope', 'approve')).rejects.toBeInstanceOf(ApprovalNotFoundError);
    expect(sent).toHaveLength(1);
    expect(all('SELECT COUNT(*) AS n FROM approval')).toEqual([{ n: 1 }]);
  });

  it('an unanswered approval times out to Deny', async () => {
    vi.useFakeTimers();
    const policy = make({ timeoutMs: 1_000 });
    policy.requestApproval(RUN, shellApproval);

    await vi.advanceTimersByTimeAsync(999);
    expect(sent).toEqual([]);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'pending' }]);

    await vi.advanceTimersByTimeAsync(1);
    expect(sent.map((s) => s.input)).toEqual([{ type: 'approval_decision', approvalId: 'ap-shell', decision: 'deny' }]);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'denied', decided_by: 'timeout' }]);
    await expect(policy.decide('ap-shell', 'approve')).rejects.toBeInstanceOf(ApprovalNotFoundError);
  });

  it('a decision in time cancels the timeout', async () => {
    vi.useFakeTimers();
    const policy = make({ timeoutMs: 1_000 });
    policy.requestApproval(RUN, shellApproval);
    await policy.decide('ap-shell', 'approve');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toHaveLength(1);
    expect(all('SELECT decided_by FROM approval')).toEqual([{ decided_by: 'user' }]);
  });

  it('defaults to a five minute timeout', () => {
    expect(APPROVAL_TIMEOUT_MS).toBe(300_000);
  });

  it('endRun denies what is still pending without calling the engine, and stops its timer', async () => {
    vi.useFakeTimers();
    const policy = make({ timeoutMs: 1_000 });
    policy.requestApproval(RUN, shellApproval);
    policy.endRun(RUN);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toEqual([]);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'denied', decided_by: 'run_ended' }]);
    expect(policy.isPending('ap-shell')).toBe(false);
  });

  it('still records the decision when the engine no longer has the run', async () => {
    const policy = make({ send: () => Promise.reject(new Error('gone')) });
    policy.requestApproval(RUN, shellApproval);
    await expect(policy.decide('ap-shell', 'deny')).resolves.toBe('denied');
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
  });

  it('keeps oversized tool input out of the database', () => {
    const policy = make();
    policy.recordToolCall(RUN, { toolCallId: 'tc-big', name: 'Write', input: { content: 'x'.repeat(20_000) } });
    expect(all('SELECT input_json FROM tool_run')).toEqual([{ input_json: '{"truncated":true}' }]);
  });
});
