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
import { parseUnifiedDiff } from './diff-parse.js';
import { GitUnavailableError, runGit, type GitResult } from './git.js';

/**
 * P7-B4 (ROADMAP R2, the T3 Code idea): each coding chat may work in a git worktree of its own,
 * a copy of a folder the person picked on a branch named majarra/…, under `rootDir`. The chat's
 * engine runs there (cwdFor). The person sees the copy's diff against where it started, and what
 * each reply changed (a snapshot tree before and after the turn, taken with a private index so
 * the copy's own index is never touched). Commit stays on the chat's branch. Apply merges that
 * branch into the person's checked-out branch and discard deletes the copy and its branch: the
 * window calls them only after the person's second press. Nothing here ever pushes or fetches.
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
}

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
  readonly #root: string;
  readonly #git: string;
  readonly #env: Readonly<Record<string, string>>;
  readonly #now: () => Date;
  /** Snapshot trees taken as a turn started, by run id. */
  readonly #started = new Map<string, Promise<string | null>>();
  /** One operation at a time per chat. */
  readonly #locks = new Map<string, Promise<unknown>>();

  constructor(options: WorktreeManagerOptions) {
    this.#db = options.db;
    this.#root = path.resolve(options.rootDir);
    this.#git = options.gitCommand ?? 'git';
    this.#env = options.env ?? {};
    this.#now = options.now ?? (() => new Date());
  }

  /** The chat's copy, for its engine's working folder; undefined with none (or its folder gone). */
  cwdFor(threadId: string): string | undefined {
    const row = this.#row(threadId);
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
    const row = this.#row(threadId);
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
          .get(threadId, runId) as { before_tree: string; after_tree: string } | undefined;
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
    const row = this.#row(threadId);
    if (!row || !existsSync(row.dir)) return;
    const taken = this.#snapshot(row.dir).catch(() => null);
    this.#started.set(runId, taken);
    await taken;
  }

  /** The run ended: keep its before and after trees when it changed files. */
  async turnEnded(threadId: string, runId: string): Promise<void> {
    const started = this.#started.get(runId);
    this.#started.delete(runId);
    const row = this.#row(threadId);
    if (!row || !existsSync(row.dir)) return;
    try {
      const before = (await started) ?? this.#lastTree(threadId) ?? `${row.base_commit}^{tree}`;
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
        .run(runId, threadId, before, after, files, this.#now().toISOString(), runId);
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
            if (removed.code !== 0) return { removed: false, problem: 'failed' };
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

  #row(threadId: string): Row | undefined {
    return this.#db.prepare('SELECT * FROM thread_worktree WHERE thread_id = ?').get(threadId) as Row | undefined;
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

  #offlineView(row: Row): WorktreeView {
    const turns = this.#db
      .prepare('SELECT run_id, files, created_at FROM worktree_turn WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?')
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

  #run(cwd: string, args: readonly string[], extra: { env?: Record<string, string>; maxBuffer?: number } = {}): Promise<GitResult> {
    return runGit(this.#git, args, {
      cwd,
      env: { ...this.#env, ...extra.env },
      ...(extra.maxBuffer !== undefined && { maxBuffer: extra.maxBuffer }),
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
