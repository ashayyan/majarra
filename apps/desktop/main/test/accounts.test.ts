import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { AccountStore, AccountSwitcher, BotStore, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
import {
  accountIdOfProfileDir,
  codexReading,
  createAccountsIpc,
  gitState,
  openLoginTerminal,
  profileDirFor,
  writeHandoverFile,
  type LoginTerminalDeps,
} from '../src/accounts.js';
import { createDefaultHandlers, NotFoundError, NotImplementedError } from '../src/handlers.js';

// Accounts and handover (owner, 2026-12-17): the profile folder, the sign-in terminal, HANDOVER.md
// and the accounts.* handlers.

const dbs: DatabaseSync[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tmp = (): string => {
  const d = mkdtempSync(path.join(tmpdir(), 'majarra-accounts-'));
  dirs.push(d);
  return d;
};

function setup(openLogin = vi.fn((): null => null)) {
  const db = openDatabase(':memory:');
  runMigrations(db);
  dbs.push(db);
  const base = tmp();
  const store = new AccountStore(db);
  const switcher = new AccountSwitcher({ db, accounts: store, profileDir: (id) => profileDirFor(base, id) });
  const bots = new BotStore(db);
  const threads = new ThreadStore(db);
  const openFile = vi.fn(async () => true);
  const accounts = createAccountsIpc({
    store,
    switcher,
    profileDir: (id) => profileDirFor(base, id),
    botExists: (botId) => bots.get(botId) !== null,
    openLogin,
    openFile,
  });
  return { db, base, store, bots, threads, openLogin, openFile, handlers: createDefaultHandlers({ appVersion: '0.0.0', accounts }) };
}

describe('accounts.* handlers', () => {
  it('adds, lists, updates, orders and removes accounts; an own profile gets an empty folder', async () => {
    const { base, bots, handlers } = setup();
    const a = (await handlers['accounts.add']({ kind: 'claude_plan', engine: 'claude', label: 'Claude Max', planName: 'Max 20x' })).account;
    const b = (await handlers['accounts.add']({ kind: 'claude_plan', engine: 'claude', label: 'Claude 2', ownProfile: true })).account;
    expect(a).toMatchObject({ limitPercent: 90, company: 'anthropic', ownProfile: false, usage: { percent: null, source: 'none' } });
    expect(readdirSync(base)).toEqual([b.accountId]);
    expect(readdirSync(path.join(base, b.accountId))).toEqual([]);
    expect((await handlers['accounts.update']({ accountId: a.accountId, limitPercent: 75 })).account.limitPercent).toBe(75);
    const bot = bots.create({ name: 'Own', avatar: 'sky' });
    await handlers['accounts.reorder']({ accountIds: [b.accountId, a.accountId], botId: bot.id });
    const listed = await handlers['accounts.list']({ botId: bot.id });
    expect(listed.ownOrder).toBe(true);
    expect(listed.accounts.map((x) => x.label)).toEqual(['Claude 2', 'Claude Max']);
    expect(listed.settings).toEqual({ askBeforeSwitch: false, sameCompany: false });
    expect(await handlers['accounts.setSettings']({ sameCompany: true })).toEqual({ askBeforeSwitch: false, sameCompany: true });
    expect(await handlers['accounts.remove']({ accountId: a.accountId })).toEqual({ removed: true });
    await expect(handlers['accounts.update']({ accountId: a.accountId, label: 'x' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(handlers['accounts.list']({ botId: '00000000-0000-4000-8000-000000000000' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('sign-in opens the CLI login for Claude and Codex plans only, pointed at the profile folder', async () => {
    const { base, handlers, openLogin } = setup();
    const own = (await handlers['accounts.add']({ kind: 'codex_plan', engine: 'codex', label: 'Codex 2', ownProfile: true })).account;
    const plain = (await handlers['accounts.add']({ kind: 'claude_plan', engine: 'claude', label: 'Claude' })).account;
    const key = (await handlers['accounts.add']({ kind: 'api_key', engine: 'openai', label: 'Key' })).account;
    expect(await handlers['accounts.signIn']({ accountId: own.accountId })).toEqual({ opened: true, problem: null });
    expect(openLogin).toHaveBeenLastCalledWith('codex', path.join(base, own.accountId));
    await handlers['accounts.signIn']({ accountId: plain.accountId });
    expect(openLogin).toHaveBeenLastCalledWith('claude', null);
    expect(await handlers['accounts.signIn']({ accountId: key.accountId })).toEqual({ opened: false, problem: 'not_a_profile' });
  });

  it("reads a chat's switches and opens its handover only when one was written", async () => {
    const { db, threads, handlers, openFile } = setup();
    const threadId = threads.create({ title: 't' }).id;
    expect(await handlers['accounts.chat']({ threadId })).toEqual({ account: null, switches: [], ask: null });
    expect(await handlers['accounts.openHandover']({ threadId })).toEqual({ opened: false });
    const folder = tmp();
    const file = writeHandoverFile(folder, '# HANDOVER\n');
    db.prepare(
      "INSERT INTO account_switch (id, thread_id, from_label, to_label, percent, handover_path, created_at) VALUES ('11111111-1111-4111-8111-111111111111', ?, 'A', 'B', 90, ?, '2026-12-17T10:00:00.000Z')",
    ).run(threadId, file);
    expect((await handlers['accounts.chat']({ threadId })).switches).toEqual([
      { switchId: '11111111-1111-4111-8111-111111111111', fromLabel: 'A', toLabel: 'B', percent: 90, handover: true, at: '2026-12-17T10:00:00.000Z' },
    ]);
    expect(await handlers['accounts.openHandover']({ threadId })).toEqual({ opened: true });
    expect(openFile).toHaveBeenCalledWith(file);
    expect(readFileSync(file, 'utf8')).toBe('# HANDOVER\n');
    expect(await handlers['accounts.answerSwitch']({ threadId, switchNow: true })).toEqual({ switched: false });
  });

  it('without accounts, accounts.* are not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['accounts.list']({})).rejects.toBeInstanceOf(NotImplementedError);
  });
});

describe('openLoginTerminal', () => {
  const deps = (platform: NodeJS.Platform, has: readonly string[] = []) => {
    const calls: { command: string; args: readonly string[]; env: NodeJS.ProcessEnv | undefined }[] = [];
    const d: LoginTerminalDeps = {
      platform,
      has: (p) => has.includes(p),
      spawn: (command, args, options) => {
        calls.push({ command, args, env: options.env });
        return { unref: () => undefined, on: () => undefined };
      },
    };
    return { d, calls };
  };

  it('Windows: a new console running the CLI login, the folder only in the environment', () => {
    const { d, calls } = deps('win32');
    expect(openLoginTerminal('claude', 'C:\\p\\1', d)).toBeNull();
    expect(calls[0]).toMatchObject({ command: 'cmd.exe', args: ['/d', '/c', 'start', '""', 'cmd.exe', '/k', 'claude'] });
    expect(calls[0]?.env?.['CLAUDE_CONFIG_DIR']).toBe('C:\\p\\1');
  });

  it('macOS: Terminal runs the login with the variable quoted', () => {
    const { d, calls } = deps('darwin');
    expect(openLoginTerminal('codex', "/Users/a/Application Support/it's", d)).toBeNull();
    expect(calls[0]?.command).toBe('osascript');
    expect(calls[0]?.args[1]).toBe(`tell application "Terminal" to do script "CODEX_HOME='/Users/a/Application Support/it'\\\\''s' codex login"`);
  });

  it('Linux: the first terminal found, or no_terminal; other engines have no login here', () => {
    const { d, calls } = deps('linux', ['xterm']);
    expect(openLoginTerminal('codex', null, d)).toBeNull();
    expect(calls[0]).toMatchObject({ command: 'xterm', args: ['-e', 'sh', '-c', 'codex login; exec sh'] });
    expect(calls[0]?.env?.['CODEX_HOME']).toBe(process.env['CODEX_HOME']);
    expect(openLoginTerminal('claude', '/p', deps('linux').d)).toBe('no_terminal');
    expect(openLoginTerminal('copilot', null, d)).toBe('not_a_profile');
  });
});

describe('profile folders, git state and Codex readings', () => {
  it('names a profile folder by its account id', () => {
    expect(accountIdOfProfileDir(profileDirFor('/base', 'abc'))).toBe('abc');
  });

  it('reads branch, last commit and changed files; null without git', () => {
    const run = (args: readonly string[]): string =>
      args[0] === 'rev-parse' ? 'claude/x\n' : args[0] === 'log' ? 'abc123 Fix\n' : ' M src/a.ts\n?? new.md\n';
    expect(gitState('/w', run)).toEqual({ branch: 'claude/x', commit: 'abc123 Fix', files: ['src/a.ts', 'new.md'] });
    expect(gitState(null, run)).toBeNull();
    expect(
      gitState('/w', () => {
        throw new Error('not a repo');
      }),
    ).toBeNull();
  });

  it("turns a Codex snapshot into the fuller window's reading", () => {
    expect(
      codexReading({
        accountType: 'chatgpt',
        planType: 'pro',
        primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 1000 },
        secondary: { usedPercent: 92, windowDurationMins: 10080, resetsAt: 2000 },
        limitReached: null,
        updatedAt: 1,
      }),
    ).toEqual({ usedPercent: 92, windowMins: 10080, resetsAt: 2_000_000, limited: false });
  });
});
