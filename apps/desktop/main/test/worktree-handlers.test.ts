/**
 * P7-B4: main's side of a chat's git worktree. The folder comes from main's own dialog; apply and
 * discard need confirm: true (the person's second press); logs carry codes only.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThreadStore, WorktreeManager, openDatabase, runMigrations } from '@majarra/core';
import { worktreeResponseSchemas } from '@majarra/shared';
import { createDefaultHandlers, NotImplementedError } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';
import { createFolderPicker, createWorktreeService, type WorktreeLogEntry } from '../src/worktrees.js';

const ISOLATED = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...ISOLATED } }).trim();

let base = '';
let repo = '';
beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'majarra-wth-'));
  repo = path.join(base, 'project');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  git(repo, 'config', 'user.name', 'Test Person');
  git(repo, 'config', 'user.email', 'person@example.com');
  writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'first');
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

function setup(picked: string | null = repo) {
  const db = openDatabase(':memory:');
  runMigrations(db);
  const threads = new ThreadStore(db);
  const threadId = threads.create({ title: 'Code' }).id;
  const manager = new WorktreeManager({ db, rootDir: path.join(base, 'copies'), env: ISOLATED });
  const logs: WorktreeLogEntry[] = [];
  let dialogs = 0;
  const service = createWorktreeService({
    manager,
    pickFolder: async () => {
      dialogs += 1;
      return picked;
    },
    log: (e) => logs.push(e),
  });
  const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, worktrees: service });
  return { db, threadId, manager, handlers, dispatch: createIpcDispatcher(handlers), logs, dialogs: () => dialogs };
}

describe('worktree handlers (P7-B4)', () => {
  it('answer NOT_IMPLEMENTED without the service', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['worktree.get']({ threadId: 't' })).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['worktree.discard']({ threadId: 't', confirm: true })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('makes the copy from the folder main’s dialog gave, and the answer passes its schema', async () => {
    const h = setup();
    expect(await h.handlers['worktree.get']({ threadId: h.threadId })).toEqual({ worktree: null });
    const made = await h.handlers['worktree.create']({ threadId: h.threadId });
    expect(made.problem).toBeNull();
    expect(worktreeResponseSchemas['worktree.create'].safeParse(made).success).toBe(true);
    expect(made.worktree?.repoName).toBe('project');
    // A second ask is answered before any dialog opens.
    expect((await h.handlers['worktree.create']({ threadId: h.threadId })).problem).toBe('exists');
    expect(h.dialogs()).toBe(1);
    expect(h.logs).toEqual([{ event: 'worktree-created' }]);
  });

  it('says cancelled when the person closes the dialog', async () => {
    const h = setup(null);
    expect(await h.handlers['worktree.create']({ threadId: h.threadId })).toEqual({ worktree: null, problem: 'cancelled' });
  });

  it('diff, commit and apply over the dispatcher; apply and discard refuse without confirm', async () => {
    const h = setup();
    await h.dispatch('worktree.create', { threadId: h.threadId });
    const dir = h.manager.cwdFor(h.threadId) as string;
    writeFileSync(path.join(dir, 'b.txt'), 'two\n');

    const diff = await h.dispatch('worktree.diff', { threadId: h.threadId, runId: null });
    expect(diff).toMatchObject({ ok: true, data: { files: [{ path: 'b.txt', status: 'added' }], problem: null } });

    expect(await h.dispatch('worktree.apply', { threadId: h.threadId })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    expect(await h.dispatch('worktree.discard', { threadId: h.threadId, confirm: false })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });

    expect(await h.dispatch('worktree.commit', { threadId: h.threadId, message: '  Add b  ' })).toMatchObject({ ok: true, data: { problem: null } });
    expect(git(dir, 'log', '-1', '--format=%s')).toBe('Add b');
    expect(await h.dispatch('worktree.apply', { threadId: h.threadId, confirm: true })).toMatchObject({ ok: true, data: { problem: null } });
    expect(readFileSync(path.join(repo, 'b.txt'), 'utf8')).toBe('two\n');

    expect(await h.dispatch('worktree.discard', { threadId: h.threadId, confirm: true })).toEqual({ ok: true, data: { removed: true, problem: null } });
    expect(h.manager.cwdFor(h.threadId)).toBeUndefined();
    // Codes only: no path, branch, file name or message in any log entry.
    const logged = JSON.stringify(h.logs);
    for (const word of ['project', 'b.txt', 'Add b', 'majarra/', base]) expect(logged).not.toContain(word);
  });
});

describe('createFolderPicker', () => {
  it('asks for one folder in the person’s language and gives it back', async () => {
    const asked: unknown[] = [];
    const pick = createFolderPicker({
      showOpenDialog: async (o) => {
        asked.push(o);
        return { canceled: false, filePaths: ['/home/me/project'] };
      },
      locale: () => 'ar',
    });
    expect(await pick()).toBe('/home/me/project');
    expect(asked).toEqual([{ title: 'اختر مجلد المشروع (مستودع git)', buttonLabel: 'اختر', properties: ['openDirectory'] }]);
    const closed = createFolderPicker({ showOpenDialog: async () => ({ canceled: true, filePaths: [] }), locale: () => 'en' });
    expect(await closed()).toBeNull();
  });
});
