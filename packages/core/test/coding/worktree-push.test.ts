/**
 * P7-B4 integration on a temporary repo with a local bare remote: the chat's branch is sent to a
 * "github.com" remote (git's insteadOf points that address at the bare repo), only as a fast
 * forward, never to the default branch, only the commit that was shown, and the GitHub token
 * never lands in an argument, git's config or any file.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runGit } from '../../src/coding/git.js';
import { WorktreeManager } from '../../src/coding/worktree-manager.js';
import { MIGRATIONS, openDatabase, runMigrations } from '../../src/store/index.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const ISOLATED = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const TOKEN = 'gho_PushTokenNeverWritten0123456789';
const TOKEN_B64 = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
const GITHUB_URL = 'https://github.com/acme/widgets.git';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...ISOLATED } }).trim();

let base: string;
let repo: string;
let remote: string;
let db: DatabaseSync;
let manager: WorktreeManager;
let argsSeen: string[][];

function newThread(id = 't-1'): string {
  db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, 'x', 'a', 'a')").run(id);
  return id;
}

/** Every file under dir, as text, to look for the token. */
function allText(dir: string): string {
  let out = '';
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    out += st.isDirectory() ? allText(full) : readFileSync(full).toString('latin1');
  }
  return out;
}

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'majarra-push-'));
  repo = path.join(base, 'project');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Test Person');
  git(repo, 'config', 'user.email', 'person@example.com');
  git(repo, 'config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'first');
  remote = path.join(base, 'remote.git');
  git(base, 'init', '-q', '--bare', '--initial-branch=main', remote);
  git(repo, 'remote', 'add', 'origin', GITHUB_URL);
  // The github.com address reaches the bare repo here; nothing leaves this machine.
  git(repo, 'config', `url.${remote.replace(/\\/g, '/')}.insteadOf`, GITHUB_URL);
  git(repo, 'push', '-q', 'origin', 'main');
  db = openDatabase(':memory:');
  runMigrations(db, MIGRATIONS);
  argsSeen = [];
  manager = new WorktreeManager({
    db,
    rootDir: path.join(base, 'copies'),
    env: ISOLATED,
    run: (command, args, options) => {
      argsSeen.push([...args]);
      return runGit(command, args, options);
    },
  });
});

afterEach(() => {
  db.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function copyWithCommit(t = newThread()): Promise<{ t: string; dir: string }> {
  await manager.create(t, repo);
  const dir = manager.cwdFor(t) as string;
  writeFileSync(path.join(dir, 'b.txt'), 'two\n');
  await manager.commit(t, 'Add b');
  return { t, dir };
}

describe('WorktreeManager.shareSource', () => {
  it('says none without a copy', async () => {
    expect(await manager.shareSource(newThread())).toEqual({ problem: 'none' });
  });

  it('asks for a commit first, and for commits at all', async () => {
    const t = newThread();
    await manager.create(t, repo);
    expect(await manager.shareSource(t)).toEqual({ problem: 'nothing' });
    writeFileSync(path.join(manager.cwdFor(t) as string, 'b.txt'), 'two\n');
    expect(await manager.shareSource(t)).toEqual({ problem: 'uncommitted' });
  });

  it('names the github.com repo, the chat’s branch and the commit to send', async () => {
    const { t, dir } = await copyWithCommit();
    const source = await manager.shareSource(t);
    expect(source).toEqual({ owner: 'acme', repo: 'widgets', branch: git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), head: git(dir, 'rev-parse', 'HEAD') });
  });

  it('says not_github for another host and no_remote for none', async () => {
    const { t } = await copyWithCommit();
    git(repo, 'remote', 'set-url', 'origin', 'https://gitlab.com/acme/widgets.git');
    expect(await manager.shareSource(t)).toEqual({ problem: 'not_github' });
    git(repo, 'remote', 'remove', 'origin');
    expect(await manager.shareSource(t)).toEqual({ problem: 'no_remote' });
  });
});

describe('WorktreeManager.push', () => {
  it('reads the default branch, then sends exactly the shown commit to the chat’s branch', async () => {
    const { t } = await copyWithCommit();
    const source = await manager.shareSource(t);
    if ('problem' in source) throw new Error('no source');
    expect(await manager.remoteState(t, TOKEN)).toEqual({ defaultBranch: 'main', remoteHead: null });
    expect(git(remote, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/main');

    expect(await manager.push(t, TOKEN, source)).toEqual({ problem: null });
    expect(git(remote, 'rev-parse', `refs/heads/${source.branch}`)).toBe(source.head);
    expect(await manager.remoteState(t, TOKEN)).toEqual({ defaultBranch: 'main', remoteHead: source.head });
    // The default branch on the remote did not move.
    expect(git(remote, 'rev-parse', 'main')).toBe(git(repo, 'rev-parse', 'main'));
  });

  it('never puts the token in an argument, git’s config or any file', async () => {
    const { t } = await copyWithCommit();
    const source = await manager.shareSource(t);
    if ('problem' in source) throw new Error('no source');
    await manager.remoteState(t, TOKEN);
    expect((await manager.push(t, TOKEN, source)).problem).toBeNull();
    for (const args of argsSeen) {
      for (const a of args) {
        expect(a).not.toContain(TOKEN);
        expect(a).not.toContain(TOKEN_B64);
      }
      // Never a force, in any spelling.
      expect(args.some((a) => a === '--force' || a === '-f' || a.startsWith('--force') || a.startsWith('+'))).toBe(false);
    }
    for (const dir of [path.join(repo, '.git'), manager.cwdFor(t) as string, remote]) {
      const text = allText(dir);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(TOKEN_B64);
    }
    expect(readFileSync(path.join(repo, '.git', 'config'), 'utf8')).not.toMatch(/extraheader/i);
  });

  it('refuses when the branch moved since the card was shown', async () => {
    const { t, dir } = await copyWithCommit();
    const source = await manager.shareSource(t);
    if ('problem' in source) throw new Error('no source');
    writeFileSync(path.join(dir, 'c.txt'), 'three\n');
    await manager.commit(t, 'Add c');
    expect(await manager.push(t, TOKEN, source)).toEqual({ problem: 'changed' });
    expect(git(remote, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/main');
  });

  it('never pushes to the repository’s default branch', async () => {
    const { t, dir } = await copyWithCommit();
    const first = await manager.shareSource(t);
    if ('problem' in first) throw new Error('no source');
    await manager.push(t, TOKEN, first);
    // GitHub now says the chat's branch is the default one.
    git(remote, 'symbolic-ref', 'HEAD', `refs/heads/${first.branch}`);
    writeFileSync(path.join(dir, 'c.txt'), 'three\n');
    await manager.commit(t, 'Add c');
    const next = await manager.shareSource(t);
    if ('problem' in next) throw new Error('no source');
    expect(await manager.remoteState(t, TOKEN)).toEqual({ defaultBranch: first.branch, remoteHead: first.head });
    expect(await manager.push(t, TOKEN, next)).toEqual({ problem: 'default_branch' });
    expect(git(remote, 'rev-parse', `refs/heads/${first.branch}`)).toBe(first.head);
  });

  it('never force-pushes: a branch with someone else’s commits is left as it is', async () => {
    const { t } = await copyWithCommit();
    const source = await manager.shareSource(t);
    if ('problem' in source) throw new Error('no source');
    // Someone else put a different commit on that branch name first.
    const other = path.join(base, 'other');
    git(base, 'clone', '-q', remote, other);
    git(other, 'config', 'user.name', 'Other');
    git(other, 'config', 'user.email', 'other@example.com');
    git(other, 'config', 'commit.gpgsign', 'false');
    writeFileSync(path.join(other, 'x.txt'), 'theirs\n');
    git(other, 'add', '-A');
    git(other, 'commit', '-q', '-m', 'theirs');
    git(other, 'push', '-q', 'origin', `HEAD:refs/heads/${source.branch}`);
    const theirs = git(remote, 'rev-parse', `refs/heads/${source.branch}`);

    expect(await manager.push(t, TOKEN, source)).toEqual({ problem: 'rejected' });
    expect(git(remote, 'rev-parse', `refs/heads/${source.branch}`)).toBe(theirs);
  });
});
