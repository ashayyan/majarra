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
const RUN2 = 'run-2';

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
const shellApproval = {
  approvalId: 'ap-shell',
  toolCallId: 'tc-shell',
  tool: 'Bash',
  summary: 'rm -rf build',
  risk: 'high' as const,
};

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  const threadId = new ThreadStore(db).create({ title: 't' }).id;
  db.prepare(
    "INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', 'running', '2026-12-10T12:00:00.000Z')",
  ).run(RUN, threadId);
  db.prepare(
    "INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', 'running', '2026-12-10T12:00:00.000Z')",
  ).run(RUN2, threadId);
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
    const ap = policy.requestApproval(RUN, shellApproval);

    expect(all('SELECT run_id, tool, input_json, risk_class, status FROM tool_run')).toEqual([
      { run_id: RUN, tool: 'Bash', input_json: '{"command":"rm -rf build"}', risk_class: 'high', status: 'pending' },
    ]);
    expect(all('SELECT * FROM approval')).toEqual([]);
    expect(sent).toEqual([]);
    expect(policy.isPending(ap)).toBe(true);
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
    const ap = policy.requestApproval(RUN, shellApproval);

    await expect(policy.decide(ap, 'deny')).resolves.toBe('denied');

    expect(sent).toEqual([{ runId: RUN, input: { type: 'approval_decision', approvalId: 'ap-shell', decision: 'deny' } }]);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'denied', decided_by: 'user' }]);
    expect(policy.isPending(ap)).toBe(false);
  });

  it('Approve records the decision and lets the engine run the tool', async () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    await expect(policy.decide(ap, 'approve')).resolves.toBe('approved');
    expect(sent.map((s) => s.input)).toEqual([{ type: 'approval_decision', approvalId: 'ap-shell', decision: 'approve' }]);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'approved' }]);
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'approved', decided_by: 'user' }]);
  });

  it('decides each approval once; unknown or already decided ids throw ApprovalNotFoundError', async () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    await policy.decide(ap, 'deny');
    await expect(policy.decide(ap, 'approve')).rejects.toBeInstanceOf(ApprovalNotFoundError);
    await expect(policy.decide('nope', 'approve')).rejects.toBeInstanceOf(ApprovalNotFoundError);
    expect(sent).toHaveLength(1);
    expect(all('SELECT COUNT(*) AS n FROM approval')).toEqual([{ n: 1 }]);
  });

  it('an unanswered approval times out to Deny', async () => {
    vi.useFakeTimers();
    const policy = make({ timeoutMs: 1_000 });
    const ap = policy.requestApproval(RUN, shellApproval);

    await vi.advanceTimersByTimeAsync(999);
    expect(sent).toEqual([]);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'pending' }]);

    await vi.advanceTimersByTimeAsync(1);
    expect(sent.map((s) => s.input)).toEqual([{ type: 'approval_decision', approvalId: 'ap-shell', decision: 'deny' }]);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'denied', decided_by: 'timeout' }]);
    await expect(policy.decide(ap, 'approve')).rejects.toBeInstanceOf(ApprovalNotFoundError);
  });

  it('a decision in time cancels the timeout', async () => {
    vi.useFakeTimers();
    const policy = make({ timeoutMs: 1_000 });
    const ap = policy.requestApproval(RUN, shellApproval);
    await policy.decide(ap, 'approve');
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
    const ap = policy.requestApproval(RUN, shellApproval);
    policy.endRun(RUN);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toEqual([]);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'denied', decided_by: 'run_ended' }]);
    expect(policy.isPending(ap)).toBe(false);
  });

  it('still records the decision when the engine no longer has the run', async () => {
    const policy = make({ send: () => Promise.reject(new Error('gone')) });
    const ap = policy.requestApproval(RUN, shellApproval);
    await expect(policy.decide(ap, 'deny')).resolves.toBe('denied');
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
  });

  it('keeps oversized tool input out of the database', () => {
    const policy = make();
    policy.recordToolCall(RUN, { toolCallId: 'tc-big', name: 'Write', input: { content: 'x'.repeat(20_000) } });
    expect(all('SELECT input_json FROM tool_run')).toEqual([{ input_json: '{"truncated":true}' }]);
  });

  it('gives each approval its own id and answers the engine with the engine\'s id', async () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    expect(ap).not.toBe('ap-shell');
    expect(policy.isPending('ap-shell')).toBe(false);
    await expect(policy.decide('ap-shell', 'deny')).rejects.toBeInstanceOf(ApprovalNotFoundError);
    await policy.decide(ap, 'deny');
    expect(sent).toEqual([{ runId: RUN, input: { type: 'approval_decision', approvalId: 'ap-shell', decision: 'deny' } }]);
  });

  it('keeps two runs that reuse the same engine approval id apart, each with its own timeout', async () => {
    vi.useFakeTimers();
    const policy = make({ timeoutMs: 1_000 });
    const first = policy.requestApproval(RUN, shellApproval);
    const second = policy.requestApproval(RUN2, shellApproval);
    expect(second).not.toBe(first);
    expect(policy.isPending(first)).toBe(true);
    expect(policy.isPending(second)).toBe(true);

    await policy.decide(first, 'approve');
    await vi.advanceTimersByTimeAsync(1_000);

    expect(sent).toEqual([
      { runId: RUN, input: { type: 'approval_decision', approvalId: 'ap-shell', decision: 'approve' } },
      { runId: RUN2, input: { type: 'approval_decision', approvalId: 'ap-shell', decision: 'deny' } },
    ]);
    expect(all('SELECT decision, decided_by FROM approval ORDER BY decided_by DESC')).toEqual([
      { decision: 'approved', decided_by: 'user' },
      { decision: 'denied', decided_by: 'timeout' },
    ]);
  });

  it('ignores a repeated approval request from the same run', () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    expect(policy.requestApproval(RUN, shellApproval)).toBe(ap);
    expect(all('SELECT COUNT(*) AS n FROM tool_run')).toEqual([{ n: 1 }]);
  });

  it('only decides for the run it belongs to when a run id is given', async () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    await expect(policy.decide(ap, 'approve', RUN2)).rejects.toBeInstanceOf(ApprovalNotFoundError);
    expect(policy.isPending(ap)).toBe(true);
    await expect(policy.decide(ap, 'approve', RUN)).resolves.toBe('approved');
  });

  it('an Approve that cannot be recorded is sent as Deny and reported as denied', async () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    db.exec('DROP TABLE approval');

    await expect(policy.decide(ap, 'approve')).resolves.toBe('denied');

    expect(sent.map((s) => s.input)).toEqual([{ type: 'approval_decision', approvalId: 'ap-shell', decision: 'deny' }]);
    expect(all('SELECT status FROM tool_run')).not.toEqual([{ status: 'approved' }]);
    expect(policy.isPending(ap)).toBe(false);
  });

  it('writes the tool_run status and the approval row together or not at all', async () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    db.exec('DROP TABLE approval');
    await policy.decide(ap, 'approve');
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'pending' }]);
  });

  it('joins a transaction the caller already has open instead of committing or rolling it back', async () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    db.exec('BEGIN');
    db.prepare("UPDATE run SET status = 'done' WHERE id = ?").run(RUN2);

    await expect(policy.decide(ap, 'approve')).resolves.toBe('approved');
    expect(all('SELECT status FROM run WHERE id = ?', RUN2)).toEqual([{ status: 'done' }]);
    db.exec('ROLLBACK');

    // The caller's rollback undoes both its own work and the decision written inside it.
    expect(all('SELECT status FROM run WHERE id = ?', RUN2)).toEqual([{ status: 'running' }]);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'pending' }]);
    expect(all('SELECT * FROM approval')).toEqual([]);
  });

  it('a failed write inside an open transaction undoes only its own rows and leaves the caller\'s work', async () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    db.exec('BEGIN');
    db.prepare("UPDATE run SET status = 'done' WHERE id = ?").run(RUN2);
    db.exec('DROP TABLE approval');

    await expect(policy.decide(ap, 'approve')).resolves.toBe('denied');
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'pending' }]);
    db.exec('COMMIT');

    expect(all('SELECT status FROM run WHERE id = ?', RUN2)).toEqual([{ status: 'done' }]);
    expect(sent.map((x) => x.input)).toEqual([{ type: 'approval_decision', approvalId: 'ap-shell', decision: 'deny' }]);
  });
});

describe('PolicyEngine completeToolCall (P1-B6b)', () => {
  it('moves an approved tool_run to done once the tool finished; the approval row keeps the decision', async () => {
    const policy = make();
    policy.recordToolCall(RUN, shellCall);
    const ap = policy.requestApproval(RUN, shellApproval);
    await policy.decide(ap, 'approve');

    expect(policy.completeToolCall(RUN, 'tc-shell', 'done')).toBe(true);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'done' }]);
    expect(all('SELECT decision FROM approval')).toEqual([{ decision: 'approved' }]);
  });

  it('records a tool that failed while running as error', async () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    await policy.decide(ap, 'approve');
    expect(policy.completeToolCall(RUN, 'tc-shell', 'error')).toBe(true);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'error' }]);
  });

  it('never moves a denied tool_run', async () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    await policy.decide(ap, 'deny');
    // Claude reports the denial itself as an is_error tool_result.
    expect(policy.completeToolCall(RUN, 'tc-shell', 'error')).toBe(false);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
  });

  it('never moves a tool still waiting on the user', () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    expect(policy.completeToolCall(RUN, 'tc-shell', 'done')).toBe(false);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'pending' }]);
    expect(policy.isPending(ap)).toBe(true);
  });

  it('ignores unknown tool calls and calls from another run', async () => {
    const policy = make();
    const ap = policy.requestApproval(RUN, shellApproval);
    await policy.decide(ap, 'approve');
    expect(policy.completeToolCall(RUN, 'tc-other', 'done')).toBe(false);
    expect(policy.completeToolCall(RUN2, 'tc-shell', 'done')).toBe(false);
    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'approved' }]);
  });
});

describe('PolicyEngine.review: approval levels (P2-B8)', () => {
  const WS = '/ws';
  const todoCall = { toolCallId: 'tc-todo', name: 'TodoWrite', input: { todos: [] } };
  const todoApproval = { approvalId: 'ap-todo', toolCallId: 'tc-todo', tool: 'TodoWrite', summary: 'todo', risk: 'medium' as const };
  const threadOf = (): string => (all('SELECT thread_id FROM run WHERE id = ?', RUN)[0]?.['thread_id'] as string);

  it('a run that never got a level is judged ask_risky: it asks', async () => {
    const policy = make();
    policy.recordToolCall(RUN, todoCall);
    const review = await policy.review(RUN, todoApproval);
    expect(review.verdict.action).toBe('ask');
    expect(policy.isPending(review.approvalId)).toBe(true);
    expect(sent).toEqual([]);
    policy.endRun(RUN);
  });

  it('just_do_it allows a medium call: approved by policy, engine told at once, nothing pending', async () => {
    const policy = make();
    policy.beginRun(RUN, { level: 'just_do_it', tainted: false, workspaceDirs: [WS] });
    policy.recordToolCall(RUN, todoCall);
    const review = await policy.review(RUN, todoApproval);
    expect(review).toMatchObject({ verdict: { action: 'allow' }, outcome: 'approved' });
    expect(policy.isPending(review.approvalId)).toBe(false);
    expect(policy.pendingFor(RUN)).toEqual([]);
    expect(sent).toEqual([{ runId: RUN, input: { type: 'approval_decision', approvalId: 'ap-todo', decision: 'approve' } }]);
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'approved', decided_by: 'policy' }]);
  });

  it('just_do_it asks when the input was never announced, or announced under another tool name', async () => {
    const policy = make();
    policy.beginRun(RUN, { level: 'just_do_it', tainted: false, workspaceDirs: [WS] });
    expect((await policy.review(RUN, todoApproval)).verdict).toMatchObject({ action: 'ask', floor: 'unknown_input' });
    policy.recordToolCall(RUN, { ...todoCall, toolCallId: 'tc-2', name: 'Other' });
    const swapped = await policy.review(RUN, { ...todoApproval, approvalId: 'ap-2', toolCallId: 'tc-2' });
    expect(swapped.verdict).toMatchObject({ action: 'ask', floor: 'unknown_input' });
    policy.endRun(RUN);
  });

  it('an allowed approve that cannot be recorded is sent as Deny', async () => {
    const policy = make();
    policy.beginRun(RUN, { level: 'just_do_it', tainted: false, workspaceDirs: [WS] });
    policy.recordToolCall(RUN, todoCall);
    db.exec("CREATE TRIGGER no_approval BEFORE INSERT ON approval WHEN NEW.decided_by = 'policy' BEGIN SELECT RAISE(ABORT, 'nope'); END");
    const review = await policy.review(RUN, todoApproval);
    expect(review.outcome).toBe('denied');
    expect(sent.at(-1)?.input).toMatchObject({ decision: 'deny' });
  });

  it('a web fetch the engine ran unasked taints the run, and the thread for later runs', async () => {
    const policy = make();
    policy.beginRun(RUN, { level: 'just_do_it', tainted: false, workspaceDirs: [WS] });
    policy.recordToolCall(RUN, { toolCallId: 'tc-web', name: 'WebFetch', input: { url: 'https://example.com' } });
    expect(policy.isTainted(RUN)).toBe(false);
    expect(policy.completeToolCall(RUN, 'tc-web', 'done')).toBe(true);
    expect(policy.isTainted(RUN)).toBe(true);
    policy.recordToolCall(RUN, todoCall);
    expect((await policy.review(RUN, todoApproval)).verdict.action).toBe('ask');
    policy.endRun(RUN);
    expect(policy.threadTainted(threadOf())).toBe(true);
  });

  it('a thread whose only untrusted call was denied is not tainted', async () => {
    const policy = make();
    policy.recordToolCall(RUN, { toolCallId: 'tc-web', name: 'mcp__web__get', input: {} });
    const review = await policy.review(RUN, { approvalId: 'ap-web', toolCallId: 'tc-web', tool: 'mcp__web__get', summary: 'x', risk: 'medium' });
    await policy.decide(review.approvalId, 'deny');
    expect(policy.threadTainted(threadOf())).toBe(false);
  });
});

describe('PolicyEngine.review: connector tools (P6-B4)', () => {
  const WS = '/ws';
  const ask = (tool: string, id: string) => ({ approvalId: `ap-${id}`, toolCallId: `tc-${id}`, tool, summary: tool, risk: 'medium' as const });
  const trusted = (tool: string) =>
    tool.startsWith('mcp__tested__') ? { hints: { readOnly: true }, trusted: true } : { hints: { readOnly: true }, trusted: false };

  it('a connector read goes ahead under just_do_it on a tainted thread; a send asks', async () => {
    const policy = make();
    policy.beginRun(RUN, { level: 'just_do_it', tainted: true, workspaceDirs: [WS] });
    policy.recordToolCall(RUN, { toolCallId: 'tc-r', name: 'mcp__gmail__search_threads', input: { query: 'invoice' } });
    expect((await policy.review(RUN, ask('mcp__gmail__search_threads', 'r'))).verdict).toEqual({ action: 'allow', risk: 'low', floor: null });
    policy.recordToolCall(RUN, { toolCallId: 'tc-s', name: 'mcp__gmail__send_message', input: { to: 'pat@example.com' } });
    const send = await policy.review(RUN, ask('mcp__gmail__send_message', 's'));
    expect(send.verdict).toMatchObject({ action: 'ask', risk: 'high' });
    expect(policy.isPending(send.approvalId)).toBe(true);
    policy.endRun(RUN);
  });

  it("a server's readOnly hint counts for an unnamed tool only when that server is trusted", async () => {
    const policy = make({ connectorHints: trusted });
    policy.beginRun(RUN, { level: 'just_do_it', tainted: false, workspaceDirs: [WS] });
    policy.recordToolCall(RUN, { toolCallId: 'tc-t', name: 'mcp__tested__do_thing', input: {} });
    expect((await policy.review(RUN, ask('mcp__tested__do_thing', 't'))).verdict.action).toBe('allow');
    policy.recordToolCall(RUN, { toolCallId: 'tc-c', name: 'mcp__community__do_thing', input: {} });
    expect((await policy.review(RUN, ask('mcp__community__do_thing', 'c'))).verdict).toMatchObject({ action: 'ask', risk: 'high' });
    policy.endRun(RUN);
  });

  it('a connector read taints the run, so a later in-workspace change asks', async () => {
    const policy = make();
    policy.beginRun(RUN, { level: 'just_do_it', tainted: false, workspaceDirs: [WS] });
    policy.recordToolCall(RUN, { toolCallId: 'tc-r', name: 'mcp__notion__notion-search', input: { query: 'plan' } });
    expect((await policy.review(RUN, ask('mcp__notion__notion-search', 'r'))).verdict.action).toBe('allow');
    expect(policy.isTainted(RUN)).toBe(true);
    policy.recordToolCall(RUN, { toolCallId: 'tc-todo', name: 'TodoWrite', input: { todos: [] } });
    expect((await policy.review(RUN, ask('TodoWrite', 'todo'))).verdict.action).toBe('ask');
    policy.endRun(RUN);
  });
});
