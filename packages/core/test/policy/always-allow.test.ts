/** P12-L2: Always allow is scoped, capped, per bot, and never covers spend, passwords or deletes. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { ALLOW_RULES_MAX, DEFAULT_YES_RULES, type YesRules } from '@majarra/shared';
import { allowScopeFor, MemoryAllowRules } from '../../src/policy/always-allow.js';
import { PolicyEngine, type PolicyEngineOptions, type RunPolicy } from '../../src/policy/policy-engine.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

describe('allowScopeFor', () => {
  it('scopes a command by its first words', () => {
    expect(allowScopeFor('Bash', { command: 'npm test -- --watch' })).toEqual({ kind: 'command', tool: 'Bash', value: 'npm test' });
    expect(allowScopeFor('Bash', { command: 'ls -la' })).toEqual({ kind: 'command', tool: 'Bash', value: 'ls' });
    expect(allowScopeFor('Bash', { command: 'git status' })).toEqual({ kind: 'command', tool: 'Bash', value: 'git status' });
  });

  it('refuses commands that chain, delete, run anything or throw work away', () => {
    for (const command of [
      'npm test && rm -rf .',
      'cat a | sh',
      'echo $(whoami)',
      'ls > out.txt',
      'rm -rf build',
      'Remove-Item x',
      'sudo apt install x',
      'node -e "x"',
      'python',
      'bash -c "x"',
      'powershell -Command x',
      'git push origin main',
      'git reset --hard',
      'git clean -fd',
      'git',
      '',
    ]) {
      expect(allowScopeFor('Bash', { command }), command).toBeNull();
    }
    expect(allowScopeFor('Bash', {})).toBeNull();
    expect(allowScopeFor('Bash', 'npm test')).toBeNull();
  });

  it('scopes a page address by its site, and anything else by the tool', () => {
    expect(allowScopeFor('mcp__web__post', { url: 'https://Shop.Example.com/a?b=c', body: 'x' })).toEqual({
      kind: 'host',
      tool: 'mcp__web__post',
      value: 'shop.example.com',
    });
    expect(allowScopeFor('mcp__web__post', { url: 'file:///etc/passwd' })).toBeNull();
    expect(allowScopeFor('mcp__web__post', { url: 'not a url' })).toBeNull();
    expect(allowScopeFor('Write', { file_path: '/w/a.txt', content: 'x' })).toEqual({ kind: 'tool', tool: 'Write', value: '' });
  });
});

describe('MemoryAllowRules', () => {
  it('adds once per bot and scope, stops at the cap, and removes', () => {
    let n = 0;
    const store = new MemoryAllowRules({ newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
    const scope = { kind: 'tool' as const, tool: 'Write', value: '' };
    const a = store.add('bot-a', scope);
    expect(store.add('bot-a', scope)).toEqual(a);
    expect(store.add('bot-b', scope)).not.toEqual(a);
    for (let i = store.list().length; i < ALLOW_RULES_MAX; i++) store.add('bot-a', { kind: 'command', tool: 'Bash', value: `cmd${i}` });
    expect(store.list()).toHaveLength(ALLOW_RULES_MAX);
    expect(store.add('bot-a', { kind: 'command', tool: 'Bash', value: 'one-more' })).toBe('full');
    expect(a !== 'full' && store.remove(a.id)).toBe(true);
    expect(store.list()).toHaveLength(ALLOW_RULES_MAX - 1);
  });
});

let db: DatabaseSync;
let ids: number;
const RUN = 'run-1';
const RUN2 = 'run-2';
let threadId: string;

function make(extra: Partial<PolicyEngineOptions> = {}): PolicyEngine {
  return new PolicyEngine({ db, send: async () => undefined, newId: () => `id-${++ids}`, earlierYesMs: 0, ...extra });
}

const policyFor = (extra: Partial<RunPolicy> = {}): RunPolicy => ({
  level: 'ask_risky',
  tainted: false,
  workspaceDirs: ['/w'],
  job: threadId,
  botId: 'bot-a',
  ...extra,
});

let n = 0;
async function ask(policy: PolicyEngine, runId: string, tool: string, input: unknown) {
  const toolCallId = `tc-${++n}`;
  policy.recordToolCall(runId, { toolCallId, name: tool, input });
  return policy.review(runId, { approvalId: `ap-${n}`, toolCallId, tool, summary: tool, risk: 'high' });
}

const SEND = 'mcp__majarra__gmail__send_email';
const PAY = 'mcp__majarra__stripe__create_payment';
const DELETE = 'mcp__majarra__drive__delete_file';

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threadId = new ThreadStore(db).create({ title: 't' }).id;
  for (const run of [RUN, RUN2]) {
    db.prepare(
      "INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', 'running', '2026-12-12T00:00:00.000Z')",
    ).run(run, threadId);
  }
  ids = 0;
});
afterEach(() => db.close());

describe('PolicyEngine Always allow (P12-L2)', () => {
  it('offers a scope, saves it on Always allow, and lets the same scope run unasked for that bot only', async () => {
    const rules = new MemoryAllowRules();
    const policy = make({ allowRules: rules });
    policy.beginRun(RUN, policyFor());
    const first = await ask(policy, RUN, 'Bash', { command: 'npm test' });
    expect(first.verdict.action).toBe('ask');
    expect(policy.alwaysOffer(first.approvalId)).toEqual({ kind: 'command', tool: 'Bash', value: 'npm test' });
    await expect(policy.decideAlways(first.approvalId)).resolves.toEqual({ outcome: 'approved', saved: true });
    expect(rules.list()).toMatchObject([{ botId: 'bot-a', scope: { value: 'npm test' } }]);

    const again = await ask(policy, RUN, 'Bash', { command: 'npm test -- --run' });
    expect(again).toMatchObject({ verdict: { action: 'allow' }, outcome: 'approved' });
    expect((await ask(policy, RUN, 'Bash', { command: 'npm run build' })).verdict.action).toBe('ask');

    policy.beginRun(RUN2, policyFor({ botId: 'bot-b' }));
    expect((await ask(policy, RUN2, 'Bash', { command: 'npm test' })).verdict.action).toBe('ask');
    const rows = db.prepare('SELECT decided_by FROM approval ORDER BY rowid').all() as { decided_by: string }[];
    expect(rows.map((r) => r.decided_by)).toEqual(['user', 'always_allow']);
  });

  it('never offers or applies for spend, passwords, deletes or past a floor', async () => {
    const rules = new MemoryAllowRules();
    const policy = make({ allowRules: rules });
    policy.beginRun(RUN, policyFor({ level: 'full_access' }));
    for (const [tool, input] of [
      [PAY, { amount: 5, to: 'acct_1' }],
      ['mcp__majarra__vault__update_password', { id: 'x' }],
      [DELETE, { id: 'f1' }],
      ['Write', { file_path: '/etc/hosts', content: 'x' }],
      ['Read', { file_path: '/home/u/.ssh/id_rsa' }],
    ] as const) {
      const r = await ask(policy, RUN, tool, input);
      expect(policy.alwaysOffer(r.approvalId), tool).toBeNull();
      await expect(policy.decideAlways(r.approvalId)).resolves.toEqual({ outcome: 'approved', saved: false });
    }
    expect(rules.list()).toEqual([]);
    // A rule slipped into the store by hand still does not let a payment through.
    rules.add('bot-a', { kind: 'tool', tool: PAY, value: '' });
    expect((await ask(policy, RUN, PAY, { amount: 5, to: 'acct_1' })).verdict.action).toBe('ask');
  });

  it('does nothing on Always ask, for a class set to Always ask, or once the chat read outside content', async () => {
    const rules = new MemoryAllowRules();
    rules.add('bot-a', { kind: 'tool', tool: SEND, value: '' });
    const strict = make({ allowRules: rules });
    strict.beginRun(RUN, policyFor({ level: 'ask_always' }));
    const r1 = await ask(strict, RUN, SEND, { to: 'a@b.c' });
    expect(r1.verdict.action).toBe('ask');
    expect(strict.alwaysOffer(r1.approvalId)).toBeNull();

    const sendAsks: YesRules = { ...DEFAULT_YES_RULES, send: 'ask' };
    const ruled = make({ allowRules: rules, yesRules: () => sendAsks });
    ruled.beginRun(RUN, policyFor());
    expect((await ask(ruled, RUN, SEND, { to: 'a@b.c' })).verdict.action).toBe('ask');

    const tainted = make({ allowRules: rules });
    tainted.beginRun(RUN, policyFor({ tainted: true }));
    const r3 = await ask(tainted, RUN, SEND, { to: 'a@b.c' });
    expect(r3.verdict.action).toBe('ask');
    expect(tainted.alwaysOffer(r3.approvalId)).toBeNull();
  });

  it('lets the auto review make a covered step ask, and asks when the store fails', async () => {
    const rules = new MemoryAllowRules();
    rules.add('bot-a', { kind: 'tool', tool: SEND, value: '' });
    const reviewed = make({ allowRules: rules, autoReview: () => async () => 'ASK' });
    reviewed.beginRun(RUN, policyFor());
    expect(await ask(reviewed, RUN, SEND, { to: 'a@b.c' })).toMatchObject({ verdict: { action: 'ask' }, secondOpinion: 'ask' });

    const broken = make({
      allowRules: {
        list: () => {
          throw new Error('disk');
        },
        add: () => {
          throw new Error('disk');
        },
        remove: () => false,
      },
    });
    broken.beginRun(RUN, policyFor());
    const r = await ask(broken, RUN, SEND, { to: 'a@b.c' });
    expect(r.verdict.action).toBe('ask');
    await expect(broken.decideAlways(r.approvalId)).resolves.toEqual({ outcome: 'approved', saved: false });
  });

  /** Put together here: written out it would look like a real one. */
  const KEY = `${['gh', 'p_'].join('')}${'a1B2'.repeat(9)}`;
  it.each([
    ['Bash', { command: `deploy ${KEY}` }],
    ['Bash', { command: `${KEY} --yes` }],
    ['Bash', { command: `npm ${KEY} -- --run` }],
    ['WebFetch', { url: `https://${KEY}.example.com/` }],
  ])('makes no rule of a step that names itself with a key: %s %#', async (tool, input) => {
    const rules = new MemoryAllowRules();
    const policy = make({ allowRules: rules });
    policy.beginRun(RUN, policyFor());
    const r = await ask(policy, RUN, tool, input);
    // Main masks this step on its card, so the sentences under it must not say the key either.
    expect(policy.alwaysOffer(r.approvalId)).toBeNull();
    await expect(policy.decideAlways(r.approvalId)).resolves.toEqual({ outcome: 'approved', saved: false });
    expect(rules.list()).toEqual([]);
  });

  it('makes no rule of what this computer keeps as a secret, whatever it looks like', async () => {
    const rules = new MemoryAllowRules();
    const mask = (text: string) => text.replaceAll('hunter2', '[redacted]');
    const policy = make({ allowRules: rules, redactor: { text: mask, value: (v) => JSON.parse(mask(JSON.stringify(v))) as unknown } });
    policy.beginRun(RUN, policyFor());
    const secret = await ask(policy, RUN, 'Bash', { command: 'login hunter2' });
    expect(policy.alwaysOffer(secret.approvalId)).toBeNull();
    // A secret further on does not stand in the rule.
    const later = await ask(policy, RUN, 'Bash', { command: 'npm test --pass hunter2' });
    expect(policy.alwaysOffer(later.approvalId)).toEqual({ kind: 'command', tool: 'Bash', value: 'npm test' });
  });

  it('saves nothing without a store and refuses an unknown approval', async () => {
    const policy = make();
    policy.beginRun(RUN, policyFor());
    const r = await ask(policy, RUN, 'Bash', { command: 'npm test' });
    expect(policy.alwaysOffer(r.approvalId)).toBeNull();
    await expect(policy.decideAlways('nope')).rejects.toThrow();
  });
});
