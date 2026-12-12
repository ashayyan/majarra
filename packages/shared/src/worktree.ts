import { z } from 'zod';

/**
 * P7-B4 / P7-F1 (ROADMAP R2, the T3 Code idea): a chat can work in its own git worktree, a copy
 * of a folder the person picks, on a branch of its own. The person sees what changed (the whole
 * copy against where it started, or one reply's turn), commits it on the chat's branch, and only
 * on a second press brings it into their own branch or throws the copy away. Nothing is pushed.
 */

export const WORKTREE_COMMIT_MESSAGE_MAX = 2_000;
/** Most turns listed for one copy, newest first. */
export const WORKTREE_TURNS_MAX = 50;
/** Most files in one diff; past it the answer says truncated. */
export const WORKTREE_DIFF_FILES_MAX = 300;
/** Most lines in one diff, all files together; past it the answer says truncated. */
export const WORKTREE_DIFF_LINES_MAX = 5_000;
/** Longest line kept in a diff; a longer one is cut. */
export const WORKTREE_DIFF_LINE_MAX = 2_000;

const id = z.string().min(1).max(100);
const name = z.string().min(1).max(250);

export const worktreeTurnSchema = z.strictObject({
  runId: id,
  createdAt: z.string().max(40),
  /** Files that turn changed. */
  files: z.number().int().min(0),
});
export type WorktreeTurnView = z.output<typeof worktreeTurnSchema>;

export const worktreeViewSchema = z.strictObject({
  /** The picked folder's name only; its path stays in main. */
  repoName: name,
  /** The chat's own branch, where the copy's work and commits go. */
  branch: name,
  /** The person's branch when the copy was made, or null when it was a detached HEAD. */
  baseBranch: name.nullable(),
  /** The branch the person's folder has checked out now (where Apply brings the work), or null. */
  targetBranch: name.nullable(),
  /** Files changed in the copy and not yet committed. */
  uncommitted: z.number().int().min(0),
  /** Commits on the chat's branch since the copy was made. */
  commits: z.number().int().min(0),
  createdAt: z.string().max(40),
  /** Replies that changed files, newest first. */
  turns: z.array(worktreeTurnSchema).max(WORKTREE_TURNS_MAX),
});
export type WorktreeView = z.output<typeof worktreeViewSchema>;

export const DIFF_LINE_KINDS = ['context', 'add', 'del'] as const;
export const DIFF_FILE_STATUSES = ['added', 'deleted', 'modified', 'renamed'] as const;

export const diffLineSchema = z.strictObject({
  kind: z.enum(DIFF_LINE_KINDS),
  text: z.string().max(WORKTREE_DIFF_LINE_MAX),
  oldNo: z.number().int().min(1).nullable(),
  newNo: z.number().int().min(1).nullable(),
});
export type DiffLine = z.output<typeof diffLineSchema>;

export const diffHunkSchema = z.strictObject({
  header: z.string().max(WORKTREE_DIFF_LINE_MAX),
  lines: z.array(diffLineSchema).max(WORKTREE_DIFF_LINES_MAX),
});
export type DiffHunk = z.output<typeof diffHunkSchema>;

export const diffFileSchema = z.strictObject({
  path: z.string().min(1).max(4_096),
  /** The path before a rename, else null. */
  oldPath: z.string().min(1).max(4_096).nullable(),
  status: z.enum(DIFF_FILE_STATUSES),
  binary: z.boolean(),
  hunks: z.array(diffHunkSchema).max(WORKTREE_DIFF_LINES_MAX),
});
export type DiffFile = z.output<typeof diffFileSchema>;

/** Why the copy could not be made. 'cancelled': the person closed the folder dialog. */
export const WORKTREE_CREATE_PROBLEMS = ['cancelled', 'exists', 'not_a_repo', 'no_commits', 'git_missing', 'room', 'failed'] as const;
export type WorktreeCreateProblem = (typeof WORKTREE_CREATE_PROBLEMS)[number];
/** 'none': this chat has no copy. 'gone': a turn's snapshot is no longer in git. */
export const WORKTREE_DIFF_PROBLEMS = ['none', 'gone', 'failed'] as const;
export type WorktreeDiffProblem = (typeof WORKTREE_DIFF_PROBLEMS)[number];
export const WORKTREE_COMMIT_PROBLEMS = ['none', 'nothing', 'no_identity', 'failed'] as const;
export type WorktreeCommitProblem = (typeof WORKTREE_COMMIT_PROBLEMS)[number];
/**
 * 'uncommitted': commit the copy first. 'nothing': no commits to bring. 'target_dirty': the
 * person's folder has changes of its own. 'detached': it has no branch checked out. 'conflict':
 * the merge stopped on a conflict and was undone, so the person's folder is as it was.
 */
export const WORKTREE_APPLY_PROBLEMS = ['none', 'uncommitted', 'nothing', 'target_dirty', 'detached', 'conflict', 'failed'] as const;
export type WorktreeApplyProblem = (typeof WORKTREE_APPLY_PROBLEMS)[number];
export const WORKTREE_DISCARD_PROBLEMS = ['none', 'failed'] as const;
export type WorktreeDiscardProblem = (typeof WORKTREE_DISCARD_PROBLEMS)[number];

export const worktreeRequestSchemas = {
  'worktree.get': z.strictObject({ threadId: id }),
  // Main asks for the folder in its own dialog: the window never names a path.
  'worktree.create': z.strictObject({ threadId: id }),
  // runId null: the whole copy against where it started; else what that reply's turn changed.
  'worktree.diff': z.strictObject({ threadId: id, runId: id.nullable() }),
  // Commits everything in the copy on the chat's own branch (never the person's).
  'worktree.commit': z.strictObject({
    threadId: id,
    message: z
      .string()
      .max(WORKTREE_COMMIT_MESSAGE_MAX)
      .refine((t) => t.trim().length > 0, { message: 'Message is empty' }),
  }),
  // Into the person's own branch: only after their second press.
  'worktree.apply': z.strictObject({ threadId: id, confirm: z.literal(true) }),
  // Removes the copy and its branch: only after their second press.
  'worktree.discard': z.strictObject({ threadId: id, confirm: z.literal(true) }),
} as const;

const view = worktreeViewSchema.nullable();

export const worktreeResponseSchemas = {
  'worktree.get': z.strictObject({ worktree: view }),
  'worktree.create': z.strictObject({ worktree: view, problem: z.enum(WORKTREE_CREATE_PROBLEMS).nullable() }),
  'worktree.diff': z.strictObject({
    files: z.array(diffFileSchema).max(WORKTREE_DIFF_FILES_MAX),
    truncated: z.boolean(),
    problem: z.enum(WORKTREE_DIFF_PROBLEMS).nullable(),
  }),
  'worktree.commit': z.strictObject({ worktree: view, problem: z.enum(WORKTREE_COMMIT_PROBLEMS).nullable() }),
  'worktree.apply': z.strictObject({ worktree: view, problem: z.enum(WORKTREE_APPLY_PROBLEMS).nullable() }),
  'worktree.discard': z.strictObject({ removed: z.boolean(), problem: z.enum(WORKTREE_DISCARD_PROBLEMS).nullable() }),
} as const;

export type WorktreeChannel = keyof typeof worktreeRequestSchemas;
export const WORKTREE_CHANNELS: readonly WorktreeChannel[] = Object.freeze(Object.keys(worktreeRequestSchemas) as WorktreeChannel[]);

export type WorktreeGetResponse = z.output<(typeof worktreeResponseSchemas)['worktree.get']>;
export type WorktreeCreateResponse = z.output<(typeof worktreeResponseSchemas)['worktree.create']>;
export type WorktreeDiffResponse = z.output<(typeof worktreeResponseSchemas)['worktree.diff']>;
export type WorktreeCommitResponse = z.output<(typeof worktreeResponseSchemas)['worktree.commit']>;
export type WorktreeApplyResponse = z.output<(typeof worktreeResponseSchemas)['worktree.apply']>;
export type WorktreeDiscardResponse = z.output<(typeof worktreeResponseSchemas)['worktree.discard']>;
