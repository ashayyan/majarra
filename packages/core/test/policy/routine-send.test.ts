/** P12-S8: a routine's mail and posts wait on their card for the person's Send. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_YES_RULES, type YesRules } from '@majarra/shared';
import { MemoryAllowRules } from '../../src/policy/always-allow.js';
import {
  APPROVAL_TIMEOUT_MS,
  PolicyEngine,
  ROUTINE_SEND_WAIT_MS,
  type PolicyEngineOptions,
  type RunPolicy,
} from '../../src/policy/policy-engine.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const SEND = 'mcp__majarra__gmail__send_email';
const POST = 'mcp__majarra__x__publish_post';
const MAIL = { to: 'sam@example.com', subject: 'Hi', body: 'See you at 3' };

let db: DatabaseSync;
let ids: number;
let threadId: string;
const make = (extra: Partial<PolicyEngineOptions> = {}) =>
  new PolicyEngine({ db, send: async () => undefined, newId: () => `id-${++ids}`, earlierYesMs: 60 * 60_000, ...extra });
const policyFor = (extra: Partial<RunPolicy> = {}): RunPolicy => ({
  level: 'full_access',
  tainted: false,
  workspaceDirs: ['/w'],
  job: threadId,
  botId: 'bot-a',
  ...extra,
});
let n = 0;
async function ask(policy: PolicyEngine, run: string, tool: string, input: unknown, risk: 'low' | 'high' = 'high') {
  const toolCallId = `tc-${++n}`;
  policy.recordToolCall(run, { toolCallId, name: tool, input });
  return policy.review(run, { approvalId: `ap-${n}`, toolCallId, tool, summary: tool, risk });
}
const addRun = (id: string) =>
  db
    .prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', 'running', '2026-12-12T00:00:00.000Z')")
    .run(id, threadId);

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threadId = new ThreadStore(db).create({ title: 't' }).id;
  addRun('run-1');
  addRun('run-2');
  ids = 0;
});
afterEach(() => {
  vi.useRealTimers();
  db.close();
});

describe('PolicyEngine routine sends (P12-S8)', () => {
  it('holds a send and a public post even when the person lets them run without a yes', async () => {
    const loose: YesRules = { ...DEFAULT_YES_RULES, send: 'no_ask', publish: 'no_ask' };
    const policy = make({ yesRules: () => loose });
    policy.beginRun('run-1', policyFor());
    expect((await ask(policy, 'run-1', SEND, MAIL)).verdict.action).toBe('allow');
    policy.beginRun('run-2', policyFor({ unattended: true }));
    expect(await ask(policy, 'run-2', SEND, MAIL)).toMatchObject({ verdict: { action: 'ask' }, routineSend: true });
    expect(await ask(policy, 'run-2', POST, { text: 'Hello' })).toMatchObject({ verdict: { action: 'ask' }, routineSend: true });
  });

  it('lets other steps of the routine run as the level says, and offers no Always allow on its cards', async () => {
    const policy = make({ allowRules: new MemoryAllowRules() });
    policy.beginRun('run-2', policyFor({ unattended: true }));
    expect((await ask(policy, 'run-2', 'Write', { file_path: '/w/notes.md', content: 'x' }, 'low')).verdict.action).toBe('allow');
    const held = await ask(policy, 'run-2', SEND, MAIL);
    expect(held.routineSend).toBe(true);
    expect(policy.alwaysOffer(held.approvalId)).toBeNull();
  });

  it('is not covered by an earlier yes or a saved Always allow rule', async () => {
    const rules = new MemoryAllowRules();
    rules.add('bot-a', { kind: 'tool', tool: SEND, value: '' });
    const policy = make({ allowRules: rules });
    policy.beginRun('run-1', policyFor({ level: 'ask_risky' }));
    const first = await ask(policy, 'run-1', SEND, MAIL);
    if (first.verdict.action === 'ask') await policy.decide(first.approvalId, 'approve');
    policy.endRun('run-1');
    policy.beginRun('run-2', policyFor({ level: 'ask_risky', unattended: true }));
    const again = await ask(policy, 'run-2', SEND, MAIL);
    expect(again).toMatchObject({ verdict: { action: 'ask' }, routineSend: true });
    expect(again.outcome).toBeUndefined();
  });

  it('sends only on the press, and drops the mail unsent once its wait runs out', async () => {
    vi.useFakeTimers();
    const sent: unknown[] = [];
    const policy = make({ send: async (_run, input) => void sent.push(input) });
    policy.beginRun('run-2', policyFor({ unattended: true }));
    expect((await ask(policy, 'run-2', SEND, MAIL)).routineSend).toBe(true);
    // The usual five minutes pass and the card still waits.
    await vi.advanceTimersByTimeAsync(APPROVAL_TIMEOUT_MS + 1_000);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(ROUTINE_SEND_WAIT_MS);
    expect(sent).toEqual([expect.objectContaining({ decision: 'deny' })]);

    const pressed = await ask(policy, 'run-2', SEND, { ...MAIL, to: 'lee@example.com' });
    expect(await policy.decide(pressed.approvalId, 'approve')).toBe('approved');
  });
});
