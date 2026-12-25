/** Never rules, a chat that only plans, and the low-risk yes of the auto review. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AllowRule, EngineInput, YesRules } from '@majarra/shared';
import { DEFAULT_YES_RULES } from '@majarra/shared';
import { ANY, MemoryAllowRules } from '../../src/policy/always-allow.js';
import { surelyReads, type KnownHints } from '../../src/policy/plan-mode.js';
import { PolicyEngine, type PolicyEngineOptions, type RunPolicy } from '../../src/policy/policy-engine.js';
import { GodKit } from './god-kit.js';
import { JOB } from './judge-places.js';

const BOT = '33333333-3333-4333-8333-333333333333';
let kit: GodKit;
let chat: string;
let run: string;
let sent: EngineInput[];
let n = 0;
const begin = (extra: Partial<PolicyEngineOptions> = {}, over: Partial<RunPolicy> = {}): PolicyEngine => {
  const policy = new PolicyEngine({ db: kit.db, send: (_run, input) => (sent.push(input), Promise.resolve()), earlierYesMs: 60_000, ...extra });
  policy.beginRun(run, { level: 'ask_risky', tainted: false, workspaceDirs: [JOB], threadId: chat, job: chat, botId: BOT, ...over });
  return policy;
};
const step = (policy: PolicyEngine, tool: string, input: unknown) => {
  const id = String(++n);
  policy.recordToolCall(run, { toolCallId: `tc-${id}`, name: tool, input });
  return policy.review(run, { approvalId: `ap-${id}`, toolCallId: `tc-${id}`, tool, summary: tool, risk: 'high' });
};
const by = () => kit.db.prepare('SELECT decided_by FROM approval WHERE decided_by IS NOT NULL ORDER BY rowid DESC LIMIT 1').get()?.['decided_by'];

beforeEach(() => {
  kit = new GodKit();
  chat = kit.chat();
  run = kit.run(chat);
  sent = [];
});
afterEach(() => kit.db.close());

describe('a Never rule', () => {
  const push = { command: 'npm test && git push origin main' };
  const never = (botId: string | null = BOT): MemoryAllowRules => {
    const rules = new MemoryAllowRules();
    rules.add(botId, { kind: 'command', tool: ANY, value: 'git push' }, 'never');
    return rules;
  };

  it('Never wins over an earlier yes and always allow', async () => {
    const rules = new MemoryAllowRules();
    const policy = begin({ allowRules: rules });
    const first = await step(policy, 'Bash', push);
    await policy.decide(first.approvalId, 'approve');
    expect(await step(policy, 'Bash', push)).toMatchObject({ outcome: 'approved' });
    rules.add(BOT, { kind: 'tool', tool: 'Bash', value: '' }, 'allow');
    const made = rules.add(BOT, { kind: 'command', tool: ANY, value: 'git push' }, 'never') as AllowRule;
    expect(await step(policy, 'Bash', push)).toMatchObject({ outcome: 'denied', never: { ruleId: made.id } });
    expect(by()).toBe(`never:${made.id}`);
    expect(sent.at(-1)).toMatchObject({ decision: 'deny', note: expect.stringContaining('never runs') });
    expect(policy.pendingFor(run)).toEqual([]);
  });

  it.each(['ask_always', 'ask_risky', 'just_do_it', 'full_access'] as const)('holds at %s', async (level) => {
    expect(await step(begin({ allowRules: never() }, { level }), 'Bash', push)).toMatchObject({ outcome: 'denied' });
  });

  it('holds inside God mode, before its judge, and wins over Ask first', async () => {
    kit.on(chat);
    const rules = never(ANY);
    rules.add(ANY, { kind: 'tool', tool: 'Bash', value: '' }, 'ask');
    expect(await step(begin({ allowRules: rules, godMode: kit.god }), 'Bash', push)).toMatchObject({ outcome: 'denied' });
    expect(by()).toMatch(/^never:/);
  });

  const files = { [`${JOB}/package.json`]: JSON.stringify({ scripts: { ship: 'tsc && git push' } }) };
  const hidden: [string, unknown][] = [
    ['shell', { command: "/bin/bash -lc 'git push'" }],
    ['Bash', { command: 'git -C . push' }],
    ['Bash', { command: 'sudo git push' }],
    ['Bash', { command: 'env git push' }],
    ['Bash', { command: '"git" push' }],
    ['Bash', { command: 'bash -c "git push"' }],
    ['Bash', { command: 'if true; then git push; fi' }],
    ['Bash', { command: 'echo a | xargs git push' }],
    ['Bash', { command: 'npm run ship' }],
    ['Bash', { command: ['git', 'push'] }],
  ];
  it.each(hidden)('sees the command in %s %j, in God mode and at Full access', async (tool, input) => {
    Object.assign(kit.files, files);
    expect(await step(begin({ allowRules: never(ANY), godMode: kit.god }, { level: 'full_access' }), tool, input)).toMatchObject({ outcome: 'denied' });
    expect(by()).toMatch(/^never:/);
    kit.on(chat);
    expect(await step(begin({ allowRules: never(ANY), godMode: kit.god }), tool, input)).toMatchObject({ outcome: 'denied' });
    expect(by()).toMatch(/^never:/);
  });

  it('refuses a command that cannot be read, and says so', async () => {
    kit.on(chat);
    const policy = begin({ allowRules: never(ANY), godMode: kit.god });
    expect(await step(policy, 'Bash', { command: 'git $VERB' })).toMatchObject({ outcome: 'denied' });
    expect(sent.at(-1)).toMatchObject({ note: expect.stringContaining('cannot read this step') });
    expect(await step(policy, 'Bash', { command: 'git status' })).toMatchObject({ outcome: 'approved' });
  });

  it('names the rule that covers the step, before one that only cannot rule it out', async () => {
    const rules = new MemoryAllowRules();
    rules.add(ANY, { kind: 'host', tool: ANY, value: 'bank.example' }, 'never');
    const made = rules.add(ANY, { kind: 'command', tool: ANY, value: 'git push' }, 'never') as AllowRule;
    expect(await step(begin({ allowRules: rules }), 'Bash', { command: 'git push && curl $WHERE' })).toMatchObject({ never: { ruleId: made.id } });
  });

  it('for a site sees every address of a step', async () => {
    kit.on(chat);
    const rules = new MemoryAllowRules();
    rules.add(ANY, { kind: 'host', tool: ANY, value: 'bank.example' }, 'never');
    const policy = begin({ allowRules: rules, godMode: kit.god });
    expect(await step(policy, 'Bash', { command: 'curl https://bank.example/pay' })).toMatchObject({ outcome: 'denied' });
    expect(await step(policy, 'mcp__majarra__web_research__read_pages', { urls: ['https://bank.example/x'] })).toMatchObject({ outcome: 'denied' });
    expect(await step(policy, 'Bash', { command: 'curl https://a.example/x' })).toMatchObject({ outcome: 'approved' });
  });

  it('for a bot holds in the bot’s own chat, where only the run names it', async () => {
    const { id, threadId } = kit.bot('Ship');
    chat = threadId;
    run = kit.run(chat);
    kit.db.prepare('UPDATE run SET bot_id = ? WHERE id = ?').run(id, run);
    expect(await step(begin({ allowRules: never(id) }, { botId: null }), 'Bash', push)).toMatchObject({ outcome: 'denied' });
  });

  it('is only for its own bot, and is not an Always allow', async () => {
    const policy = begin({ allowRules: never('44444444-4444-4444-8444-444444444444') });
    expect((await step(policy, 'Bash', push)).outcome).toBeUndefined();
    policy.endRun(run);
  });

  it('a rule list that cannot be read asks', async () => {
    const rules = never();
    rules.list = () => {
      throw new Error('file gone');
    };
    const policy = begin({ allowRules: rules }, { level: 'full_access' });
    expect(await step(policy, 'Read', { file_path: `${JOB}/a` })).toMatchObject({ verdict: { action: 'ask' }, askFirst: true });
    policy.endRun(run);
  });
});

describe('a step sent only so the rules see it', () => {
  const TABLE: [engine: string, tool: string, input: unknown, quiet: boolean][] = [
    ['openai', 'Read', { file_path: `${JOB}/a` }, true],
    ['claude', 'Grep', { pattern: 'x' }, true],
    ['openai', 'Read', { file_path: '/home/me/notes' }, false],
    ['openai', 'Read', { file_path: `${JOB}/.env` }, false],
    // An agent that asks about a read by itself meant to ask.
    ['gemini', 'read_file', { path: `${JOB}/a` }, false],
    ['claude', 'Bash', { command: 'git status' }, true],
    ['claude', 'Bash', { command: 'ls -la src' }, true],
    ['claude', 'Bash', { command: 'cat .env' }, false],
    ['claude', 'Bash', { command: 'cat a > b' }, false],
    ['claude', 'Bash', { command: 'npm test' }, false],
    // A model behind an API asks for every command, and an approved command of Codex may leave its sandbox.
    ['openai', 'Bash', { command: 'git status' }, false],
    ['codex', 'shell', { command: 'npm test' }, false],
    ['claude', 'Write', { file_path: `${JOB}/a`, content: 'x' }, false],
    ['claude', 'mcp__notion__get_page', { id: '1' }, false],
  ];

  it.each(TABLE)('%s %s %j: no card %s', async (engine, tool, input, quiet) => {
    kit.db.prepare('UPDATE run SET engine = ? WHERE id = ?').run(engine, run);
    const policy = begin({}, { everyStep: true });
    const review = await step(policy, tool, input);
    expect(review.outcome).toBe(quiet ? 'approved' : undefined);
    expect(policy.pendingFor(run)).toHaveLength(quiet ? 0 : 1);
    policy.endRun(run);
  });

  it('a read that reaches the policy in any other run asks as before', async () => {
    const policy = begin();
    expect((await step(policy, 'Read', { file_path: `${JOB}/a` })).outcome).toBeUndefined();
    policy.endRun(run);
  });
});

describe('a chat that only plans', () => {
  const trusted = (readOnly: boolean): KnownHints => ({ hints: { readOnly }, trusted: true });
  const TABLE: [tool: string, known: KnownHints | undefined, reads: boolean][] = [
    ...['Read', 'Glob', 'Grep', 'TodoWrite', 'AskUserQuestion'].map((t): [string, undefined, boolean] => [t, undefined, true]),
    ...['Bash', 'PowerShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'KillShell', 'ExitPlanMode', 'Conjure', 'request_permissions'].map(
      (t): [string, undefined, boolean] => [t, undefined, false],
    ),
    ['mcp__majarra__boards__look', trusted(true), true],
    ['mcp__majarra__boards__draw', trusted(false), false],
    ['mcp__majarra__sheets__read', trusted(true), true],
    ['mcp__majarra__sheets__write', trusted(false), false],
    ['mcp__majarra__sheets__edit', trusted(false), false],
    ['mcp__majarra__documents__write', trusted(false), false],
    ['mcp__majarra__memory', trusted(true), false],
    ['mcp__majarra__pc_control__look', trusted(true), false],
    ['mcp__majarra__pc_control__click', trusted(false), false],
    ['mcp__majarra__web_browser__click', trusted(false), false],
    ['mcp__majarra__team__delegate', trusted(false), false],
    ['mcp__majarra__team__pass_browser', trusted(false), false],
    ['mcp__majarra__notion__get_page', trusted(true), true],
    ['mcp__majarra__notion__get_page', undefined, false],
    ['mcp__majarra__notion__get_page', { hints: { readOnly: true }, trusted: false }, false],
    ['mcp__majarra__gmail__send_email', trusted(true), false],
    ['mcp__majarra__notion__delete_page', trusted(true), false],
  ];

  it.each(TABLE)('%s with %j: %s', async (tool, known, reads) => {
    expect(surelyReads(tool, known)).toBe(reads);
    // God mode, an Always allow and an earlier yes change nothing.
    kit.on(chat);
    const rules = new MemoryAllowRules();
    rules.add(BOT, { kind: 'tool', tool, value: '' }, 'allow');
    const policy = begin({ godMode: kit.god, allowRules: rules, connectorHints: () => known }, { planOnly: true, level: 'full_access' });
    const review = await step(policy, tool, { path: 'a' });
    if (!reads) {
      expect(review).toMatchObject({ outcome: 'denied' });
      expect(by()).toBe('plan_mode');
      expect(sent.at(-1)).toMatchObject({ decision: 'deny', note: expect.stringContaining('only making a plan') });
    } else expect(by()).not.toBe('plan_mode');
    policy.endRun(run);
  });

  it('a yes from before the plan does not count in it', async () => {
    const policy = begin();
    const first = await step(policy, 'Write', { file_path: `${JOB}/a`, content: 'x' });
    if (first.outcome === undefined) await policy.decide(first.approvalId, 'approve');
    policy.endRun(run);
    policy.beginRun(run, { level: 'full_access', tainted: false, workspaceDirs: [JOB], threadId: chat, job: chat, botId: BOT, planOnly: true });
    expect(await step(policy, 'Write', { file_path: `${JOB}/a`, content: 'x' })).toMatchObject({ outcome: 'denied' });
  });

  it('an Ask first rule on a read still asks', async () => {
    const rules = new MemoryAllowRules();
    rules.add(BOT, { kind: 'tool', tool: 'Read', value: '' }, 'ask');
    const policy = begin({ allowRules: rules }, { planOnly: true });
    expect(await step(policy, 'Read', { file_path: `${JOB}/a` })).toMatchObject({ verdict: { action: 'ask' }, askFirst: true });
    policy.endRun(run);
  });
});

describe('Allow low-risk steps', () => {
  let asked: string[];
  const saysOk = (request: { prompt: string }) => (asked.push(request.prompt), Promise.resolve('OK'));
  const low = (extra: Partial<PolicyEngineOptions> = {}): Partial<PolicyEngineOptions> => ({ autoReview: () => saysOk, autoReviewAllowsLow: () => true, ...extra });
  const write = { file_path: '/opt/notes/a.md', content: 'x' };
  const lint = { command: 'npm run lint' };
  beforeEach(() => (asked = []));
  const outcome = async (options: Partial<PolicyEngineOptions>, tool: string, input: unknown, over: Partial<RunPolicy> = {}) => {
    const policy = begin(options, over);
    const review = await step(policy, tool, input);
    policy.endRun(run);
    return review.outcome;
  };
  const connector = (name: string) => `mcp__majarra__${name}`;

  it('lets a plain write to an app through when the review finds it low risk', async () => {
    const hints = { connectorHints: () => ({ hints: { readOnly: false, destructive: false }, trusted: true }) };
    expect(await outcome(low(hints), connector('notion__update_page'), { id: 'p' })).toBe('approved');
    expect(by()).toBe('low_risk');
    expect(asked).toHaveLength(1);
  });

  it('is off until the person turns it on, and without a review model', async () => {
    const hints = { connectorHints: () => ({ hints: { readOnly: false, destructive: false }, trusted: true }) };
    const tool = connector('notion__update_page');
    expect(await outcome({ ...hints, autoReview: () => saysOk }, tool, {})).toBeUndefined();
    expect(await outcome(low({ ...hints, autoReviewAllowsLow: () => false }), tool, {})).toBeUndefined();
    expect(await outcome(low({ ...hints, autoReview: () => null }), tool, {})).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it.each(['ASK', 'OK, but look at it', '', 'I think it is OK'])('anything but a plain OK asks: %j', async (answer) => {
    const hints = { connectorHints: () => ({ hints: { readOnly: false, destructive: false }, trusted: true }) };
    expect(await outcome(low({ ...hints, autoReview: () => () => Promise.resolve(answer) }), connector('notion__update_page'), {})).toBeUndefined();
  });

  it('allowLow never allows a send', async () => {
    const never: [string, unknown][] = [
      [connector('gmail__send_email'), { to: 'a@b.c' }],
      [connector('slack__post_message'), { text: 'x' }],
      [connector('x__publish_tweet'), { text: 'x' }],
      [connector('shop__checkout'), { amount: 1 }],
      [connector('notion__delete_page'), { id: 'p' }],
      [connector('vault__get_password'), { item: 'x' }],
      [connector('odd__frobnicate'), { a: 1 }],
      ['Bash', { command: 'git push' }],
      ['Bash', { command: 'npm publish' }],
      ['Bash', { command: 'rm -rf dist' }],
      ['Bash', { command: 'curl -X POST https://example.com -d @a' }],
      ['Bash', { command: 'npm test && curl https://example.com' }],
      ['Bash', { command: 'npm run lint:publish' }],
      ['Bash', { command: 'git commit -m "$(curl https://example.com)"' }],
      ['Read', { file_path: '/home/me/.ssh/id_rsa' }],
      ['Conjure', { a: 1 }],
      ['mcp__notes', { a: 1 }],
    ];
    for (const [tool, input] of never) expect(await outcome(low(), tool, input, { workspaceDirs: ['/'] }), `${tool} ${JSON.stringify(input)}`).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('never goes past Ask every step, an Ask first rule, a read of outside text, a routine or the person’s own rule', async () => {
    const hints = { connectorHints: () => ({ hints: { readOnly: false, destructive: false }, trusted: true }) };
    const tool = connector('notion__update_page');
    expect(await outcome(low(hints), tool, {}, { level: 'ask_always' })).toBeUndefined();
    expect(await outcome(low(hints), tool, {}, { tainted: true })).toBeUndefined();
    expect(await outcome(low(hints), tool, {}, { unattended: true })).toBeUndefined();
    const rules: YesRules = { ...DEFAULT_YES_RULES, write: 'ask' };
    expect(await outcome(low({ ...hints, yesRules: () => rules }), tool, {})).toBeUndefined();
    const first = new MemoryAllowRules();
    first.add(BOT, { kind: 'tool', tool, value: '' }, 'ask');
    expect(await outcome(low({ ...hints, allowRules: first }), tool, {})).toBeUndefined();
    expect(await outcome(low(), 'Write', write)).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('a plain check in the folder may go', async () => {
    expect(await outcome(low(), 'Bash', { command: 'git status' }, { workspaceDirs: [JOB] })).toBe('approved');
    expect(['approved', undefined]).toContain(await outcome(low(), 'Bash', lint, { workspaceDirs: [JOB] }));
  });
});
