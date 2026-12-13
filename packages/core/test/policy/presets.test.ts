/**
 * P7-B5: the permission presets from T3 Code (ROADMAP R2) are Majarra's existing levels, not a
 * second system. Supervised is Ask for risky steps (the default), Auto-accept edits is a bot's
 * Just do it, Full is a chat's Full access (picked per chat, after a warning and a second press),
 * and Ask every time is stricter than any of them. This file pins each preset's allow/ask table
 * over the same calls, and that nothing turns Full access on by itself.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { PolicyLevel, YesRules } from '@majarra/shared';
import { decideApproval, resolveApprovalLevel, resolveChatMode, type ApprovalCall } from '../../src/policy/approval-policy.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const WS = '/home/u/majarra/workspace';

const CALLS = {
  read: { tool: 'Read', engineRisk: 'low', input: { file_path: `${WS}/notes.md` } },
  editInside: { tool: 'Edit', engineRisk: 'high', input: { file_path: `${WS}/a.ts`, old_string: 'a', new_string: 'b' } },
  command: { tool: 'Bash', engineRisk: 'high', input: { command: 'npm test' } },
  appWrite: { tool: 'mcp__majarra__notion__update_page', engineRisk: 'medium', input: { id: 'p' } },
  appSend: { tool: 'mcp__majarra__gmail__send_email', engineRisk: 'medium', input: { to: 'a@b.c' } },
  appDelete: { tool: 'mcp__majarra__notion__delete_page', engineRisk: 'medium', input: { id: 'p' } },
  pay: { tool: 'mcp__majarra__shop__checkout', engineRisk: 'medium', input: { cart: 'c1' } },
  password: { tool: 'Read', engineRisk: 'low', input: { file_path: `${WS}/.env` } },
  outside: { tool: 'Write', engineRisk: 'high', input: { file_path: '/home/u/Desktop/a.txt', content: 'x' } },
  system: { tool: 'Bash', engineRisk: 'high', input: { command: 'sudo reboot' } },
} satisfies Record<string, ApprovalCall>;

type Kind = keyof typeof CALLS;
type Row = Record<Kind, 'ask' | 'allow'>;

const ASK_ALL: Row = {
  read: 'ask',
  editInside: 'ask',
  command: 'ask',
  appWrite: 'ask',
  appSend: 'ask',
  appDelete: 'ask',
  pay: 'ask',
  password: 'ask',
  outside: 'ask',
  system: 'ask',
};

/** Preset → level → what each call does on a thread that has not read the web. */
const PRESETS: readonly { readonly preset: string; readonly level: PolicyLevel; readonly row: Row }[] = [
  { preset: 'Ask every time', level: 'ask_always', row: ASK_ALL },
  { preset: 'Supervised (Ask for risky steps, the default)', level: 'ask_risky', row: ASK_ALL },
  { preset: 'Auto-accept edits (Just do it)', level: 'just_do_it', row: { ...ASK_ALL, read: 'allow', editInside: 'allow' } },
  { preset: 'Full (Full access)', level: 'full_access', row: { ...ASK_ALL, read: 'allow', editInside: 'allow', command: 'allow', appWrite: 'allow' } },
];

describe('permission presets: allow/ask table (P7-B5)', () => {
  for (const { preset, level, row } of PRESETS) {
    for (const [kind, expected] of Object.entries(row) as [Kind, 'ask' | 'allow'][]) {
      it(`${preset}: ${kind} → ${expected}`, () => {
        expect(decideApproval({ level, tainted: false, workspaceDirs: [WS] }, CALLS[kind]).action).toBe(expected);
      });
    }
  }

  it('after reading the web, no preset runs a command or an app write unasked', () => {
    for (const { level } of PRESETS) {
      const ctx = { level, tainted: true, workspaceDirs: [WS] };
      expect(decideApproval(ctx, CALLS.command).action).toBe('ask');
      expect(decideApproval(ctx, CALLS.appWrite).action).toBe('ask');
    }
  });

  it('paying, sending, deleting, passwords and anything outside the workspace ask in every preset, whatever the yes rules say', () => {
    // A forged settings row that tries to waive even spend and passwords (the schema refuses it).
    const loosest = { send: 'no_ask', publish: 'no_ask', delete: 'no_ask', write: 'no_ask', spend: 'no_ask', password: 'no_ask' } as unknown as YesRules;
    for (const { level } of PRESETS) {
      for (const kind of ['pay', 'password', 'outside', 'system'] as const) {
        expect(decideApproval({ level, tainted: false, workspaceDirs: [WS], yesRules: loosest }, CALLS[kind]).action).toBe('ask');
      }
      if (level !== 'just_do_it' && level !== 'full_access') {
        expect(decideApproval({ level, tainted: false, workspaceDirs: [WS], yesRules: loosest }, CALLS.appSend).action).toBe('ask');
      }
    }
    // Under the default yes rules a send and a delete ask in every preset.
    for (const { level } of PRESETS) {
      expect(decideApproval({ level, tainted: false, workspaceDirs: [WS] }, CALLS.appSend).action).toBe('ask');
      expect(decideApproval({ level, tainted: false, workspaceDirs: [WS] }, CALLS.appDelete).action).toBe('ask');
    }
  });
});

describe('Full access is never set by default (P7-B5)', () => {
  let db: DatabaseSync;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
  });
  afterEach(() => db.close());

  it('a new bot starts Supervised, and a bot level can never be Full access', () => {
    const bot = new BotStore(db).create({ name: 'Helper', avatar: 'oasis' });
    expect(bot.approvalLevel).toBe('ask_risky');
    expect(resolveApprovalLevel('full_access')).toBe('ask_risky');
    expect(() => db.prepare("UPDATE bot SET approval_level = 'full_access' WHERE id = ?").run(bot.id)).toThrow();
  });

  it('a new chat has no mode of its own, and an unknown stored mode fails closed', () => {
    const threads = new ThreadStore(db);
    const plain = threads.create({ title: 'plain' });
    expect(threads.choice(plain.id)).toEqual({});
    expect(resolveChatMode(undefined)).toBe('ask_always');
    expect(resolveChatMode('full')).toBe('ask_always');
  });
});
