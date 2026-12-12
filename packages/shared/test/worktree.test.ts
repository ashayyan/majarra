import { describe, expect, it } from 'vitest';
import {
  IPC_CHANNEL_NAMES,
  WORKTREE_CHANNELS,
  WORKTREE_COMMIT_MESSAGE_MAX,
  WORKTREE_DIFF_LINES_MAX,
  WORKTREE_TURNS_MAX,
  ipcRequestSchemas,
  worktreeResponseSchemas,
} from '../src/index.js';

const view = {
  repoName: 'majarra',
  branch: 'majarra/abcd1234',
  baseBranch: 'main',
  targetBranch: 'main',
  uncommitted: 2,
  commits: 0,
  createdAt: '2026-12-12T00:00:00.000Z',
  turns: [{ runId: 'r1', createdAt: '2026-12-12T00:01:00.000Z', files: 2 }],
};

describe('worktree IPC (P7-B4)', () => {
  it('every worktree channel is a known IPC channel', () => {
    for (const c of WORKTREE_CHANNELS) expect(IPC_CHANNEL_NAMES).toContain(c);
  });

  it('create takes only a thread id: main picks the folder in its own dialog', () => {
    const create = ipcRequestSchemas['worktree.create'];
    expect(create.safeParse({ threadId: 't' }).success).toBe(true);
    expect(create.safeParse({ threadId: 't', repoDir: '/home/me/repo' }).success).toBe(false);
  });

  it('apply and discard need confirm: true, the person’s second press', () => {
    for (const c of ['worktree.apply', 'worktree.discard'] as const) {
      const s = ipcRequestSchemas[c];
      expect(s.safeParse({ threadId: 't', confirm: true }).success).toBe(true);
      expect(s.safeParse({ threadId: 't', confirm: false }).success).toBe(false);
      expect(s.safeParse({ threadId: 't' }).success).toBe(false);
    }
  });

  it('commit refuses an empty message and one over the limit', () => {
    const commit = ipcRequestSchemas['worktree.commit'];
    expect(commit.safeParse({ threadId: 't', message: 'Fix the parser' }).success).toBe(true);
    expect(commit.safeParse({ threadId: 't', message: '  \n' }).success).toBe(false);
    expect(commit.safeParse({ threadId: 't', message: 'x'.repeat(WORKTREE_COMMIT_MESSAGE_MAX + 1) }).success).toBe(false);
  });

  it('diff takes a run id or null for the whole copy', () => {
    const diff = ipcRequestSchemas['worktree.diff'];
    expect(diff.safeParse({ threadId: 't', runId: null }).success).toBe(true);
    expect(diff.safeParse({ threadId: 't', runId: 'r1' }).success).toBe(true);
    expect(diff.safeParse({ threadId: 't' }).success).toBe(false);
  });

  it('views and diffs are bounded', () => {
    const get = worktreeResponseSchemas['worktree.get'];
    expect(get.safeParse({ worktree: view }).success).toBe(true);
    expect(get.safeParse({ worktree: null }).success).toBe(true);
    const many = { ...view, turns: Array.from({ length: WORKTREE_TURNS_MAX + 1 }, () => view.turns[0]) };
    expect(get.safeParse({ worktree: many }).success).toBe(false);
    // No path of the person's folder reaches the window, only its name.
    expect(get.safeParse({ worktree: { ...view, repoDir: '/home/me/repo' } }).success).toBe(false);

    const diff = worktreeResponseSchemas['worktree.diff'];
    const line = { kind: 'add' as const, text: 'x', oldNo: null, newNo: 1 };
    const file = { path: 'a.ts', oldPath: null, status: 'modified' as const, binary: false, hunks: [{ header: '@@ -1 +1 @@', lines: [line] }] };
    expect(diff.safeParse({ files: [file], truncated: false, problem: null }).success).toBe(true);
    const huge = { ...file, hunks: [{ header: '@@', lines: Array.from({ length: WORKTREE_DIFF_LINES_MAX + 1 }, () => line) }] };
    expect(diff.safeParse({ files: [huge], truncated: false, problem: null }).success).toBe(false);
  });
});
