import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  WORKTREE_TURNS_MAX,
  type WorktreeApplyResponse,
  type WorktreeCommitResponse,
  type WorktreeCreateResponse,
  type WorktreeDiffResponse,
  type WorktreeDiscardResponse,
  type WorktreeView,
} from '@majarra/shared';
import { ChatFamily } from '../team/family.js';
import { parseUnifiedDiff } from './diff-parse.js';
import { GitUnavailableError, runGit, type GitResult, type GitRunOptions } from './git.js';
import { classifyRemoteFailure, githubGitEnv, githubPushUrl, parseGithubRemote, type GithubRemoteProblem, type GithubRepoRef } from './github-remote.js';

/**
 * P7-B4 (ROADMAP R2, the T3 Code idea): each coding chat may work in a git worktree of its own,
 * a copy of a folder the person picked on a branch named majarra/…, under `rootDir`. The chat's
 * engine runs there (cwdFor). The person sees the copy's diff against where it started, and what
 * each reply changed (a snapshot tree before and after the turn, taken with a private index so
 * the copy's own index is never touched). Commit stays on the chat's branch. Apply merges that
 * branch into the person's checked-out branch and discard deletes the copy and its branch: the
 * window calls them only after the person's second press. push sends the chat's branch to its
 * github.com remote, and main calls it only after the person's yes on that push's own approval card;
 * the GitHub token comes in for that one command and is never kept, written or put in an argument.
 */

export interface WorktreeManagerOptions {
  readonly db: DatabaseSync;
  /** Where the copies go, one folder per chat. */
  readonly rootDir: string;
  /** Default 'git' on PATH. */
  readonly gitCommand?: string;
  /** Extra environment for every git command (tests isolate git's own config with it). */
  readonly env?: Readonly<Record<string, string>>;
  readonly now?: () => Date;
  /** Runs one git command; tests wrap the default to see every argument. */
  readonly run?: (command: string, args: readonly string[], options: GitRunOptions) => Promise<GitResult>;
}

/** What would go to GitHub: the repo, the chat's branch and the exact commit. */
export interface ShareSource {
  readonly owner: string;
  readonly repo: string;
  readonly branch: string;
  readonly head: string;
}
export type ShareSourceProblem = 'none' | 'uncommitted' | 'nothing' | 'no_remote' | 'not_github' | 'failed';
/** On GitHub: its default branch (null when it does not say) and the chat's branch there (null: not there). */
export interface RemoteState {
  readonly defaultBranch: string | null;
  readonly remoteHead: string | null;
}
export type PushProblem = 'none' | 'changed' | 'default_branch' | GithubRemoteProblem;
/** Most time a push or ls-remote may take. */
const REMOTE_TIMEOUT_MS = 120_000;

interface Row {
  thread_id: string;
  repo_dir: string;
  dir: string;
  branch: string;
  base_branch: string | null;
  base_commit: string;
  created_at: string;
}

const NO_COPY = { files: [], truncated: false, problem: 'none' } as const satisfies WorktreeDiffResponse;
/** Most bytes of diff read from git; past it the diff says truncated. */
const DIFF_BYTES_MAX = 8 * 1024 * 1024;

export class WorktreeManager {
  readonly #db: DatabaseSync;
  readonly #family: ChatFamily;
  readonly #root: string;
  readonly #git: string;
  readonly #env: Readonly<Record<string, string>>;
  readonly #now: () => Date;
  readonly #runGit: NonNullable<WorktreeManagerOptions['run']>;
  /** Snapshot trees taken as a turn started, by run id. */
  readonly #started = new Map<string, Promise<string | null>>();
  /** One operation at a time per chat. */
  readonly #locks = new Map<string, Promise<unknown>>();

  constructor(options: WorktreeManagerOptions) {
    this.#db = options.db;
    this.#family = new ChatFamily(options.db);
    this.#root = path.resolve(options.rootDir);
    this.#git = options.gitCommand ?? 'git';
    this.#env = options.env ?? {};
    this.#now = options.now ?? (() => new Date());
    this.#runGit = options.run ?? runGit;
  }

  /** The copy a chat works in, its own or that of the chat it works for; undefined with none (or its folder gone). */
  cwdFor(threadId: string): string | undefined {
    const row = this.#copyFor(threadId);
    return row && existsSync(row.dir) ? row.dir : undefined;
  }

  async view(threadId: string): Promise<WorktreeView | null> {
    const row = this.#row(threadId);
    if (!row) return null;
    try {
      return await this.#view(row);
    } catch (error) {
      if (error instanceof GitUnavailableError) return this.#offlineView(row);
      throw error;
    }
  }

  /** Makes the chat's copy from the repo holding `folder`, on a new branch from its HEAD. */
  create(threadId: string, folder: string): Promise<WorktreeCreateResponse> {
    return this.#locked(threadId, async () => {
      const thread = this.#db.prepare('SELECT room_id FROM thread WHERE id = ?').get(threadId) as { room_id: string | null } | undefined;
      if (!thread) return { worktree: null, problem: 'failed' };
      if (thread.room_id !== null) return { worktree: null, problem: 'room' };
      if (this.#row(threadId)) return { worktree: await this.view(threadId), problem: 'exists' };
      if (!existsSync(folder)) return { worktree: null, problem: 'not_a_repo' };
      try {
        const top = await this.#run(folder, ['rev-parse', '--show-toplevel']);
        if (top.code !== 0 || top.stdout.trim() === '') return { worktree: null, problem: 'not_a_repo' };
        const repoDir = path.resolve(top.stdout.trim());
        const head = await this.#run(repoDir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
        if (head.code !== 0) return { worktree: null, problem: 'no_commits' };
        const baseCommit = head.stdout.trim();
        const baseBranch = await this.#branchOf(repoDir);
        const branch = await this.#freeBranch(repoDir, threadId);
        const dir = path.join(this.#root, safeName(threadId));
        if (existsSync(dir)) return { worktree: null, problem: 'failed' };
        mkdirSync(this.#root, { recursive: true });
        const add = await this.#run(repoDir, ['worktree', 'add', '--quiet', '-b', branch, dir, baseCommit]);
        if (add.code !== 0) return { worktree: null, problem: 'failed' };
        this.#db
          .prepare(
            'INSERT INTO thread_worktree (thread_id, repo_dir, dir, branch, base_branch, base_commit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .run(threadId, repoDir, dir, branch, baseBranch, baseCommit, this.#now().toISOString());
        return { worktree: await this.view(threadId), problem: null };
      } catch (error) {
        if (error instanceof GitUnavailableError) return { worktree: null, problem: 'git_missing' };
        throw error;
      }
    });
  }

  /** runId null: the copy now against where it started; else what that reply's turn changed. */
  async diff(threadId: string, runId: string | null): Promise<WorktreeDiffResponse> {
    const row = this.#copyFor(threadId);
    if (!row || !existsSync(row.dir)) return NO_COPY;
    try {
      let from: string;
      let to: string;
      if (runId === null) {
        const tree = await this.#snapshot(row.dir);
        if (tree === null) return { files: [], truncated: false, problem: 'failed' };
        from = row.base_commit;
        to = tree;
      } else {
        const turn = this.#db
          .prepare('SELECT before_tree, after_tree FROM worktree_turn WHERE thread_id = ? AND run_id = ?')
          .get(row.thread_id, runId) as { before_tree: string; after_tree: string } | undefined;
        if (!turn) return NO_COPY;
        for (const tree of [turn.before_tree, turn.after_tree]) {
          const there = await this.#run(row.dir, ['cat-file', '-e', `${tree}^{tree}`]);
          if (there.code !== 0) return { files: [], truncated: false, problem: 'gone' };
        }
        from = turn.before_tree;
        to = turn.after_tree;
      }
      const out = await this.#run(row.dir, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', '--src-prefix=a/', '--dst-prefix=b/', from, to], {
        maxBuffer: DIFF_BYTES_MAX,
      });
      if (out.code !== 0 && !out.cut) return { files: [], truncated: false, problem: 'failed' };
      const parsed = parseUnifiedDiff(out.stdout);
      return { files: parsed.files, truncated: parsed.truncated || out.cut, problem: null };
    } catch (error) {
      if (error instanceof GitUnavailableError) return { files: [], truncated: false, problem: 'failed' };
      throw error;
    }
  }

  /**
   * A run is about to start in this chat: snapshot the copy, so its turn shows only what it
   * changed. Resolves once the snapshot is taken (withWorktreeTurns waits for it, briefly, before
   * the engine starts). Never rejects.
   */
  async turnStarted(threadId: string, runId: string): Promise<void> {
    const row = this.#copyFor(threadId);
    if (!row || !existsSync(row.dir)) return;
    const taken = this.#snapshot(row.dir).catch(() => null);
    this.#started.set(runId, taken);
    await taken;
  }

  /** The run ended: keep its before and after trees, with the copy, when it changed files. */
  async turnEnded(threadId: string, runId: string): Promise<void> {
    const started = this.#started.get(runId);
    this.#started.delete(runId);
    const row = this.#copyFor(threadId);
    if (!row || !existsSync(row.dir)) return;
    try {
      const before = (await started) ?? this.#lastTree(row.thread_id) ?? `${row.base_commit}^{tree}`;
      const after = await this.#snapshot(row.dir);
      if (after === null) return;
      const names = await this.#run(row.dir, ['diff', '--name-only', '-z', before, after]);
      if (names.code !== 0) return;
      const files = names.stdout.split('\0').filter((n) => n !== '').length;
      if (files === 0) return;
      this.#db
        .prepare(
          'INSERT OR REPLACE INTO worktree_turn (run_id, thread_id, before_tree, after_tree, files, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM run WHERE id = ?)',
        )
        .run(runId, row.thread_id, before, after, files, this.#now().toISOString(), runId);
    } catch {
      // A turn's diff is a convenience: a git failure never touches the run.
    }
  }

  /** Commits everything in the copy on the chat's own branch. */
  commit(threadId: string, message: string): Promise<WorktreeCommitResponse> {
    return this.#locked(threadId, async () => {
      const row = this.#row(threadId);
      if (!row || !existsSync(row.dir)) return { worktree: null, problem: 'none' };
      try {
        const add = await this.#run(row.dir, ['add', '-A']);
        if (add.code !== 0) return { worktree: await this.view(threadId), problem: 'failed' };
        const staged = await this.#run(row.dir, ['diff', '--cached', '--quiet']);
        if (staged.code === 0) return { worktree: await this.view(threadId), problem: 'nothing' };
        const done = await this.#run(row.dir, ['commit', '--quiet', '-m', message]);
        if (done.code !== 0) {
          const noIdentity = /tell me who you are|empty ident|no email was given|user\.useConfigOnly/i.test(done.stderr);
          return { worktree: await this.view(threadId), problem: noIdentity ? 'no_identity' : 'failed' };
        }
        return { worktree: await this.view(threadId), problem: null };
      } catch (error) {
        if (error instanceof GitUnavailableError) return { worktree: await this.view(threadId), problem: 'failed' };
        throw error;
      }
    });
  }

  /**
   * Merges the chat's branch into the branch the person's folder has checked out. Only on the
   * person's second press. Refuses with uncommitted work in the copy or changes of their own in
   * their folder; a merge that stops on a conflict is undone at once.
   */
  apply(threadId: string): Promise<WorktreeApplyResponse> {
    return this.#locked(threadId, async () => {
      const row = this.#row(threadId);
      if (!row || !existsSync(row.dir)) return { worktree: null, problem: 'none' };
      try {
        const now = await this.#view(row);
        if (now.uncommitted > 0) return { worktree: now, problem: 'uncommitted' };
        if (now.commits === 0) return { worktree: now, problem: 'nothing' };
        if (now.targetBranch === null) return { worktree: now, problem: 'detached' };
        const status = await this.#run(row.repo_dir, ['status', '--porcelain', '--untracked-files=no']);
        if (status.code !== 0) return { worktree: now, problem: 'failed' };
        if (status.stdout.trim() !== '') return { worktree: now, problem: 'target_dirty' };
        const merge = await this.#run(row.repo_dir, ['merge', '--no-edit', '--no-stat', row.branch]);
        if (merge.code !== 0) {
          const merging = await this.#run(row.repo_dir, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']);
          if (merging.code === 0) {
            // Their folder was clean before the merge, so undoing it gives it back exactly.
            await this.#run(row.repo_dir, ['merge', '--abort']);
            return { worktree: await this.#view(row), problem: 'conflict' };
          }
          const untracked = /untracked working tree files would be overwritten/i.test(merge.stderr);
          return { worktree: await this.#view(row), problem: untracked ? 'target_dirty' : 'failed' };
        }
        return { worktree: await this.#view(row), problem: null };
      } catch (error) {
        if (error instanceof GitUnavailableError) return { worktree: this.#offlineView(row), problem: 'failed' };
        throw error;
      }
    });
  }

  /** Deletes the copy and its branch, work and all. Only on the person's second press. */
  discard(threadId: string): Promise<WorktreeDiscardResponse> {
    return this.#locked(threadId, async () => {
      const row = this.#row(threadId);
      if (!row) return { removed: false, problem: null };
      try {
        if (existsSync(row.repo_dir)) {
          if (existsSync(row.dir)) {
            const removed = await this.#run(row.repo_dir, ['worktree', 'remove', '--force', row.dir]);
            if (removed.code !== 0 && (await this.#holds(row))) return { removed: false, problem: 'failed' };
          } else {
            await this.#run(row.repo_dir, ['worktree', 'prune']);
          }
          await this.#run(row.repo_dir, ['branch', '-D', row.branch]);
        }
      } catch (error) {
        if (!(error instanceof GitUnavailableError)) throw error;
        return { removed: false, problem: 'failed' };
      }
      // Only ever a folder under our own root.
      if (isInside(this.#root, row.dir) && existsSync(row.dir)) rmSync(row.dir, { recursive: true, force: true });
      this.#db.prepare('DELETE FROM thread_worktree WHERE thread_id = ?').run(threadId);
      return { removed: true, problem: null };
    });
  }

  /**
   * False once git let go of the copy: a folder with a file open in a program (Windows) stays behind
   * when git removes it, and git does not know it the next time.
   */
  async #holds(row: Row): Promise<boolean> {
    const list = await this.#run(row.repo_dir, ['worktree', 'list', '--porcelain']);
    return list.code !== 0 || list.stdout.split(/\r?\n/).some((line) => line.startsWith('worktree ') && path.basename(line) === path.basename(row.dir));
  }

  /**
   * What sending the chat's branch to GitHub would send: its github.com repo (the remote named
   * origin, else the repository's only remote, read as written, not as git would rewrite it), the
   * branch and its last commit. Local only: nothing is asked of GitHub here.
   */
  async shareSource(threadId: string): Promise<ShareSource | { problem: ShareSourceProblem }> {
    const row = this.#row(threadId);
    if (!row || !existsSync(row.dir)) return { problem: 'none' };
    try {
      const now = await this.#view(row);
      if (now.uncommitted > 0) return { problem: 'uncommitted' };
      if (now.commits === 0) return { problem: 'nothing' };
      const repo = await this.#githubRepo(row.dir);
      if (repo === 'no_remote') return { problem: 'no_remote' };
      if (!repo) return { problem: 'not_github' };
      // The chat's own branch, whatever the copy has checked out.
      const head = await this.#run(row.dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${row.branch}^{commit}`]);
      const sha = head.stdout.trim();
      if (head.code !== 0 || !/^[0-9a-f]{40,64}$/.test(sha)) return { problem: 'failed' };
      return { owner: repo.owner, repo: repo.repo, branch: row.branch, head: sha };
    } catch (error) {
      if (error instanceof GitUnavailableError) return { problem: 'failed' };
      throw error;
    }
  }

  /** GitHub's default branch and where the chat's branch is there, asked with the token for this one command. */
  async remoteState(threadId: string, token: string): Promise<RemoteState | { problem: GithubRemoteProblem | 'none' }> {
    const row = this.#row(threadId);
    if (!row || !existsSync(row.dir)) return { problem: 'none' };
    try {
      const repo = await this.#githubRepo(row.dir);
      if (repo === 'no_remote' || repo === null) return { problem: 'failed' };
      return await this.#remoteState(row, githubPushUrl(repo), token);
    } catch (error) {
      if (error instanceof GitUnavailableError) return { problem: 'failed' };
      throw error;
    }
  }

  /**
   * Sends the shown commit to the chat's branch on GitHub, only as a fast forward (never a force,
   * never the default branch). Main calls it only after the person's yes on this push's card.
   */
  push(threadId: string, token: string, shown: ShareSource): Promise<{ problem: PushProblem | null }> {
    return this.#locked(threadId, async () => {
      const row = this.#row(threadId);
      if (!row || !existsSync(row.dir)) return { problem: 'none' };
      try {
        const now = await this.shareSource(threadId);
        if ('problem' in now) return { problem: now.problem === 'none' ? 'none' : 'changed' };
        if (now.head !== shown.head || now.branch !== shown.branch || now.owner !== shown.owner || now.repo !== shown.repo) return { problem: 'changed' };
        const url = githubPushUrl(now);
        const state = await this.#remoteState(row, url, token);
        if ('problem' in state) return { problem: state.problem };
        if (state.defaultBranch === now.branch) return { problem: 'default_branch' };
        const out = await this.#run(
          row.dir,
          ['push', '--porcelain', '--no-verify', '--no-follow-tags', url, `${now.head}:refs/heads/${now.branch}`],
          { env: githubGitEnv(token), timeoutMs: REMOTE_TIMEOUT_MS },
        );
        if (out.code !== 0) return { problem: classifyRemoteFailure(out.stdout, out.stderr) };
        return { problem: null };
      } catch (error) {
        if (error instanceof GitUnavailableError) return { problem: 'failed' };
        throw error;
      }
    });
  }

  /** The github.com repo of the remote named origin, else of the only remote; read as written, not as git would rewrite it. */
  async #githubRepo(dir: string): Promise<GithubRepoRef | null | 'no_remote'> {
    const names = await this.#run(dir, ['remote']);
    if (names.code !== 0) return 'no_remote';
    const remotes = names.stdout.split(/\r?\n/).map((n) => n.trim()).filter((n) => n !== '');
    const remote = remotes.includes('origin') ? 'origin' : remotes.length === 1 ? (remotes[0] as string) : null;
    if (remote === null) return 'no_remote';
    const url = await this.#run(dir, ['config', '--get', `remote.${remote}.url`]);
    if (url.code !== 0) return 'no_remote';
    return parseGithubRemote(url.stdout.trim());
  }

  async #remoteState(row: Row, url: string, token: string): Promise<RemoteState | { problem: GithubRemoteProblem }> {
    const out = await this.#run(row.dir, ['ls-remote', '--symref', url, 'HEAD', `refs/heads/${row.branch}`], {
      env: githubGitEnv(token),
      timeoutMs: REMOTE_TIMEOUT_MS,
    });
    if (out.code !== 0) return { problem: classifyRemoteFailure(out.stdout, out.stderr) };
    let defaultBranch: string | null = null;
    let remoteHead: string | null = null;
    for (const line of out.stdout.split(/\r?\n/)) {
      const symref = /^ref: refs\/heads\/(\S+)\tHEAD$/.exec(line);
      if (symref) {
        defaultBranch = symref[1] as string;
        continue;
      }
      const [sha, name] = line.split('\t');
      if (name === `refs/heads/${row.branch}` && sha !== undefined && /^[0-9a-f]{40,64}$/.test(sha)) remoteHead = sha;
    }
    return { defaultBranch, remoteHead };
  }

  #row(threadId: string): Row | undefined {
    return this.#db.prepare('SELECT * FROM thread_worktree WHERE thread_id = ?').get(threadId) as Row | undefined;
  }

  /** A helper or a team's role works in the copy of the chat the person opened. */
  #copyFor(threadId: string): Row | undefined {
    return this.#row(threadId) ?? this.#row(this.#family.topChat(threadId));
  }

  #lastTree(threadId: string): string | null {
    const row = this.#db
      .prepare('SELECT after_tree FROM worktree_turn WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(threadId) as { after_tree: string } | undefined;
    return row?.after_tree ?? null;
  }

  async #view(row: Row): Promise<WorktreeView> {
    const there = existsSync(row.dir);
    const [status, count, target] = await Promise.all([
      there ? this.#run(row.dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all']) : null,
      there ? this.#run(row.dir, ['rev-list', '--count', `${row.base_commit}..HEAD`]) : null,
      existsSync(row.repo_dir) ? this.#branchOf(row.repo_dir) : Promise.resolve(null),
    ]);
    return {
      ...this.#offlineView(row),
      targetBranch: target,
      uncommitted: status && status.code === 0 ? countStatus(status.stdout) : 0,
      commits: count && count.code === 0 ? Number.parseInt(count.stdout.trim(), 10) || 0 : 0,
    };
  }

  /** `turns` are the chat's own replies: what a role or helper changed is part of one of them. */
  #offlineView(row: Row): WorktreeView {
    const turns = this.#db
      .prepare(
        `SELECT t.run_id, t.files, t.created_at FROM worktree_turn t JOIN run r ON r.id = t.run_id AND r.thread_id = t.thread_id
         WHERE t.thread_id = ? ORDER BY t.created_at DESC, t.rowid DESC LIMIT ?`,
      )
      .all(row.thread_id, WORKTREE_TURNS_MAX) as { run_id: string; files: number; created_at: string }[];
    return {
      repoName: path.basename(row.repo_dir) || row.repo_dir,
      branch: row.branch,
      baseBranch: row.base_branch,
      targetBranch: null,
      uncommitted: 0,
      commits: 0,
      createdAt: row.created_at,
      turns: turns.map((t) => ({ runId: t.run_id, createdAt: t.created_at, files: t.files })),
    };
  }

  async #branchOf(repoDir: string): Promise<string | null> {
    const ref = await this.#run(repoDir, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
    const name = ref.stdout.trim();
    return ref.code === 0 && name !== '' ? name : null;
  }

  /** majarra/<first 8 of the chat id>, with -2, -3… when the repo already has that branch. */
  async #freeBranch(repoDir: string, threadId: string): Promise<string> {
    const stem = `majarra/${safeName(threadId).slice(0, 8) || 'chat'}`;
    for (let n = 1; n < 100; n += 1) {
      const name = n === 1 ? stem : `${stem}-${n}`;
      const taken = await this.#run(repoDir, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]);
      if (taken.code !== 0) return name;
    }
    return `${stem}-${randomUUID().slice(0, 8)}`;
  }

  /**
   * The copy's whole state as a tree object: tracked and untracked files (ignored ones left out),
   * staged or not. Built in a private copy of its index, so its real index is never changed.
   */
  async #snapshot(dir: string): Promise<string | null> {
    const index = path.join(tmpdir(), `majarra-index-${randomUUID()}`);
    const env = { GIT_INDEX_FILE: index };
    try {
      const real = await this.#run(dir, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
      const realIndex = real.stdout.trim();
      if (real.code === 0 && realIndex !== '' && existsSync(realIndex)) {
        copyFileSync(realIndex, index);
      } else {
        const read = await this.#run(dir, ['read-tree', 'HEAD'], { env });
        if (read.code !== 0) return null;
      }
      const add = await this.#run(dir, ['add', '-A'], { env });
      if (add.code !== 0) return null;
      const tree = await this.#run(dir, ['write-tree'], { env });
      const hash = tree.stdout.trim();
      return tree.code === 0 && /^[0-9a-f]{40,64}$/.test(hash) ? hash : null;
    } finally {
      rmSync(index, { force: true });
      rmSync(`${index}.lock`, { force: true });
    }
  }

  #run(cwd: string, args: readonly string[], extra: { env?: Record<string, string>; maxBuffer?: number; timeoutMs?: number } = {}): Promise<GitResult> {
    return this.#runGit(this.#git, args, {
      cwd,
      env: { ...this.#env, ...extra.env },
      ...(extra.maxBuffer !== undefined && { maxBuffer: extra.maxBuffer }),
      ...(extra.timeoutMs !== undefined && { timeoutMs: extra.timeoutMs }),
    });
  }

  #locked<T>(threadId: string, work: () => Promise<T>): Promise<T> {
    const before = this.#locks.get(threadId) ?? Promise.resolve();
    const next = before.then(work, work);
    const settled = next.catch(() => undefined);
    this.#locks.set(threadId, settled);
    void settled.then(() => {
      if (this.#locks.get(threadId) === settled) this.#locks.delete(threadId);
    });
    return next;
  }
}

function safeName(threadId: string): string {
  return threadId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'chat';
}

function isInside(root: string, dir: string): boolean {
  const rel = path.relative(root, path.resolve(dir));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Entries in `git status --porcelain=v1 -z`; a rename or copy carries one more path after it. */
function countStatus(out: string): number {
  const parts = out.split('\0');
  let n = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i] as string;
    if (entry.length < 3) continue;
    n += 1;
    if (entry[0] === 'R' || entry[0] === 'C') i += 1;
  }
  return n;
}
