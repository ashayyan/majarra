import type { MajarraBridge } from '../bridge';

/**
 * P7-F1: the renderer's side of a chat's own git worktree (main's worktree.*). The window never
 * names a path: main picks the folder in its own dialog. Answers are read field by field, so
 * nothing main did not mean to send reaches the screen.
 */

export interface WorktreeTurn {
  runId: string;
  createdAt: string;
  files: number;
}

export interface Worktree {
  repoName: string;
  branch: string;
  baseBranch: string | null;
  targetBranch: string | null;
  uncommitted: number;
  commits: number;
  createdAt: string;
  turns: WorktreeTurn[];
}

export type DiffLineKind = 'context' | 'add' | 'del';
export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldNo: number | null;
  newNo: number | null;
}
export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}
export type DiffFileStatus = 'added' | 'deleted' | 'modified' | 'renamed';
export interface DiffFile {
  path: string;
  oldPath: string | null;
  status: DiffFileStatus;
  binary: boolean;
  hunks: DiffHunk[];
}
export interface WorktreeDiff {
  files: DiffFile[];
  truncated: boolean;
  problem: 'none' | 'gone' | 'failed' | null;
}

export const CREATE_PROBLEMS = ['cancelled', 'exists', 'not_a_repo', 'no_commits', 'git_missing', 'room', 'failed'] as const;
export type CreateProblem = (typeof CREATE_PROBLEMS)[number];
export const COMMIT_PROBLEMS = ['none', 'nothing', 'no_identity', 'failed'] as const;
export type CommitProblem = (typeof COMMIT_PROBLEMS)[number];
export const APPLY_PROBLEMS = ['none', 'uncommitted', 'nothing', 'target_dirty', 'detached', 'conflict', 'failed'] as const;
export type ApplyProblem = (typeof APPLY_PROBLEMS)[number];

type Answer<T> = { ok: true; data: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const lineNo = (v: unknown): number | null | undefined => (v === null ? null : typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : undefined);
const nameOrNull = (v: unknown): string | null | undefined => (v === null ? null : isText(v, 250) ? v : undefined);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (list.includes(v as T) ? (v as T) : null);

async function ask(run: () => Promise<unknown>): Promise<Answer<Record<string, unknown>>> {
  let answer: unknown;
  try {
    answer = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  return isRecord(answer.data) ? { ok: true, data: answer.data } : { ok: false, code: 'BAD_RESPONSE' };
}

/** A worktree view, or null for none; undefined when the answer is not one. */
export function readWorktree(v: unknown): Worktree | null | undefined {
  if (v === null) return null;
  if (!isRecord(v) || !Array.isArray(v.turns)) return undefined;
  const baseBranch = nameOrNull(v.baseBranch);
  const targetBranch = nameOrNull(v.targetBranch);
  if (!isText(v.repoName, 250) || !isText(v.branch, 250) || baseBranch === undefined || targetBranch === undefined) return undefined;
  if (!isCount(v.uncommitted) || !isCount(v.commits) || !isText(v.createdAt, 40)) return undefined;
  const turns: WorktreeTurn[] = [];
  for (const t of v.turns) {
    if (!isRecord(t) || !isText(t.runId, 100) || !isText(t.createdAt, 40) || !isCount(t.files)) return undefined;
    turns.push({ runId: t.runId, createdAt: t.createdAt, files: t.files });
  }
  return {
    repoName: v.repoName,
    branch: v.branch,
    baseBranch,
    targetBranch,
    uncommitted: v.uncommitted,
    commits: v.commits,
    createdAt: v.createdAt,
    turns,
  };
}

function readLine(v: unknown): DiffLine | null {
  if (!isRecord(v) || typeof v.text !== 'string') return null;
  const kind = oneOf<DiffLineKind>(['context', 'add', 'del'], v.kind);
  const oldNo = lineNo(v.oldNo);
  const newNo = lineNo(v.newNo);
  if (kind === null || oldNo === undefined || newNo === undefined) return null;
  return { kind, text: v.text, oldNo, newNo };
}

function readFile(v: unknown): DiffFile | null {
  if (!isRecord(v) || !isText(v.path, 4096) || typeof v.binary !== 'boolean' || !Array.isArray(v.hunks)) return null;
  const status = oneOf<DiffFileStatus>(['added', 'deleted', 'modified', 'renamed'], v.status);
  const oldPath = v.oldPath === null ? null : isText(v.oldPath, 4096) ? v.oldPath : undefined;
  if (status === null || oldPath === undefined) return null;
  const hunks: DiffHunk[] = [];
  for (const h of v.hunks) {
    if (!isRecord(h) || typeof h.header !== 'string' || !Array.isArray(h.lines)) return null;
    const lines: DiffLine[] = [];
    for (const l of h.lines) {
      const line = readLine(l);
      if (!line) return null;
      lines.push(line);
    }
    hunks.push({ header: h.header, lines });
  }
  return { path: v.path, oldPath, status, binary: v.binary, hunks };
}

function withWorktree<P extends string>(r: Answer<Record<string, unknown>>, problems: readonly P[]): Answer<{ worktree: Worktree | null; problem: P | null }> {
  if (!r.ok) return r;
  const worktree = readWorktree(r.data.worktree);
  const problem = r.data.problem === null ? null : oneOf(problems, r.data.problem);
  if (worktree === undefined || (r.data.problem !== null && problem === null)) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, data: { worktree, problem } };
}

export async function getWorktree(bridge: MajarraBridge, threadId: string): Promise<Answer<Worktree | null>> {
  const r = await ask(() => bridge.invoke('worktree.get', { threadId }));
  if (!r.ok) return r;
  const worktree = readWorktree(r.data.worktree);
  return worktree === undefined ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, data: worktree };
}

export async function createWorktree(bridge: MajarraBridge, threadId: string) {
  return withWorktree(await ask(() => bridge.invoke('worktree.create', { threadId })), CREATE_PROBLEMS);
}

export async function commitWorktree(bridge: MajarraBridge, threadId: string, message: string) {
  return withWorktree(await ask(() => bridge.invoke('worktree.commit', { threadId, message })), COMMIT_PROBLEMS);
}

/** Only after the person's second press. */
export async function applyWorktree(bridge: MajarraBridge, threadId: string) {
  return withWorktree(await ask(() => bridge.invoke('worktree.apply', { threadId, confirm: true })), APPLY_PROBLEMS);
}

/** Only after the person's second press. */
export async function discardWorktree(bridge: MajarraBridge, threadId: string): Promise<Answer<{ removed: boolean }>> {
  const r = await ask(() => bridge.invoke('worktree.discard', { threadId, confirm: true }));
  if (!r.ok) return r;
  if (typeof r.data.removed !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, data: { removed: r.data.removed } };
}

export async function getDiff(bridge: MajarraBridge, threadId: string, runId: string | null): Promise<Answer<WorktreeDiff>> {
  const r = await ask(() => bridge.invoke('worktree.diff', { threadId, runId }));
  if (!r.ok) return r;
  if (!Array.isArray(r.data.files) || typeof r.data.truncated !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  const problem = r.data.problem === null ? null : oneOf(['none', 'gone', 'failed'] as const, r.data.problem);
  if (r.data.problem !== null && problem === null) return { ok: false, code: 'BAD_RESPONSE' };
  const files: DiffFile[] = [];
  for (const f of r.data.files) {
    const file = readFile(f);
    if (!file) return { ok: false, code: 'BAD_RESPONSE' };
    files.push(file);
  }
  return { ok: true, data: { files, truncated: r.data.truncated, problem } };
}

/** P7-B4: push the chat's branch or open a pull request; each waits for the person's yes on its card. */
export type ShareAction = 'push' | 'pr';
export interface ShareAsk {
  askId: string;
  action: ShareAction;
  repo: string;
  remote: string;
  branch: string;
  base: string | null;
  title: string | null;
}
export const ASK_PROBLEMS = [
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
export type AskProblem = (typeof ASK_PROBLEMS)[number];
export const DECIDE_PROBLEMS = ['expired', 'changed', 'rejected', 'default_branch', 'no_connection', 'auth', 'forbidden', 'pr_exists', 'offline', 'failed'] as const;
export type DecideProblem = (typeof DECIDE_PROBLEMS)[number];
export type ShareDone = 'pushed' | 'pr_opened' | 'denied';

const REMOTE = /^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const PULL = /^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}\/pull\/[1-9][0-9]{0,9}$/;

function readAsk(v: unknown): ShareAsk | null | undefined {
  if (v === null) return null;
  if (!isRecord(v) || !isText(v.askId, 100) || !isText(v.repo, 200) || !isText(v.branch, 250)) return undefined;
  const action = oneOf<ShareAction>(['push', 'pr'], v.action);
  const base = nameOrNull(v.base);
  const title = v.title === null ? null : typeof v.title === 'string' && v.title.length <= 256 ? v.title : undefined;
  if (action === null || base === undefined || title === undefined || typeof v.remote !== 'string' || !REMOTE.test(v.remote)) return undefined;
  return { askId: v.askId, action, repo: v.repo, remote: v.remote, branch: v.branch, base, title };
}

/** Checks a push or pull request; nothing is sent until decideShare approves this ask. */
export async function askShare(
  bridge: MajarraBridge,
  threadId: string,
  request: { action: 'push' } | { action: 'pr'; title: string; body: string },
): Promise<Answer<{ ask: ShareAsk | null; problem: AskProblem | null }>> {
  const r = await ask(() => bridge.invoke('worktree.ask', { threadId, ...request }));
  if (!r.ok) return r;
  const shareAsk = readAsk(r.data.ask);
  const problem = r.data.problem === null ? null : oneOf(ASK_PROBLEMS, r.data.problem);
  if (shareAsk === undefined || (r.data.problem !== null && problem === null)) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, data: { ask: shareAsk, problem } };
}

/** The person's answer on the card, for that one ask. */
export async function decideShare(
  bridge: MajarraBridge,
  threadId: string,
  askId: string,
  decision: 'approve' | 'deny',
): Promise<Answer<{ worktree: Worktree | null; done: ShareDone | null; pr: { number: number; url: string } | null; problem: DecideProblem | null }>> {
  const r = await ask(() => bridge.invoke('worktree.decide', { threadId, askId, decision }));
  if (!r.ok) return r;
  const worktree = readWorktree(r.data.worktree);
  const done = r.data.done === null ? null : oneOf<ShareDone>(['pushed', 'pr_opened', 'denied'], r.data.done);
  const problem = r.data.problem === null ? null : oneOf(DECIDE_PROBLEMS, r.data.problem);
  const rawPr = r.data.pr;
  const pr =
    rawPr === null
      ? null
      : isRecord(rawPr) && typeof rawPr.number === 'number' && Number.isInteger(rawPr.number) && rawPr.number > 0 && typeof rawPr.url === 'string' && PULL.test(rawPr.url)
        ? { number: rawPr.number, url: rawPr.url }
        : undefined;
  if (worktree === undefined || pr === undefined || (r.data.done !== null && done === null) || (r.data.problem !== null && problem === null)) {
    return { ok: false, code: 'BAD_RESPONSE' };
  }
  return { ok: true, data: { worktree, done, pr, problem } };
}

/** Main opens the pull request GitHub gave it; the window names no address. */
export async function openPullRequest(bridge: MajarraBridge, threadId: string): Promise<boolean> {
  const r = await ask(() => bridge.invoke('worktree.openPr', { threadId }));
  return r.ok && r.data.opened === true;
}

/** Split view rows: each side's line, a deletion paired with the addition that replaced it. */
export interface SplitRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

export function splitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let dels: DiffLine[] = [];
  let adds: DiffLine[] = [];
  const flush = (): void => {
    const n = Math.max(dels.length, adds.length);
    for (let i = 0; i < n; i += 1) rows.push({ left: dels[i] ?? null, right: adds[i] ?? null });
    dels = [];
    adds = [];
  };
  for (const line of lines) {
    if (line.kind === 'del') {
      if (adds.length > 0) flush();
      dels.push(line);
    } else if (line.kind === 'add') {
      adds.push(line);
    } else {
      flush();
      rows.push({ left: line, right: line });
    }
  }
  flush();
  return rows;
}
