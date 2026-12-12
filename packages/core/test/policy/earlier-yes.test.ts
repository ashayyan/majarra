/** P12-L5: the person's yes covers the exact same call again in the same job, and nothing wider. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_YES_RULES, type YesRules } from '@majarra/shared';
import { callFingerprint, EarlierYes, EARLIER_YES_MAX } from '../../src/policy/earlier-yes.js';
import { PolicyEngine, type PolicyEngineOptions, type RunPolicy } from '../../src/policy/policy-engine.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

describe('callFingerprint', () => {
  it('ignores key order but not values', () => {
    const a = callFingerprint('t', { to: 'a@b.c', amount: 5, nested: { x: 1, y: [1, 2] } });
    expect(callFingerprint('t', { nested: { y: [1, 2], x: 1 }, amount: 5, to: 'a@b.c' })).toBe(a);
    expect(callFingerprint('t', { to: 'a@b.c', amount: 6, nested: { x: 1, y: [1, 2] } })).not.toBe(a);
    expect(callFingerprint('t', { to: 'z@b.c', amount: 5, nested: { x: 1, y: [1, 2] } })).not.toBe(a);
    expect(callFingerprint('u', { to: 'a@b.c', amount: 5, nested: { x: 1, y: [1, 2] } })).not.toBe(a);
    expect(callFingerprint('t', { nested: { y: [2, 1], x: 1 }, amount: 5, to: 'a@b.c' })).not.toBe(a);
  });

  it('gives up on input that is not JSON', () => {
    expect(callFingerprint('t', { f: () => 1 })).toBeNull();
    expect(callFingerprint('t', { n: 1n })).toBeNull();
  });
});

describe('EarlierYes', () => {
  it('covers until it expires, per job', () => {
    const memory = new EarlierYes(1000);
    memory.remember('job', 'fp', 0, 0);
    expect(memory.covers('job', 'fp', 999, 0)).toBe(true);
    expect(memory.covers('other', 'fp', 10, 0)).toBe(false);
    expect(memory.covers('job', 'fp', 1000, 0)).toBe(false);
    expect(memory.covers('job', 'fp', 10, 0)).toBe(false);
  });

  it('does not cover once the job read other outside text, but survives its own reruns', () => {
    const memory = new EarlierYes(1000);
    memory.remember('job', 'fp', 0, 1);
    expect(memory.covers('job', 'fp', 1, 2)).toBe(false);
    expect(memory.covers('job', 'fp', 1, 1)).toBe(true);
    memory.ranAgain('job', 'fp', 2);
    expect(memory.covers('job', 'fp', 1, 2)).toBe(true);
  });

  it('forgets one call, one job, everything, and the oldest past the cap', () => {
    const memory = new EarlierYes(1000);
    memory.remember('a', 'x', 0, 0);
    memory.remember('a', 'y', 0, 0);
    memory.remember('b', 'x', 0, 0);
    memory.forget('a', 'x');
    expect(memory.covers('a', 'x', 1, 0)).toBe(false);
    expect(memory.covers('a', 'y', 1, 0)).toBe(true);
    memory.clear('a');
    expect(memory.covers('a', 'y', 1, 0)).toBe(false);
    expect(memory.covers('b', 'x', 1, 0)).toBe(true);
    memory.clear();
    expect(memory.covers('b', 'x', 1, 0)).toBe(false);
    for (let i = 0; i <= EARLIER_YES_MAX; i++) memory.remember('c', `f${i}`, 0, 0);
    expect(memory.covers('c', 'f0', 1, 0)).toBe(false);
    expect(memory.covers('c', `f${EARLIER_YES_MAX}`, 1, 0)).toBe(true);
  });
});

let db: DatabaseSync;
let ids: number;
let clock: number;
const RUN = 'run-1';
const RUN2 = 'run-2';
const RUN3 = 'run-3';
let threadId: string;
let otherThread: string;

function make(extra: Partial<PolicyEngineOptions> = {}): PolicyEngine {
  return new PolicyEngine({
    db,
    send: async () => undefined,
    now: () => new Date(clock),
    newId: () => `id-${++ids}`,
    earlierYesMs: 30 * 60_000,
    ...extra,
  });
}

const policyFor = (job: string, extra: Partial<RunPolicy> = {}): RunPolicy => ({
  level: 'ask_risky',
  tainted: false,
  workspaceDirs: ['/w'],
  job,
  ...extra,
});

let n = 0;
/** Announce and review one call; returns the review. */
async function ask(policy: PolicyEngine, runId: string, tool: string, input: unknown) {
  const toolCallId = `tc-${++n}`;
  policy.recordToolCall(runId, { toolCallId, name: tool, input });
  return policy.review(runId, { approvalId: `ap-${n}`, toolCallId, tool, summary: tool, risk: 'medium' });
}

const SEND = 'mcp__majarra__gmail__send_email';
const PAY = 'mcp__majarra__stripe__create_payment';
const MAIL = { to: 'sam@example.com', subject: 'Hi', body: 'See you at 3' };

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  const threads = new ThreadStore(db);
  threadId = threads.create({ title: 't' }).id;
  otherThread = threads.create({ title: 'u' }).id;
  for (const [run, thread] of [
    [RUN, threadId],
    [RUN2, threadId],
    [RUN3, otherThread],
  ] as const) {
    db.prepare(
      "INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', 'running', '2026-12-12T00:00:00.000Z')",
    ).run(run, thread);
  }
  ids = 0;
  clock = Date.UTC(2026, 11, 12, 4, 0, 0);
});
afterEach(() => db.close());

describe('PolicyEngine knows an earlier yes (P12-L5)', () => {
  it('does not ask twice for the same call in the same job, across runs', async () => {
    const policy = make();
    policy.beginRun(RUN, policyFor(threadId));
    const first = await ask(policy, RUN, SEND, MAIL);
    expect(first.verdict.action).toBe('ask');
    await policy.decide(first.approvalId, 'approve');

    const again = await ask(policy, RUN, SEND, { ...MAIL });
    expect(again).toMatchObject({ verdict: { action: 'allow' }, outcome: 'approved' });

    policy.beginRun(RUN2, policyFor(threadId));
    expect((await ask(policy, RUN2, SEND, MAIL)).verdict.action).toBe('allow');
    const rows = db.prepare('SELECT decided_by FROM approval ORDER BY rowid').all() as { decided_by: string }[];
    expect(rows.map((r) => r.decided_by)).toEqual(['user', 'earlier_yes', 'earlier_yes']);
  });

  it('asks again when the target, the amount or any field changes', async () => {
    const policy = make();
    policy.beginRun(RUN, policyFor(threadId));
    await policy.decide((await ask(policy, RUN, SEND, MAIL)).approvalId, 'approve');
    expect((await ask(policy, RUN, SEND, { ...MAIL, to: 'kim@example.com' })).verdict.action).toBe('ask');
    expect((await ask(policy, RUN, SEND, { ...MAIL, body: 'See you at 4' })).verdict.action).toBe('ask');
    expect((await ask(policy, RUN, 'mcp__majarra__gmail__draft_email', MAIL)).verdict.action).toBe('ask');
  });

  it('does not carry a yes into another job', async () => {
    const policy = make();
    policy.beginRun(RUN, policyFor(threadId));
    await policy.decide((await ask(policy, RUN, SEND, MAIL)).approvalId, 'approve');
    policy.beginRun(RUN3, policyFor(otherThread));
    expect((await ask(policy, RUN3, SEND, MAIL)).verdict.action).toBe('ask');
  });

  it('never remembers spend or passwords, even the exact same payment', async () => {
    const policy = make();
    policy.beginRun(RUN, policyFor(threadId, { level: 'full_access' }));
    const pay = { amount: 500, currency: 'usd', to: 'acct_1' };
    await policy.decide((await ask(policy, RUN, PAY, pay)).approvalId, 'approve');
    expect((await ask(policy, RUN, PAY, pay)).verdict.action).toBe('ask');
    const pw = 'mcp__majarra__vault__update_password';
    await policy.decide((await ask(policy, RUN, pw, { id: 'x' })).approvalId, 'approve');
    expect((await ask(policy, RUN, pw, { id: 'x' })).verdict.action).toBe('ask');
  });

  it('never remembers past a floor', async () => {
    const policy = make();
    policy.beginRun(RUN, policyFor(threadId));
    const key = { file_path: '/home/u/.ssh/id_rsa' };
    await policy.decide((await ask(policy, RUN, 'Read', key)).approvalId, 'approve');
    expect((await ask(policy, RUN, 'Read', key)).verdict.action).toBe('ask');
    const outside = { file_path: '/etc/hosts', content: 'x' };
    await policy.decide((await ask(policy, RUN, 'Write', outside)).approvalId, 'approve');
    expect((await ask(policy, RUN, 'Write', outside)).verdict.action).toBe('ask');
  });

  it('keeps asking on Always ask, and for a class the person set to Always ask', async () => {
    const strict = make();
    strict.beginRun(RUN, policyFor(threadId, { level: 'ask_always' }));
    await strict.decide((await ask(strict, RUN, SEND, MAIL)).approvalId, 'approve');
    expect((await ask(strict, RUN, SEND, MAIL)).verdict.action).toBe('ask');

    const rules: YesRules = { ...DEFAULT_YES_RULES, send: 'ask' };
    const ruled = make({ yesRules: () => rules });
    ruled.beginRun(RUN2, policyFor(threadId));
    await ruled.decide((await ask(ruled, RUN2, SEND, MAIL)).approvalId, 'approve');
    expect((await ask(ruled, RUN2, SEND, MAIL)).verdict.action).toBe('ask');
  });

  it('asks again after the yes expires, after a no, and after the kill switch clears it', async () => {
    const policy = make();
    policy.beginRun(RUN, policyFor(threadId));
    await policy.decide((await ask(policy, RUN, SEND, MAIL)).approvalId, 'approve');
    clock += 30 * 60_000;
    expect((await ask(policy, RUN, SEND, MAIL)).verdict.action).toBe('ask');

    const other = { ...MAIL, to: 'lee@example.com' };
    await policy.decide((await ask(policy, RUN, SEND, other)).approvalId, 'approve');
    await policy.decide((await ask(policy, RUN, 'Bash', { command: 'npm publish' })).approvalId, 'approve');
    policy.forgetEarlierYes();
    expect((await ask(policy, RUN, SEND, other)).verdict.action).toBe('ask');

    const once = { ...MAIL, to: 'pat@example.com' };
    await policy.decide((await ask(policy, RUN, SEND, once)).approvalId, 'approve');
    // A later no to the same call forgets the yes.
    const card = await ask(policy, RUN, SEND, once);
    expect(card.verdict.action).toBe('allow');
    policy.forgetEarlierYes(threadId);
    await policy.decide((await ask(policy, RUN, SEND, once)).approvalId, 'deny');
    expect((await ask(policy, RUN, SEND, once)).verdict.action).toBe('ask');
  });

  it('does not remember a yes given by the level, and needs the announced input', async () => {
    const policy = make();
    policy.beginRun(RUN, policyFor(threadId, { level: 'full_access' }));
    const write = 'mcp__majarra__notion__update_page';
    expect((await ask(policy, RUN, write, { id: 'p' })).verdict.action).toBe('allow');
    policy.beginRun(RUN2, policyFor(threadId));
    expect((await ask(policy, RUN2, write, { id: 'p' })).verdict.action).toBe('ask');

    const bare = await policy.review(RUN2, { approvalId: 'ap-x', toolCallId: 'tc-x', tool: SEND, summary: 's', risk: 'medium' });
    await policy.decide(bare.approvalId, 'approve');
    const bare2 = await policy.review(RUN2, { approvalId: 'ap-y', toolCallId: 'tc-y', tool: SEND, summary: 's', risk: 'medium' });
    expect(bare2.verdict.action).toBe('ask');
  });

  it('does not cover the same call once the run read outside content after the yes', async () => {
    const policy = make();
    policy.beginRun(RUN, policyFor(threadId));
    await policy.decide((await ask(policy, RUN, SEND, MAIL)).approvalId, 'approve');
    const read = await ask(policy, RUN, 'WebFetch', { url: 'https://example.com' });
    if (read.verdict.action === 'ask') await policy.decide(read.approvalId, 'approve');
    expect(policy.isTainted(RUN)).toBe(true);
    expect((await ask(policy, RUN, SEND, MAIL)).verdict.action).toBe('ask');
  });
});
