/** P12-L9: a public post that looks like it holds private data asks, whatever the rules say. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_YES_RULES, type YesRules } from '@majarra/shared';
import { findPrivateData, isPublicPost, publicPostFindings } from '../../src/policy/public-check.js';
import { MemoryAllowRules } from '../../src/policy/always-allow.js';
import { PolicyEngine, type PolicyEngineOptions, type RunPolicy } from '../../src/policy/policy-engine.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const POST = 'mcp__majarra__x__create_tweet';
const SLACK = 'mcp__majarra__slack__send_message';

describe('findPrivateData', () => {
  it('finds each kind, and only the kinds', () => {
    expect(findPrivateData({ text: 'Write to sara@example.com' })).toEqual(['email']);
    expect(findPrivateData({ text: 'Call me on +966 55 123 4567' })).toEqual(['phone']);
    expect(findPrivateData({ text: 'اتصل على 0551234567' })).toEqual(['phone']);
    expect(findPrivateData({ text: 'card 4111 1111 1111 1111' })).toEqual(['card']);
    expect(findPrivateData({ text: 'IBAN GB82 WEST 1234 5698 7654 32' })).toEqual(['iban']);
    expect(findPrivateData({ text: 'key sk-ant-abcdefghijklmnopqrstuvwx' })).toEqual(['secret']);
    expect(findPrivateData({ text: 'password: hunter22' })).toEqual(['secret']);
    expect(findPrivateData({ text: 'كلمة المرور: abcd1234' })).toEqual(['secret']);
    expect(findPrivateData({ text: 'SSN 123-45-6789' })).toEqual(['id_number']);
    expect(findPrivateData({ text: 'هوية 1012345678' })).toEqual(['id_number']);
    expect(findPrivateData({ blocks: [{ nested: { text: 'x@y.co and 4111111111111111' } }] })).toEqual(['email', 'card']);
  });

  it('leaves ordinary posts alone', () => {
    for (const text of [
      'We shipped version 2.4.1 today, 30% faster.',
      'Meet at 10:30 on 2026-12-14, room 4.',
      'Order 1234567812345678 is not a card (fails the check digit).',
      'Our launch is on 12/12, see majarra.app',
      '',
    ]) {
      expect(findPrivateData({ text }), text).toEqual([]);
    }
  });
});

describe('isPublicPost', () => {
  it('knows a publish step, a public channel and a public visibility', () => {
    expect(isPublicPost({ tool: POST, engineRisk: 'high', input: { text: 'hi' } })).toBe(true);
    expect(isPublicPost({ tool: SLACK, engineRisk: 'high', input: { channel: '#general', text: 'hi' } })).toBe(true);
    expect(isPublicPost({ tool: SLACK, engineRisk: 'high', input: { channel: 'C01ABCDEF', text: 'hi' } })).toBe(true);
    expect(isPublicPost({ tool: SLACK, engineRisk: 'high', input: { channel: 'D01ABCDEF', text: 'hi' } })).toBe(false);
    expect(isPublicPost({ tool: 'mcp__majarra__drive__share_file', engineRisk: 'high', input: { visibility: 'public' } })).toBe(true);
    expect(isPublicPost({ tool: 'Bash', engineRisk: 'high', input: { public: true } })).toBe(false);
    expect(publicPostFindings({ tool: SLACK, engineRisk: 'high', input: { channel: 'D01ABCDEF', text: 'a@b.co' } })).toEqual([]);
  });
});

let db: DatabaseSync;
let ids: number;
const RUN = 'run-1';
let threadId: string;
const make = (extra: Partial<PolicyEngineOptions> = {}) =>
  new PolicyEngine({ db, send: async () => undefined, newId: () => `id-${++ids}`, earlierYesMs: 60_000, ...extra });
const policyFor = (extra: Partial<RunPolicy> = {}): RunPolicy => ({
  level: 'full_access',
  tainted: false,
  workspaceDirs: ['/w'],
  job: threadId,
  botId: 'bot-a',
  ...extra,
});
let n = 0;
async function ask(policy: PolicyEngine, tool: string, input: unknown) {
  const toolCallId = `tc-${++n}`;
  policy.recordToolCall(RUN, { toolCallId, name: tool, input });
  return policy.review(RUN, { approvalId: `ap-${n}`, toolCallId, tool, summary: tool, risk: 'high' });
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threadId = new ThreadStore(db).create({ title: 't' }).id;
  db.prepare(
    "INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', 'running', '2026-12-12T00:00:00.000Z')",
  ).run(RUN, threadId);
  ids = 0;
});
afterEach(() => db.close());

describe('PolicyEngine public channel check (P12-L9)', () => {
  const noAsk: YesRules = { ...DEFAULT_YES_RULES, publish: 'no_ask' };

  it('lets a clean public post through when the rules allow, and asks when it holds private data', async () => {
    const policy = make({ yesRules: () => noAsk });
    policy.beginRun(RUN, policyFor());
    expect((await ask(policy, POST, { text: 'We shipped 2.4 today' })).verdict.action).toBe('allow');
    const held = await ask(policy, POST, { text: 'DM me at sara@example.com or +966 55 123 4567' });
    expect(held).toMatchObject({ verdict: { action: 'ask' }, privateData: ['email', 'phone'] });
    expect(policy.privateCheck(held.approvalId)).toEqual(['email', 'phone']);
    expect(policy.alwaysOffer(held.approvalId)).toBeNull();
    expect(policy.privateCheck('nope')).toEqual([]);
  });

  it('wins over a saved Always allow rule', async () => {
    const rules = new MemoryAllowRules();
    rules.add('bot-a', { kind: 'tool', tool: POST, value: '' });
    const policy = make({ allowRules: rules, yesRules: () => noAsk });
    policy.beginRun(RUN, policyFor({ level: 'ask_risky' }));
    expect((await ask(policy, POST, { text: 'card 4111 1111 1111 1111' })).privateData).toEqual(['card']);
  });

  it('never puts the matched text anywhere it keeps', async () => {
    const policy = make({ yesRules: () => noAsk });
    policy.beginRun(RUN, policyFor());
    const held = await ask(policy, POST, { text: 'sara@example.com' });
    expect(JSON.stringify(policy.privateCheck(held.approvalId))).not.toContain('sara');
  });
});
