/**
 * God mode (2026-12-17) inside PolicyEngine: a step runs with no card only while God mode covers
 * the run's chat, within its window and cap; a floor is denied with no card; once it is off (window
 * over, kill switch) the ordinary policy asks again. The person's stricter rules still win.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineInput } from '@majarra/shared';
import { PolicyEngine, type PolicyEngineOptions } from '../../src/policy/policy-engine.js';
import { GodMode, type GodModeAuditEntry } from '../../src/policy/god-mode.js';
import { MemoryAllowRules } from '../../src/policy/always-allow.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const WS = '/home/u/majarra/workspace';
const RUN = 'run-1';
const BOT = '33333333-3333-4333-8333-333333333333';

let db: DatabaseSync;
let sent: { runId: string; input: EngineInput }[];
let threadId: string;
let ids: number;
let clock: number;
let god: GodMode;
let audit: GodModeAuditEntry[];

function make(extra: Partial<PolicyEngineOptions> = {}): PolicyEngine {
  return new PolicyEngine({
    db,
    send: async (runId, input) => {
      sent.push({ runId, input });
    },
    now: () => new Date(clock),
    newId: () => `id-${++ids}`,
    godMode: god,
    ...extra,
  });
}

let n = 0;
async function step(policy: PolicyEngine, name: string, input: unknown) {
  n += 1;
  policy.recordToolCall(RUN, { toolCallId: `tc-${n}`, name, input });
  return policy.review(RUN, { approvalId: `ap-${n}`, toolCallId: `tc-${n}`, tool: name, summary: name, risk: 'high' });
}

const on = (over: Partial<Parameters<GodMode['enable']>[0]> = {}) =>
  god.enable({ scope: { kind: 'chat', threadId }, minutes: 15, untilJobEnd: true, cap: 50, currency: 'SAR', phrase: 'I take the risk', ...over });

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threadId = new ThreadStore(db).create({ title: 't' }).id;
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', 'running', '2026-12-17T12:00:00.000Z')").run(RUN, threadId);
  sent = [];
  ids = 0;
  clock = Date.UTC(2026, 11, 17, 12, 0, 0);
  audit = [];
  god = new GodMode({ now: () => clock, audit: (e) => audit.push(e), paymentReady: () => true });
});
afterEach(() => db.close());

describe('PolicyEngine with God mode', () => {
  it('asks as before while God mode is off', async () => {
    const policy = make();
    policy.beginRun(RUN, { level: 'ask_risky', tainted: false, workspaceDirs: [WS], threadId });
    expect((await step(policy, 'Bash', { command: 'winget install Spotify.Spotify' })).verdict.action).toBe('ask');
    policy.endRun(RUN);
  });

  it('runs a step with no card while on, recorded as decided by god_mode, even after a web read', async () => {
    on();
    const policy = make();
    policy.beginRun(RUN, { level: 'ask_always', tainted: true, workspaceDirs: [WS], threadId });
    const review = await step(policy, 'Bash', { command: 'winget install Spotify.Spotify' });
    expect(review).toMatchObject({ verdict: { action: 'allow' }, outcome: 'approved', godAllowed: true });
    expect(policy.pendingFor(RUN)).toEqual([]);
    expect(sent.at(-1)?.input).toMatchObject({ decision: 'approve' });
    expect(db.prepare('SELECT decision, decided_by FROM approval').all()).toEqual([{ decision: 'approved', decided_by: 'god_mode' }]);
  });

  it('only while within its window: at the end of the window the step asks again', async () => {
    on({ minutes: 15 });
    const policy = make();
    policy.beginRun(RUN, { level: 'ask_risky', tainted: false, workspaceDirs: [WS], threadId });
    expect((await step(policy, 'Bash', { command: 'npm run build' })).verdict.action).toBe('allow');
    clock += 15 * 60_000;
    expect((await step(policy, 'Bash', { command: 'npm run build' })).verdict.action).toBe('ask');
    policy.endRun(RUN);
  });

  it('only within its cap: a purchase over what is left is refused with no card', async () => {
    on({ cap: 50 });
    const policy = make();
    policy.beginRun(RUN, { level: 'ask_risky', tainted: false, workspaceDirs: [WS], threadId });
    expect((await step(policy, 'mcp__majarra__shop__checkout', { amount: 30, currency: 'SAR' })).godAllowed).toBe(true);
    const over = await step(policy, 'mcp__majarra__shop__checkout', { amount: 30, currency: 'SAR' });
    expect(over).toMatchObject({ godRefused: 'over_cap', outcome: 'denied' });
    expect(policy.pendingFor(RUN)).toEqual([]);
  });

  it('the kill switch turns it off: the next step asks', async () => {
    on();
    const policy = make();
    policy.beginRun(RUN, { level: 'ask_risky', tainted: false, workspaceDirs: [WS], threadId });
    god.stop(undefined, 'kill_switch');
    expect((await step(policy, 'Bash', { command: 'npm run build' })).verdict.action).toBe('ask');
    policy.endRun(RUN);
  });

  it('every floor is denied with no card, and the logbook says which floor', async () => {
    on();
    const policy = make();
    policy.beginRun(RUN, { level: 'full_access', tainted: false, workspaceDirs: [WS], threadId });
    const floors: [string, unknown, string][] = [
      ['PowerShell', { command: 'Set-MpPreference -DisableRealtimeMonitoring $true' }, 'security_off'],
      ['mcp__majarra__pc_control__open', { app: 'bitwarden.exe' }, 'locked_app'],
      ['Read', { file_path: '/home/u/.codex/auth.json' }, 'credential'],
      ['mcp__majarra__web_browser__type', { target: '#n', text: '4111111111111111' }, 'card_number'],
      ['mcp__majarra__broker__place_trade', { symbol: 'X' }, 'trade'],
    ];
    for (const [tool, input, floor] of floors) {
      expect(await step(policy, tool, input)).toMatchObject({ godRefused: floor, outcome: 'denied' });
    }
    expect(policy.pendingFor(RUN)).toEqual([]);
    expect(audit.filter((e) => e.summary.startsWith('refused:')).map((e) => e.summary.split(' ')[1])).toEqual(floors.map((f) => f[2]));
  });

  it('a step God mode cannot judge goes to the ordinary policy, which asks', async () => {
    on();
    const policy = make();
    policy.beginRun(RUN, { level: 'ask_risky', tainted: false, workspaceDirs: [WS], threadId });
    expect((await step(policy, 'Bash', { command: 'rm -rf build' })).verdict.action).toBe('ask');
    policy.endRun(RUN);
  });

  it('the person\u2019s Ask first rule still wins over God mode', async () => {
    on({ scope: { kind: 'bot', botId: BOT } });
    const rules = new MemoryAllowRules();
    rules.add(BOT, { kind: 'tool', tool: 'Bash', value: '' }, 'ask');
    const policy = make({ allowRules: rules });
    policy.beginRun(RUN, { level: 'ask_risky', tainted: false, workspaceDirs: [WS], threadId, botId: BOT });
    const review = await step(policy, 'Bash', { command: 'npm run build' });
    expect(review.verdict.action).toBe('ask');
    policy.endRun(RUN);
  });

  it('a run with no chat is never covered', async () => {
    on();
    const policy = make();
    policy.beginRun(RUN, { level: 'ask_risky', tainted: false, workspaceDirs: [WS] });
    expect((await step(policy, 'Bash', { command: 'npm run build' })).verdict.action).toBe('ask');
    policy.endRun(RUN);
  });
});
