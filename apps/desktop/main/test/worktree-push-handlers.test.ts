/**
 * P7-B4 integration, main's side: push and open a pull request from a chat's git copy. A temp repo
 * whose github.com remote is pointed (by git's insteadOf) at a local bare repo. Nothing reaches
 * the remote until the person approves that one ask; an ask is used once; the GitHub token never
 * appears in .git, an argument, a log or the database.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThreadStore, WorktreeManager, openDatabase, runGit, runMigrations } from '@majarra/core';
import { worktreeResponseSchemas } from '@majarra/shared';
import { createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';
import { createWorktreeService, githubFromConnections, type WorktreeLogEntry } from '../src/worktrees.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const ISOLATED = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const TOKEN = 'gho_MainPushTokenNeverShown0123456789';
const TOKEN_B64 = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
const GITHUB_URL = 'https://github.com/acme/widgets.git';
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...ISOLATED } }).trim();

function allText(dir: string): string {
  let out = '';
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    out += statSync(full).isDirectory() ? allText(full) : readFileSync(full).toString('latin1');
  }
  return out;
}

function dbText(db: DatabaseSync): string {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
  return tables.map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t.name}"`).all())).join('\n');
}

let base = '';
let repo = '';
let remote = '';
beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'majarra-wtp-'));
  repo = path.join(base, 'project');
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { env: { ...process.env, ...ISOLATED } });
  git(repo, 'config', 'user.name', 'Test Person');
  git(repo, 'config', 'user.email', 'person@example.com');
  git(repo, 'config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'first');
  remote = path.join(base, 'remote.git');
  git(base, 'init', '-q', '--bare', '--initial-branch=main', remote);
  git(repo, 'remote', 'add', 'origin', GITHUB_URL);
  git(repo, 'config', `url.${remote.replace(/\\/g, '/')}.insteadOf`, GITHUB_URL);
  git(repo, 'push', '-q', 'origin', 'main');
});
afterEach(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

type FetchCall = { url: string; init: RequestInit };

function setup(opts: { token?: string | null; prStatus?: number } = {}) {
  const db = openDatabase(':memory:');
  runMigrations(db);
  const threads = new ThreadStore(db);
  const threadId = threads.create({ title: 'Code' }).id;
  const args: string[][] = [];
  const manager = new WorktreeManager({
    db,
    rootDir: path.join(base, 'copies'),
    env: ISOLATED,
    run: (command, a, o) => {
      args.push([...a]);
      return runGit(command, a, o);
    },
  });
  const logs: WorktreeLogEntry[] = [];
  const fetchCalls: FetchCall[] = [];
  const opened: string[] = [];
  let signInEnded = 0;
  let id = 0;
  const service = createWorktreeService({
    manager,
    pickFolder: async () => repo,
    log: (e) => logs.push(e),
    github: {
      token: async () => (opts.token === undefined ? TOKEN : opts.token),
      signInEnded: () => {
        signInEnded += 1;
      },
    },
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      fetchCalls.push({ url: String(url), init: init ?? {} });
      const status = opts.prStatus ?? 201;
      return new Response(JSON.stringify(status === 201 ? { number: 12, html_url: 'https://github.com/acme/widgets/pull/12' } : {}), { status });
    }) as typeof fetch,
    openExternal: (url) => {
      opened.push(url);
    },
    newId: () => `ask-${++id}`,
  });
  const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, worktrees: service });
  return { db, threadId, manager, dispatch: createIpcDispatcher(handlers), logs, args, fetchCalls, opened, signInEnded: () => signInEnded };
}

async function withCommit(h: ReturnType<typeof setup>): Promise<string> {
  await h.dispatch('worktree.create', { threadId: h.threadId });
  const dir = h.manager.cwdFor(h.threadId) as string;
  writeFileSync(path.join(dir, 'b.txt'), 'two\n');
  await h.dispatch('worktree.commit', { threadId: h.threadId, message: 'Add b' });
  return dir;
}

const branches = (): string => git(remote, 'for-each-ref', '--format=%(refname)');

describe('push and pull request from the changes (P7-B4)', () => {
  it('push is blocked until approved, then succeeds; the token is nowhere', async () => {
    const h = setup();
    const dir = await withCommit(h);
    const branch = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');

    const asked = await h.dispatch('worktree.ask', { threadId: h.threadId, action: 'push' });
    expect(asked).toMatchObject({
      ok: true,
      data: {
        problem: null,
        ask: { askId: 'ask-1', action: 'push', repo: 'acme/widgets', remote: 'https://github.com/acme/widgets', branch, base: 'main', title: null },
      },
    });
    expect(worktreeResponseSchemas['worktree.ask'].safeParse((asked as { data: unknown }).data).success).toBe(true);
    // Asking sent nothing.
    expect(branches()).toBe('refs/heads/main');

    // A deny sends nothing, and that ask is used up.
    expect(await h.dispatch('worktree.decide', { threadId: h.threadId, askId: 'ask-1', decision: 'deny' })).toMatchObject({
      ok: true,
      data: { done: 'denied', problem: null },
    });
    expect(branches()).toBe('refs/heads/main');
    expect(await h.dispatch('worktree.decide', { threadId: h.threadId, askId: 'ask-1', decision: 'approve' })).toMatchObject({
      ok: true,
      data: { done: null, problem: 'expired' },
    });
    expect(branches()).toBe('refs/heads/main');

    // An approve of a new ask pushes, once.
    await h.dispatch('worktree.ask', { threadId: h.threadId, action: 'push' });
    const done = await h.dispatch('worktree.decide', { threadId: h.threadId, askId: 'ask-2', decision: 'approve' });
    expect(done).toMatchObject({ ok: true, data: { done: 'pushed', pr: null, problem: null } });
    expect(worktreeResponseSchemas['worktree.decide'].safeParse((done as { data: unknown }).data).success).toBe(true);
    expect(git(remote, 'rev-parse', `refs/heads/${branch}`)).toBe(git(dir, 'rev-parse', 'HEAD'));
    expect(await h.dispatch('worktree.decide', { threadId: h.threadId, askId: 'ask-2', decision: 'approve' })).toMatchObject({
      ok: true,
      data: { problem: 'expired' },
    });
    // Up to date now: nothing more to ask about.
    expect(await h.dispatch('worktree.ask', { threadId: h.threadId, action: 'push' })).toMatchObject({ ok: true, data: { ask: null, problem: 'up_to_date' } });

    // The token never landed in git's files, an argument, a log or the database.
    for (const d of [path.join(repo, '.git'), dir, remote]) {
      const text = allText(d);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(TOKEN_B64);
    }
    expect(readFileSync(path.join(repo, '.git', 'config'), 'utf8')).not.toMatch(/extraheader|x-access-token/i);
    expect(JSON.stringify(h.args)).not.toContain(TOKEN);
    expect(JSON.stringify(h.args)).not.toContain(TOKEN_B64);
    const logged = JSON.stringify(h.logs);
    for (const word of [TOKEN, TOKEN_B64, 'acme', 'widgets', branch, 'project']) expect(logged).not.toContain(word);
    expect(dbText(h.db)).not.toContain(TOKEN);
    expect(h.logs).toContainEqual({ event: 'worktree-pushed' });
    expect(h.logs).toContainEqual({ event: 'worktree-share-denied', action: 'push' });
  });

  it('an ask belongs to its chat and ends after ten minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const h = setup();
      await withCommit(h);
      await h.dispatch('worktree.ask', { threadId: h.threadId, action: 'push' });
      expect(await h.dispatch('worktree.decide', { threadId: 'another', askId: 'ask-1', decision: 'approve' })).toMatchObject({
        ok: true,
        data: { problem: 'expired' },
      });
      await h.dispatch('worktree.ask', { threadId: h.threadId, action: 'push' });
      vi.setSystemTime(Date.now() + 10 * 60_000 + 1);
      expect(await h.dispatch('worktree.decide', { threadId: h.threadId, askId: 'ask-2', decision: 'approve' })).toMatchObject({
        ok: true,
        data: { problem: 'expired' },
      });
      expect(branches()).toBe('refs/heads/main');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says plainly when GitHub is not connected or the remote is not on github.com', async () => {
    const none = setup({ token: null });
    await withCommit(none);
    expect(await none.dispatch('worktree.ask', { threadId: none.threadId, action: 'push' })).toMatchObject({ ok: true, data: { ask: null, problem: 'no_connection' } });

    const h = setup();
    await withCommit(h);
    git(repo, 'remote', 'set-url', 'origin', 'https://gitlab.com/acme/widgets.git');
    expect(await h.dispatch('worktree.ask', { threadId: h.threadId, action: 'push' })).toMatchObject({ ok: true, data: { ask: null, problem: 'not_github' } });
    expect(branches()).toBe('refs/heads/main');
  });

  it('opens a pull request only after a push and the person’s yes', async () => {
    const h = setup();
    const dir = await withCommit(h);
    const branch = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
    const pr = { threadId: h.threadId, action: 'pr', title: 'Add b', body: 'From the chat' };
    expect(await h.dispatch('worktree.ask', pr)).toMatchObject({ ok: true, data: { ask: null, problem: 'not_pushed' } });

    await h.dispatch('worktree.ask', { threadId: h.threadId, action: 'push' });
    await h.dispatch('worktree.decide', { threadId: h.threadId, askId: 'ask-1', decision: 'approve' });
    expect(await h.dispatch('worktree.ask', pr)).toMatchObject({
      ok: true,
      data: { problem: null, ask: { askId: 'ask-2', action: 'pr', repo: 'acme/widgets', branch, base: 'main', title: 'Add b' } },
    });
    expect(h.fetchCalls).toHaveLength(0);
    // Nothing opened yet: before the yes, the window cannot open anything.
    expect(await h.dispatch('worktree.openPr', { threadId: h.threadId })).toEqual({ ok: true, data: { opened: false } });

    const done = await h.dispatch('worktree.decide', { threadId: h.threadId, askId: 'ask-2', decision: 'approve' });
    expect(done).toMatchObject({ ok: true, data: { done: 'pr_opened', pr: { number: 12, url: 'https://github.com/acme/widgets/pull/12' }, problem: null } });
    expect(h.fetchCalls).toHaveLength(1);
    const call = h.fetchCalls[0] as FetchCall;
    expect(call.url).toBe('https://api.github.com/repos/acme/widgets/pulls');
    expect(JSON.parse(String(call.init.body))).toEqual({ title: 'Add b', body: 'From the chat', head: branch, base: 'main' });

    expect(await h.dispatch('worktree.openPr', { threadId: h.threadId })).toEqual({ ok: true, data: { opened: true } });
    expect(h.opened).toEqual(['https://github.com/acme/widgets/pull/12']);
    expect(JSON.stringify(h.logs)).not.toContain('Add b');
  });

  it('a pull request refused for the sign-in marks it ended', async () => {
    const h = setup({ prStatus: 401 });
    await withCommit(h);
    await h.dispatch('worktree.ask', { threadId: h.threadId, action: 'push' });
    await h.dispatch('worktree.decide', { threadId: h.threadId, askId: 'ask-1', decision: 'approve' });
    await h.dispatch('worktree.ask', { threadId: h.threadId, action: 'pr', title: 'Add b', body: '' });
    expect(await h.dispatch('worktree.decide', { threadId: h.threadId, askId: 'ask-2', decision: 'approve' })).toMatchObject({
      ok: true,
      data: { done: null, pr: null, problem: 'auth' },
    });
    expect(h.signInEnded()).toBe(1);
  });

  it('refuses a force or a branch from the window', async () => {
    const h = setup();
    await withCommit(h);
    expect(await h.dispatch('worktree.ask', { threadId: h.threadId, action: 'push', force: true })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    expect(await h.dispatch('worktree.ask', { threadId: h.threadId, action: 'push', branch: 'main' })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    expect(await h.dispatch('worktree.decide', { threadId: h.threadId, askId: 'x', decision: 'approve', always: true })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });
});

describe('githubFromConnections', () => {
  it('reads the GitHub connection’s fresh token and marks it ended on GitHub’s refusal', async () => {
    const marked: string[] = [];
    const store = {
      list: () => [
        { id: 'c-notion', serverUrl: 'https://mcp.notion.com/mcp' },
        { id: 'c-gh', serverUrl: 'https://api.githubcopilot.com/mcp' },
      ],
      authorization: async (id: string) => (id === 'c-gh' ? `Bearer ${TOKEN}` : null),
      markNeedsSignIn: (id: string) => {
        marked.push(id);
      },
    };
    const gh = githubFromConnections(store, 'https://api.githubcopilot.com/mcp/');
    expect(await gh.token()).toBe(TOKEN);
    gh.signInEnded?.();
    expect(marked).toEqual(['c-gh']);
    const none = githubFromConnections({ ...store, list: () => [] }, 'https://api.githubcopilot.com/mcp/');
    expect(await none.token()).toBeNull();
    const ended = githubFromConnections({ ...store, authorization: async () => null }, 'https://api.githubcopilot.com/mcp/');
    expect(await ended.token()).toBeNull();
  });
});
