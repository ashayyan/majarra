/** P12-L4: Ask first rules make a step ask, whatever the level, earlier yes or Always allow say. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { ALLOW_RULES_MAX } from '@majarra/shared';
import { askRuleMatches, MemoryAllowRules } from '../../src/policy/always-allow.js';
import { PolicyEngine, type PolicyEngineOptions, type RunPolicy } from '../../src/policy/policy-engine.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

describe('askRuleMatches', () => {
  const git = { kind: 'command' as const, tool: 'Bash', value: 'git push' };

  it('matches a command anywhere in a chain or pipe, by its first words', () => {
    expect(askRuleMatches(git, 'Bash', { command: 'git push origin main' })).toBe(true);
    expect(askRuleMatches(git, 'bash', { command: 'npm test && GIT push' })).toBe(true);
    expect(askRuleMatches(git, 'Bash', { command: 'echo x; git push' })).toBe(true);
    expect(askRuleMatches(git, 'Bash', { command: 'echo $(git push)' })).toBe(true);
    expect(askRuleMatches(git, 'Bash', { command: 'C:\\tools\\git.exe push' })).toBe(true);
    expect(askRuleMatches(git, 'Bash', { command: 'git status' })).toBe(false);
    expect(askRuleMatches(git, 'Bash', { command: 'echo git push' })).toBe(false);
    expect(askRuleMatches(git, 'Write', { command: 'git push' })).toBe(false);
    expect(askRuleMatches(git, 'Bash', 'git push')).toBe(false);
  });

  it('matches a site and its subdomains, and a tool by name', () => {
    const shop = { kind: 'host' as const, tool: 'browser_navigate', value: 'shop.example' };
    expect(askRuleMatches(shop, 'browser_navigate', { url: 'https://shop.example/cart' })).toBe(true);
    expect(askRuleMatches(shop, 'browser_navigate', { url: 'https://pay.shop.example/' })).toBe(true);
    expect(askRuleMatches(shop, 'browser_navigate', { url: 'https://notshop.example/' })).toBe(false);
    expect(askRuleMatches({ kind: 'tool', tool: 'Write', value: '' }, 'write', { file_path: '/w/a' })).toBe(true);
    const anyTool = { kind: 'host' as const, tool: '*', value: 'shop.example' };
    expect(askRuleMatches(anyTool, 'mcp__web__post', { url: 'https://shop.example/x' })).toBe(true);
    expect(askRuleMatches({ kind: 'command', tool: '*', value: 'git push' }, 'PowerShell', { command: 'git push' })).toBe(true);
  });
});

describe('MemoryAllowRules with Ask first', () => {
  it('keeps up to 20 of each kind, apart', () => {
    let n = 0;
    const store = new MemoryAllowRules({ newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
    const scope = { kind: 'tool' as const, tool: 'Write', value: '' };
    expect(store.add('bot-a', scope, 'ask')).toMatchObject({ effect: 'ask' });
    expect(store.add('bot-a', scope)).toMatchObject({ effect: 'allow' });
    for (let i = 1; i < ALLOW_RULES_MAX; i++) store.add('bot-a', { kind: 'tool', tool: `T${i}`, value: '' }, 'ask');
    expect(store.add('bot-a', { kind: 'tool', tool: 'more', value: '' }, 'ask')).toBe('full');
    expect(store.add('bot-a', { kind: 'tool', tool: 'more', value: '' })).not.toBe('full');
  });
});

let db: DatabaseSync;
let ids: number;
const RUN = 'run-1';
let threadId: string;
const make = (extra: Partial<PolicyEngineOptions> = {}) =>
  new PolicyEngine({ db, send: async () => undefined, newId: () => `id-${++ids}`, earlierYesMs: 60_000, ...extra });
const policyFor = (extra: Partial<RunPolicy> = {}): RunPolicy => ({
  level: 'ask_risky',
  tainted: false,
  workspaceDirs: ['/w'],
  job: threadId,
  botId: 'bot-a',
  ...extra,
});
let n = 0;
async function ask(policy: PolicyEngine, tool: string, input: unknown, risk: 'low' | 'high' = 'high') {
  const toolCallId = `tc-${++n}`;
  policy.recordToolCall(RUN, { toolCallId, name: tool, input });
  return policy.review(RUN, { approvalId: `ap-${n}`, toolCallId, tool, summary: tool, risk });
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

describe('PolicyEngine Ask first (P12-L4)', () => {
  it('asks even on Full access, and offers no Always allow on that card', async () => {
    const rules = new MemoryAllowRules();
    rules.add('bot-a', { kind: 'tool', tool: 'Write', value: '' }, 'ask');
    const policy = make({ allowRules: rules });
    policy.beginRun(RUN, policyFor({ level: 'full_access' }));
    const r = await ask(policy, 'Write', { file_path: '/w/a.txt', content: 'x' }, 'low');
    expect(r).toMatchObject({ verdict: { action: 'ask' }, askFirst: true });
    expect(policy.alwaysOffer(r.approvalId)).toBeNull();
    // Another bot is not held by bot-a's rule.
    policy.beginRun(RUN, policyFor({ level: 'full_access', botId: 'bot-b' }));
    expect((await ask(policy, 'Write', { file_path: '/w/b.txt', content: 'x' }, 'low')).verdict.action).toBe('allow');
    // A rule for every bot holds bot-b too.
    rules.add('*', { kind: 'tool', tool: 'Write', value: '' }, 'ask');
    expect((await ask(policy, 'Write', { file_path: '/w/b.txt', content: 'x' }, 'low')).askFirst).toBe(true);
  });

  it('wins over a saved Always allow rule and an earlier yes', async () => {
    const rules = new MemoryAllowRules();
    rules.add('bot-a', { kind: 'command', tool: 'Bash', value: 'npm test' });
    const policy = make({ allowRules: rules });
    policy.beginRun(RUN, policyFor());
    expect((await ask(policy, 'Bash', { command: 'npm test' })).verdict.action).toBe('allow');
    rules.add('bot-a', { kind: 'command', tool: 'Bash', value: 'npm' }, 'ask');
    expect(await ask(policy, 'Bash', { command: 'npm test' })).toMatchObject({ verdict: { action: 'ask' }, askFirst: true });
  });

  it('asks when the rule store fails, and does nothing without one', async () => {
    const broken = make({
      allowRules: {
        list: () => {
          throw new Error('disk');
        },
        add: () => 'full',
        remove: () => false,
      },
    });
    broken.beginRun(RUN, policyFor({ level: 'full_access' }));
    expect((await ask(broken, 'Write', { file_path: '/w/a.txt', content: 'x' }, 'low')).verdict.action).toBe('ask');
    const plain = make();
    plain.beginRun(RUN, policyFor({ level: 'full_access' }));
    expect((await ask(plain, 'Write', { file_path: '/w/a.txt', content: 'x' }, 'low')).verdict.action).toBe('allow');
  });
});
