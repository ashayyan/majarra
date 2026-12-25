/**
 * P7-B4 integration on a temporary repo: a chat's worktree is made on its own branch, its diff
 * matches what changed (whole copy and per turn), commit stays on the chat's branch, apply and
 * discard act only when called (the window calls them only after a second press), and nothing is
 * ever pushed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorktreeManager } from '../../src/coding/worktree-manager.js';
import { MIGRATIONS, openDatabase, runMigrations } from '../../src/store/index.js';

// Real git runs several commands per test; on Windows runners that can pass 5 seconds.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let base: string;
let repo: string;
let db: DatabaseSync;
let manager: WorktreeManager;
let runs = 0;

/** No global or system git config: the tests set what they need in the repo itself. */
const ISOLATED = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...ISOLATED } }).trim();

function newRepo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test Person');
  git(dir, 'config', 'user.email', 'person@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  return dir;
}

function commitFile(dir: string, file: string, body: string): void {
  writeFileSync(path.join(dir, file), body);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', `add ${file}`);
}

function newThread(id = 't-1', roomId: string | null = null): string {
  if (roomId) db.prepare("INSERT INTO room (id, name, created_at) VALUES (?, 'r', 'a')").run(roomId);
  db.prepare("INSERT INTO thread (id, title, room_id, created_at, updated_at) VALUES (?, 'x', ?, 'a', 'a')").run(id, roomId);
  return id;
}

function newRun(threadId: string): string {
  runs += 1;
  const id = `run-${runs}`;
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', 'done', 'a')").run(id, threadId);
  return id;
}

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'majarra-wt-'));
  repo = newRepo(path.join(base, 'my project'));
  commitFile(repo, 'a.txt', 'one\ntwo\nthree\n');
  commitFile(repo, 'gone.txt', 'bye\n');
  db = openDatabase(':memory:');
  runMigrations(db, MIGRATIONS);
  manager = new WorktreeManager({ db, rootDir: path.join(base, 'copies'), env: ISOLATED });
});

afterEach(() => {
  db.close();
  // Windows can hold a just-closed git file for a moment, so removal retries before giving up.
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('WorktreeManager.create', () => {
  it('makes a worktree on a branch of its own from the folder’s HEAD', async () => {
    const t = newThread();
    const { worktree, problem } = await manager.create(t, path.join(repo));
    expect(problem).toBeNull();
    expect(worktree).toMatchObject({ repoName: 'my project', baseBranch: 'main', targetBranch: 'main', uncommitted: 0, commits: 0, turns: [] });
    expect(worktree?.branch).toMatch(/^majarra\//);
    const dir = manager.cwdFor(t);
    expect(dir).toBeDefined();
    expect(readFileSync(path.join(dir as string, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n');
    expect(git(dir as string, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(worktree?.branch);
    // The person's own folder still has main checked out.
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
  });

  it('works from a folder inside the repo', async () => {
    mkdirSync(path.join(repo, 'sub'));
    const { problem, worktree } = await manager.create(newThread(), path.join(repo, 'sub'));
    expect(problem).toBeNull();
    expect(worktree?.repoName).toBe('my project');
  });

  it('refuses a folder that is not a repo, a repo with no commits, a second copy and a room', async () => {
    const plain = path.join(base, 'plain');
    mkdirSync(plain);
    expect((await manager.create(newThread('t-a'), plain)).problem).toBe('not_a_repo');
    expect((await manager.create(newThread('t-b'), newRepo(path.join(base, 'empty')))).problem).toBe('no_commits');
    const t = newThread('t-c');
    expect((await manager.create(t, repo)).problem).toBeNull();
    expect((await manager.create(t, repo)).problem).toBe('exists');
    expect((await manager.create(newThread('t-d', 'room-1'), repo)).problem).toBe('room');
  });

  it('says git_missing when git cannot be started', async () => {
    const none = new WorktreeManager({ db, rootDir: path.join(base, 'copies'), gitCommand: path.join(base, 'no-such-git') });
    expect((await none.create(newThread(), repo)).problem).toBe('git_missing');
  });

  it('gives two chats two branches and two folders', async () => {
    const a = (await manager.create(newThread('t-a'), repo)).worktree;
    const b = (await manager.create(newThread('t-b'), repo)).worktree;
    expect(a?.branch).not.toBe(b?.branch);
    expect(manager.cwdFor('t-a')).not.toBe(manager.cwdFor('t-b'));
  });
});

describe('WorktreeManager.diff', () => {
  it('matches what changed in the copy, untracked files included, and leaves its index alone', async () => {
    const t = newThread();
    await manager.create(t, repo);
    const dir = manager.cwdFor(t) as string;
    writeFileSync(path.join(dir, 'a.txt'), 'one\nTWO\nthree\n');
    writeFileSync(path.join(dir, 'new.txt'), 'fresh\n');
    unlinkSync(path.join(dir, 'gone.txt'));
    const { files, truncated, problem } = await manager.diff(t, null);
    expect(problem).toBeNull();
    expect(truncated).toBe(false);
    expect(files.map((f) => [f.path, f.status])).toEqual([
      ['a.txt', 'modified'],
      ['gone.txt', 'deleted'],
      ['new.txt', 'added'],
    ]);
    expect(files[0]?.hunks[0]?.lines.filter((l) => l.kind !== 'context')).toEqual([
      { kind: 'del', text: 'two', oldNo: 2, newNo: null },
      { kind: 'add', text: 'TWO', oldNo: null, newNo: 2 },
    ]);
    // The snapshot used a private index: nothing was staged in the copy.
    expect(git(dir, 'diff', '--cached', '--name-only')).toBe('');
    expect((await manager.view(t))?.uncommitted).toBe(3);
  });

  it('keeps counting committed work against where the copy started', async () => {
    const t = newThread();
    await manager.create(t, repo);
    const dir = manager.cwdFor(t) as string;
    writeFileSync(path.join(dir, 'new.txt'), 'fresh\n');
    expect((await manager.commit(t, 'Add new')).problem).toBeNull();
    expect((await manager.diff(t, null)).files.map((f) => f.path)).toEqual(['new.txt']);
  });

  it('gives each turn only what changed during it', async () => {
    const t = newThread();
    await manager.create(t, repo);
    const dir = manager.cwdFor(t) as string;

    const r1 = newRun(t);
    await manager.turnStarted(t, r1);
    writeFileSync(path.join(dir, 'one.txt'), '1\n');
    await manager.turnEnded(t, r1);

    // The person's own edit between turns is not put on the next turn.
    writeFileSync(path.join(dir, 'mine.txt'), 'mine\n');

    const r2 = newRun(t);
    await manager.turnStarted(t, r2);
    writeFileSync(path.join(dir, 'two.txt'), '2\n');
    await manager.turnEnded(t, r2);

    // A turn that changed nothing is not listed.
    const r3 = newRun(t);
    await manager.turnStarted(t, r3);
    await manager.turnEnded(t, r3);

    const view = await manager.view(t);
    expect(view?.turns.map((x) => [x.runId, x.files])).toEqual([
      [r2, 1],
      [r1, 1],
    ]);
    expect((await manager.diff(t, r1)).files.map((f) => f.path)).toEqual(['one.txt']);
    expect((await manager.diff(t, r2)).files.map((f) => f.path)).toEqual(['two.txt']);
    expect((await manager.diff(t, 'run-unknown')).problem).toBe('none');
  });

  it('a role and its helper work in the copy of the chat they work for, and each turn has its own diff', async () => {
    const t = newThread();
    await manager.create(t, repo);
    const dir = manager.cwdFor(t) as string;
    const [role, helper] = [newThread('role'), newThread('helper')];
    db.prepare("INSERT INTO model_team_run (id, thread_id, status, started_at) VALUES ('x', ?, 'running', 'a')").run(t);
    db.prepare("INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, state) VALUES ('x', 0, '{}', ?, '{}', 'running', 'working')").run(role);
    db.prepare("INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, title, status, created_at, updated_at) VALUES ('d', ?, ?, 'Part', 'running', 'a', 'a')").run(role, helper);
    expect([manager.cwdFor(role), manager.cwdFor(helper), manager.cwdFor(newThread('other'))]).toEqual([dir, dir, undefined]);

    const [whole, part] = [newRun(t), newRun(role)];
    await manager.turnStarted(t, whole);
    writeFileSync(path.join(dir, 'before.txt'), '1\n');
    await manager.turnStarted(role, part);
    writeFileSync(path.join(dir, 'part.txt'), '2\n');
    await manager.turnEnded(role, part);
    await manager.turnEnded(t, whole);
    expect(await manager.diff(role, part)).toMatchObject({ problem: null, files: [{ path: 'part.txt' }] });
    expect((await manager.diff(t, whole)).files.map((f) => f.path)).toEqual(['before.txt', 'part.txt']);
    expect((await manager.view(t))?.turns.map((x) => x.runId)).toEqual([whole]);
    // The copy is the chat's: nothing of it can be thrown away from a role's chat.
    expect(await manager.view(role)).toBeNull();
    await manager.discard(role);
    expect(existsSync(dir)).toBe(true);
  });

  it('records nothing for a chat with no copy, and says none for its diff', async () => {
    const t = newThread();
    const r = newRun(t);
    await manager.turnStarted(t, r);
    await manager.turnEnded(t, r);
    expect(db.prepare('SELECT COUNT(*) AS n FROM worktree_turn').get()).toEqual({ n: 0 });
    expect(await manager.diff(t, null)).toEqual({ files: [], truncated: false, problem: 'none' });
  });
});

describe('WorktreeManager.commit', () => {
  it('commits everything on the chat’s branch and never on the person’s', async () => {
    const t = newThread();
    await manager.create(t, repo);
    const dir = manager.cwdFor(t) as string;
    const mainBefore = git(repo, 'rev-parse', 'main');
    writeFileSync(path.join(dir, 'new.txt'), 'fresh\n');
    const { worktree, problem } = await manager.commit(t, 'Add new');
    expect(problem).toBeNull();
    expect(worktree).toMatchObject({ uncommitted: 0, commits: 1 });
    expect(git(dir, 'log', '-1', '--format=%s')).toBe('Add new');
    expect(git(repo, 'rev-parse', 'main')).toBe(mainBefore);
    expect((await manager.commit(t, 'Again')).problem).toBe('nothing');
  });

  it('says no_identity when git has no name or email to commit with', async () => {
    const t = newThread();
    await manager.create(t, repo);
    git(repo, 'config', '--unset', 'user.name');
    git(repo, 'config', '--unset', 'user.email');
    git(repo, 'config', 'user.useConfigOnly', 'true');
    writeFileSync(path.join(manager.cwdFor(t) as string, 'new.txt'), 'fresh\n');
    expect((await manager.commit(t, 'Add new')).problem).toBe('no_identity');
  });
});

describe('WorktreeManager.apply', () => {
  it('brings the committed work into the person’s checked-out branch', async () => {
    const t = newThread();
    await manager.create(t, repo);
    const dir = manager.cwdFor(t) as string;
    writeFileSync(path.join(dir, 'new.txt'), 'fresh\n');
    expect((await manager.apply(t)).problem).toBe('uncommitted');
    await manager.commit(t, 'Add new');
    const { problem } = await manager.apply(t);
    expect(problem).toBeNull();
    expect(readFileSync(path.join(repo, 'new.txt'), 'utf8')).toBe('fresh\n');
    expect(git(repo, 'status', '--porcelain')).toBe('');
  });

  it('says nothing when there is no commit to bring', async () => {
    const t = newThread();
    await manager.create(t, repo);
    expect((await manager.apply(t)).problem).toBe('nothing');
  });

  it('refuses when the person’s folder has changes of its own, and leaves them', async () => {
    const t = newThread();
    await manager.create(t, repo);
    writeFileSync(path.join(manager.cwdFor(t) as string, 'new.txt'), 'fresh\n');
    await manager.commit(t, 'Add new');
    writeFileSync(path.join(repo, 'a.txt'), 'my own edit\n');
    expect((await manager.apply(t)).problem).toBe('target_dirty');
    expect(readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('my own edit\n');
    expect(existsSync(path.join(repo, 'new.txt'))).toBe(false);
  });

  it('undoes a merge that stops on a conflict, so the person’s folder is as it was', async () => {
    const t = newThread();
    await manager.create(t, repo);
    writeFileSync(path.join(manager.cwdFor(t) as string, 'a.txt'), 'copy\n');
    await manager.commit(t, 'Copy edit');
    commitFile(repo, 'a.txt', 'person\n');
    const head = git(repo, 'rev-parse', 'HEAD');
    expect((await manager.apply(t)).problem).toBe('conflict');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect(readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('person\n');
  });

  it('says detached when the person’s folder has no branch checked out', async () => {
    const t = newThread();
    await manager.create(t, repo);
    writeFileSync(path.join(manager.cwdFor(t) as string, 'new.txt'), 'fresh\n');
    await manager.commit(t, 'Add new');
    git(repo, 'checkout', '-q', '--detach');
    expect((await manager.apply(t)).problem).toBe('detached');
  });
});

describe('WorktreeManager.discard', () => {
  it('removes the copy and its branch, and the chat works in the shared folder again', async () => {
    const t = newThread();
    const branch = (await manager.create(t, repo)).worktree?.branch as string;
    const dir = manager.cwdFor(t) as string;
    writeFileSync(path.join(dir, 'new.txt'), 'fresh\n');
    expect(await manager.discard(t)).toEqual({ removed: true, problem: null });
    expect(existsSync(dir)).toBe(false);
    expect(manager.cwdFor(t)).toBeUndefined();
    expect(await manager.view(t)).toBeNull();
    expect(git(repo, 'branch', '--list', branch)).toBe('');
    expect(readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n');
  });

  it('still forgets a copy whose folder was already deleted', async () => {
    const t = newThread();
    await manager.create(t, repo);
    rmSync(manager.cwdFor(t) as string, { recursive: true, force: true });
    expect((await manager.discard(t)).removed).toBe(true);
    expect(git(repo, 'worktree', 'list', '--porcelain')).not.toContain('copies');
  });

  it('finishes a copy git already let go of when its folder could not be deleted', async () => {
    const t = newThread();
    const branch = (await manager.create(t, repo)).worktree?.branch as string;
    const dir = manager.cwdFor(t) as string;
    // What `git worktree remove` leaves when a program holds a file open on Windows.
    rmSync(path.join(repo, '.git', 'worktrees'), { recursive: true });
    expect(await manager.discard(t)).toEqual({ removed: true, problem: null });
    expect(existsSync(dir)).toBe(false);
    expect(git(repo, 'branch', '--list', branch)).toBe('');
  });

  it('leaves a copy alone that git still holds', async () => {
    const t = newThread();
    await manager.create(t, repo);
    const dir = manager.cwdFor(t) as string;
    git(repo, 'worktree', 'lock', dir);
    expect(await manager.discard(t)).toEqual({ removed: false, problem: 'failed' });
    expect(existsSync(path.join(dir, 'a.txt'))).toBe(true);
  });
});

describe('nothing is pushed', () => {
  it('leaves a remote untouched through commit and apply', async () => {
    const remote = path.join(base, 'remote.git');
    git(base, 'init', '-q', '--bare', remote);
    git(repo, 'remote', 'add', 'origin', remote);
    git(repo, 'push', '-q', 'origin', 'main');
    const before = git(remote, 'rev-parse', 'main');
    const t = newThread();
    await manager.create(t, repo);
    writeFileSync(path.join(manager.cwdFor(t) as string, 'new.txt'), 'fresh\n');
    await manager.commit(t, 'Add new');
    await manager.apply(t);
    expect(git(remote, 'rev-parse', 'main')).toBe(before);
    expect(git(remote, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/main');
  });
});
