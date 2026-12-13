import { z } from 'zod';

/**
 * P7-B4 / P7-F1 (ROADMAP R2, the T3 Code idea): a chat can work in its own git worktree, a copy
 * of a folder the person picks, on a branch of its own. The person sees what changed (the whole
 * copy against where it started, or one reply's turn), commits it on the chat's branch, and only
 * on a second press brings it into their own branch or throws the copy away. It can also send the
 * chat's branch to GitHub and open a pull request, each only after the person's yes on an approval
 * card for that one step (worktree.ask, then worktree.decide): never a standing yes, never a force
 * push, never to the repository's default branch.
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

export const WORKTREE_PR_TITLE_MAX = 256;
export const WORKTREE_PR_BODY_MAX = 10_000;
/** How long an ask waits for the person's answer on its card. */
export const WORKTREE_ASK_TTL_MS = 10 * 60_000;

/** push: send the chat's branch to GitHub. pr: open a pull request from it into the default branch. */
export const WORKTREE_SHARE_ACTIONS = ['push', 'pr'] as const;
export type WorktreeShareAction = (typeof WORKTREE_SHARE_ACTIONS)[number];

/**
 * Why main would not ask. 'none': no copy. 'uncommitted': commit first. 'nothing': no commits.
 * 'no_remote': the repository has no remote. 'not_github': its remote is not on github.com.
 * 'no_connection': GitHub is not connected (or its sign-in ended). 'default_branch': the chat's
 * branch is the repository's default branch. 'up_to_date': GitHub already has this branch as it is.
 * 'not_pushed': push the branch before opening a pull request. 'auth': GitHub refused the sign-in.
 * 'forbidden': the sign-in cannot reach that repository. 'offline': GitHub could not be reached.
 */
export const WORKTREE_ASK_PROBLEMS = [
  'none',
  'uncommitted',
  'nothing',
  'no_remote',
  'not_github',
  'no_connection',
  'default_branch',
  'up_to_date',
  'not_pushed',
  'auth',
  'forbidden',
  'offline',
  'failed',
] as const;
export type WorktreeAskProblem = (typeof WORKTREE_ASK_PROBLEMS)[number];

/**
 * Why an approved step did not happen. 'expired': the ask is unknown, used or too old.
 * 'changed': the branch moved since the card was shown (ask again). 'rejected': GitHub's branch has
 * commits this copy does not, and Majarra never force-pushes. 'pr_exists': a pull request from this
 * branch is already open.
 */
export const WORKTREE_DECIDE_PROBLEMS = [
  'expired',
  'changed',
  'rejected',
  'default_branch',
  'no_connection',
  'auth',
  'forbidden',
  'pr_exists',
  'offline',
  'failed',
] as const;
export type WorktreeDecideProblem = (typeof WORKTREE_DECIDE_PROBLEMS)[number];

export const WORKTREE_SHARE_DONE = ['pushed', 'pr_opened', 'denied'] as const;
export type WorktreeShareDone = (typeof WORKTREE_SHARE_DONE)[number];

/** owner/name as GitHub allows them. */
export const GITHUB_REPO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
/** A pull request's page on github.com, as GitHub's answer gives it. */
export const GITHUB_PULL_URL_PATTERN = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}\/pull\/[1-9][0-9]{0,9}$/;
const GITHUB_REMOTE_PATTERN = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

const prTitle = z
  .string()
  .max(WORKTREE_PR_TITLE_MAX)
  .refine((t) => t.trim().length > 0, { message: 'Title is empty' });

/** What the approval card shows: exactly what will happen, where. */
export const worktreeShareAskSchema = z.strictObject({
  askId: id,
  action: z.enum(WORKTREE_SHARE_ACTIONS),
  /** owner/name on github.com. */
  repo: z.string().max(200).regex(GITHUB_REPO_PATTERN),
  /** The remote as a plain address (never with a name or token in it). */
  remote: z.string().max(260).regex(GITHUB_REMOTE_PATTERN),
  /** The chat's branch: pushed to the branch of the same name on GitHub. */
  branch: name,
  /** The repository's default branch (a pull request goes into it), or null when GitHub did not say. */
  base: name.nullable(),
  /** The pull request's title, for 'pr'. */
  title: z.string().max(WORKTREE_PR_TITLE_MAX).nullable(),
  expiresAt: z.string().max(40),
});
export type WorktreeShareAsk = z.output<typeof worktreeShareAskSchema>;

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
  // Main checks the remote, the branch and the GitHub sign-in and answers what the card shows.
  // Nothing goes to GitHub until worktree.decide approves this one ask.
  'worktree.ask': z.union([
    z.strictObject({ threadId: id, action: z.literal('push') }),
    z.strictObject({ threadId: id, action: z.literal('pr'), title: prTitle, body: z.string().max(WORKTREE_PR_BODY_MAX) }),
  ]),
  // The person's answer on the card, for that one ask only (no Always allow here).
  'worktree.decide': z.strictObject({ threadId: id, askId: id, decision: z.enum(['approve', 'deny']) }),
  // Opens the chat's last pull request (the address GitHub gave main) in the person's browser.
  'worktree.openPr': z.strictObject({ threadId: id }),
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
  'worktree.ask': z.strictObject({ ask: worktreeShareAskSchema.nullable(), problem: z.enum(WORKTREE_ASK_PROBLEMS).nullable() }),
  'worktree.decide': z.strictObject({
    worktree: view,
    done: z.enum(WORKTREE_SHARE_DONE).nullable(),
    pr: z.strictObject({ number: z.number().int().min(1), url: z.string().max(400).regex(GITHUB_PULL_URL_PATTERN) }).nullable(),
    problem: z.enum(WORKTREE_DECIDE_PROBLEMS).nullable(),
  }),
  'worktree.openPr': z.strictObject({ opened: z.boolean() }),
} as const;

export type WorktreeChannel = keyof typeof worktreeRequestSchemas;
export const WORKTREE_CHANNELS: readonly WorktreeChannel[] = Object.freeze(Object.keys(worktreeRequestSchemas) as WorktreeChannel[]);

export type WorktreeGetResponse = z.output<(typeof worktreeResponseSchemas)['worktree.get']>;
export type WorktreeCreateResponse = z.output<(typeof worktreeResponseSchemas)['worktree.create']>;
export type WorktreeDiffResponse = z.output<(typeof worktreeResponseSchemas)['worktree.diff']>;
export type WorktreeCommitResponse = z.output<(typeof worktreeResponseSchemas)['worktree.commit']>;
export type WorktreeApplyResponse = z.output<(typeof worktreeResponseSchemas)['worktree.apply']>;
export type WorktreeDiscardResponse = z.output<(typeof worktreeResponseSchemas)['worktree.discard']>;
export type WorktreeAskRequest = z.output<(typeof worktreeRequestSchemas)['worktree.ask']>;
export type WorktreeAskResponse = z.output<(typeof worktreeResponseSchemas)['worktree.ask']>;
export type WorktreeDecideResponse = z.output<(typeof worktreeResponseSchemas)['worktree.decide']>;
export type WorktreeOpenPrResponse = z.output<(typeof worktreeResponseSchemas)['worktree.openPr']>;
