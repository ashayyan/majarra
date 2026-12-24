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
  agentSignIn,
  probeSignIn,
  profileDirFor,
  writeHandoverFile,
  type LoginTerminalDeps,
  type SignInProbeDeps,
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

function setup(
  openLogin = vi.fn((): null => null),
  extra: { probeSignIn?: (engine: string, dir: string | null) => Promise<'signed_in' | 'signed_out' | 'not_installed' | 'unknown'>; agentSignIn?: (engine: string) => Promise<boolean> } = {},
) {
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
    ...extra,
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

  it('subscription kinds of Google, xAI and Cursor sign in with their own CLI; the ACP agent first', async () => {
    const agent = vi.fn(async (engine: string) => engine === 'grok');
    const { handlers, openLogin, store } = setup(undefined, { agentSignIn: agent });
    const google = (await handlers['accounts.add']({ kind: 'google_plan', engine: 'antigravity', label: 'Google AI Pro' })).account;
    const grok = (await handlers['accounts.add']({ kind: 'grok_plan', engine: 'grok', label: 'SuperGrok' })).account;
    const cursor = (await handlers['accounts.add']({ kind: 'cursor_plan', engine: 'cursor', label: 'Cursor Pro' })).account;
    expect(google.company).toBe('google');
    expect(grok.company).toBe('xai');
    expect(cursor.company).toBe('cursor');
    await expect(handlers['accounts.add']({ kind: 'grok_plan', engine: 'xai', label: 'x' })).rejects.toThrow();
    store.setNeedsSignIn(grok.accountId, true);
    // Grok's agent ran its own sign-in: no terminal.
    expect(await handlers['accounts.signIn']({ accountId: grok.accountId })).toEqual({ opened: true, problem: null });
    expect(openLogin).not.toHaveBeenCalled();
    expect(store.get(grok.accountId)?.needsSignIn).toBe(false);
    // Antigravity's agent advertised nothing: the terminal runs `agy login`.
    expect(await handlers['accounts.signIn']({ accountId: google.accountId })).toEqual({ opened: true, problem: null });
    expect(openLogin).toHaveBeenLastCalledWith('antigravity', null);
  });

  it('checkSignIn asks every subscription account, keeps the answer, and skips keys and Devin', async () => {
    const probe = vi.fn(async (engine: string) => (engine === 'claude' ? ('signed_in' as const) : engine === 'codex' ? ('signed_out' as const) : ('not_installed' as const)));
    const { base, handlers, store } = setup(undefined, { probeSignIn: probe });
    const claude = (await handlers['accounts.add']({ kind: 'claude_plan', engine: 'claude', label: 'Claude 2', ownProfile: true })).account;
    const codex = (await handlers['accounts.add']({ kind: 'codex_plan', engine: 'codex', label: 'Codex' })).account;
    const cursor = (await handlers['accounts.add']({ kind: 'cursor_plan', engine: 'cursor', label: 'Cursor' })).account;
    await handlers['accounts.add']({ kind: 'api_key', engine: 'openai', label: 'Key' });
    await handlers['accounts.add']({ kind: 'devin', engine: 'devin', label: 'Devin' });
    store.setNeedsSignIn(claude.accountId, true);
    const all = await handlers['accounts.checkSignIn']({});
    expect(all.results).toEqual([
      { accountId: claude.accountId, state: 'signed_in' },
      { accountId: codex.accountId, state: 'signed_out' },
      { accountId: cursor.accountId, state: 'not_installed' },
    ]);
    expect(probe).toHaveBeenCalledWith('claude', path.join(base, claude.accountId));
    expect(probe).toHaveBeenCalledWith('codex', null);
    expect(store.get(claude.accountId)?.needsSignIn).toBe(false);
    expect(store.get(codex.accountId)?.needsSignIn).toBe(true);
    expect(store.get(cursor.accountId)?.needsSignIn).toBe(false);
    expect((await handlers['accounts.checkSignIn']({ accountId: codex.accountId })).results).toEqual([{ accountId: codex.accountId, state: 'signed_out' }]);
    await expect(handlers['accounts.checkSignIn']({ accountId: '00000000-0000-4000-8000-000000000000' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('checkSignIn without a probe answers unknown and changes nothing', async () => {
    const { handlers, store } = setup();
    const codex = (await handlers['accounts.add']({ kind: 'codex_plan', engine: 'codex', label: 'Codex' })).account;
    store.setNeedsSignIn(codex.accountId, true);
    expect((await handlers['accounts.checkSignIn']({})).results).toEqual([{ accountId: codex.accountId, state: 'unknown' }]);
    expect(store.get(codex.accountId)?.needsSignIn).toBe(true);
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
    expect(calls[0]).toMatchObject({ command: 'cmd.exe', args: ['/d', '/c', 'start', '""', 'cmd.exe', '/k', 'claude auth login'] });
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
    expect(openLoginTerminal('devin', null, d)).toBe('not_a_profile');
    expect(openLoginTerminal('copilot', '/p', d)).toBe('not_a_profile');
  });

  it("every subscription engine's own login, read on the vendor's docs", () => {
    const { d, calls } = deps('linux', ['xterm']);
    for (const engine of ['copilot', 'antigravity', 'grok', 'cursor']) expect(openLoginTerminal(engine, null, d)).toBeNull();
    expect(calls.map((c) => c.args[3])).toEqual([
      'copilot login; exec sh',
      'agy login; exec sh',
      'grok login; exec sh',
      'cursor-agent login; exec sh',
    ]);
  });
});

describe('probeSignIn and agentSignIn', () => {
  const agent = (over: Partial<NonNullable<ReturnType<SignInProbeDeps['acp']>>> = {}) => ({
    probeSignIn: vi.fn(async () => 'signed_out' as const),
    authMethods: vi.fn(async () => [] as { id: string; name: string }[]),
    authenticate: vi.fn(async () => undefined),
    closeAll: vi.fn(async () => undefined),
    ...over,
  });
  const deps = (run: SignInProbeDeps['run'], acp: SignInProbeDeps['acp'] = () => null, platform: NodeJS.Platform = 'linux'): SignInProbeDeps => ({ platform, run, acp });

  it("runs the CLI's own status command and reads its exit code", async () => {
    const run = vi.fn<SignInProbeDeps['run']>(async () => 0);
    expect(await probeSignIn('claude', null, deps(run))).toBe('signed_in');
    expect(run).toHaveBeenLastCalledWith('claude', ['auth', 'status'], expect.any(Object), expect.any(Number));
    run.mockResolvedValueOnce(1);
    expect(await probeSignIn('codex', '/p', deps(run))).toBe('signed_out');
    expect(run.mock.calls.at(-1)?.slice(0, 2)).toEqual(['codex', ['login', 'status']]);
    expect(run.mock.calls.at(-1)?.[2]['CODEX_HOME']).toBe('/p');
    run.mockResolvedValueOnce('missing');
    expect(await probeSignIn('antigravity', null, deps(run))).toBe('not_installed');
    expect(run.mock.calls.at(-1)?.slice(0, 2)).toEqual(['agy', ['login', '--status']]);
    run.mockResolvedValueOnce(9009);
    expect(await probeSignIn('claude', null, deps(run, () => null, 'win32'))).toBe('not_installed');
    run.mockResolvedValueOnce('timeout');
    expect(await probeSignIn('claude', null, deps(run))).toBe('unknown');
    run.mockResolvedValueOnce(7);
    expect(await probeSignIn('claude', null, deps(run))).toBe('unknown');
  });

  it('asks with the environment a turn has, so a key a turn would not get is no sign-in', async () => {
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'k');
    vi.stubEnv('CLAUDE_CONFIG_DIR', '/c');
    const run = vi.fn<SignInProbeDeps['run']>(async () => 0);
    await probeSignIn('claude', null, deps(run)).finally(() => vi.unstubAllEnvs());
    expect(run.mock.calls[0]?.[2]).toMatchObject({ CLAUDE_CONFIG_DIR: '/c' });
    expect(run.mock.calls[0]?.[2]).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
  });

  it('asks the ACP agent when there is no status command, and stops it after', async () => {
    const run = vi.fn<SignInProbeDeps['run']>(async () => 0);
    const a = agent();
    expect(await probeSignIn('grok', null, deps(run, () => a))).toBe('signed_out');
    expect(a.probeSignIn).toHaveBeenCalled();
    expect(a.closeAll).toHaveBeenCalled();
    expect(await probeSignIn('cursor', null, deps(run, () => null))).toBe('not_installed');
    expect(await probeSignIn('openai', null, deps(run))).toBe('unknown');
    expect(run).not.toHaveBeenCalled();
    expect(await probeSignIn('copilot', null, deps(run, () => { throw new Error('x'); }))).toBe('unknown');
  });

  it("runs the agent's first advertised method; none or an at-once refusal falls back to the terminal", async () => {
    const none = agent();
    expect(await agentSignIn('copilot', { acp: () => none })).toBe(false);
    expect(none.closeAll).toHaveBeenCalled();
    const ok = agent({ authMethods: vi.fn(async () => [{ id: 'xai-login', name: 'Sign in' }]) });
    expect(await agentSignIn('grok', { acp: () => ok })).toBe(true);
    expect(ok.authenticate).toHaveBeenCalledWith('xai-login');
    const refused = agent({ authMethods: vi.fn(async () => [{ id: 'm', name: 'M' }]), authenticate: vi.fn(async () => Promise.reject(new Error('no'))) });
    expect(await agentSignIn('cursor', { acp: () => refused })).toBe(false);
    expect(await agentSignIn('claude', { acp: () => ok })).toBe(false);
    expect(await agentSignIn('cursor', { acp: () => null })).toBe(false);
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
