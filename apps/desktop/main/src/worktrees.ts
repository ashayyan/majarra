import { randomUUID } from 'node:crypto';
import { githubRemoteUrl, openGithubPullRequest, type ShareSource, type WorktreeManager } from '@majarra/core';
import {
  GITHUB_PULL_URL_PATTERN,
  WORKTREE_ASK_TTL_MS,
  type Locale,
  type WorktreeAskProblem,
  type WorktreeAskRequest,
  type WorktreeAskResponse,
  type WorktreeDecideProblem,
  type WorktreeDecideResponse,
  type WorktreeOpenPrResponse,
  type WorktreeShareAction,
  type WorktreeApplyResponse,
  type WorktreeCommitResponse,
  type WorktreeCreateResponse,
  type WorktreeDiffResponse,
  type WorktreeDiscardResponse,
  type WorktreeGetResponse,
} from '@majarra/shared';

/**
 * P7-B4: main's side of a chat's own git worktree. The folder comes from main's own dialog, so
 * the window never names a path. Apply and discard arrive only with the person's second press
 * (confirm: true, checked by the request schema). Push and open-PR go to GitHub only through an
 * ask: main checks the remote, the branch and the GitHub sign-in and answers what the approval card
 * shows (repo, branch, remote); only the person's approve on that one ask, within ten minutes, does
 * it. No standing yes, no yes rule, no Always allow. The GitHub token is read fresh for each step and
 * goes only to the one git command or GitHub call that needs it. Logs carry codes only, never a
 * path, repo, branch, file, title or commit message.
 */

export interface FolderDialogOptions {
  title: string;
  buttonLabel: string;
  properties: ['openDirectory'];
}

export interface FolderDialogAnswer {
  canceled: boolean;
  filePaths: string[];
}

const WORDS: Readonly<Record<Locale, { title: string; button: string }>> = Object.freeze({
  ar: { title: 'اختر مجلد المشروع (مستودع git)', button: 'اختر' },
  en: { title: 'Choose the project folder (a git repository)', button: 'Choose' },
});

/** Main's folder picker: the one folder the person chose, or null when they closed it. */
export function createFolderPicker(deps: {
  showOpenDialog: (options: FolderDialogOptions) => Promise<FolderDialogAnswer>;
  locale: () => Locale;
}): () => Promise<string | null> {
  return async () => {
    const words = WORDS[deps.locale()] ?? WORDS.en;
    const answer = await deps.showOpenDialog({ title: words.title, buttonLabel: words.button, properties: ['openDirectory'] });
    return answer.canceled ? null : (answer.filePaths[0] ?? null);
  };
}

export type WorktreeLogEntry = {
  event:
    | 'worktree-created'
    | 'worktree-committed'
    | 'worktree-applied'
    | 'worktree-discarded'
    | 'worktree-refused'
    | 'worktree-share-asked'
    | 'worktree-share-denied'
    | 'worktree-pushed'
    | 'worktree-pr-opened';
  problem?: string;
  action?: WorktreeShareAction;
};

/** The GitHub connector (P6-B3), as push and open-PR need it. */
export interface WorktreeGithub {
  /** Its access token, refreshed when it has ended; null when GitHub is not connected or its sign-in ended. */
  token(): Promise<string | null>;
  /** GitHub refused the token itself: the connection shows that it needs a new sign-in. */
  signInEnded?(): void;
}

export interface WorktreeServiceDeps {
  readonly manager: Pick<WorktreeManager, 'view' | 'create' | 'diff' | 'commit' | 'apply' | 'discard' | 'shareSource' | 'remoteState' | 'push'>;
  readonly pickFolder: () => Promise<string | null>;
  readonly log?: (entry: WorktreeLogEntry) => void;
  /** Without it, push and open-PR answer no_connection. */
  readonly github?: WorktreeGithub;
  /** For GitHub's pull request call; default global fetch. */
  readonly fetch?: typeof fetch;
  /** Opens a pull request's page in the person's browser (shell.openExternal). */
  readonly openExternal?: (url: string) => Promise<void> | void;
  readonly now?: () => number;
  readonly newId?: () => string;
}

/** The GitHub connection in the encrypted connection store, as push and open-PR use it. */
export function githubFromConnections(
  store: { list(): readonly { id: string; serverUrl: string }[]; authorization(id: string): Promise<string | null>; markNeedsSignIn(id: string): void },
  serverUrl: string,
): WorktreeGithub {
  const trim = (u: string) => u.replace(/\/+$/, '');
  const find = () => store.list().find((c) => trim(c.serverUrl) === trim(serverUrl));
  return {
    async token() {
      const c = find();
      if (!c) return null;
      const header = await store.authorization(c.id);
      return header !== null && header.startsWith('Bearer ') && header.length > 7 ? header.slice(7) : null;
    },
    signInEnded() {
      const c = find();
      if (c) store.markNeedsSignIn(c.id);
    },
  };
}

interface PendingAsk {
  readonly askId: string;
  readonly threadId: string;
  readonly action: WorktreeShareAction;
  readonly source: ShareSource;
  readonly base: string | null;
  readonly title: string | null;
  readonly body: string;
  readonly expiresAt: number;
}

export interface WorktreeService {
  get(threadId: string): Promise<WorktreeGetResponse>;
  create(threadId: string): Promise<WorktreeCreateResponse>;
  diff(threadId: string, runId: string | null): Promise<WorktreeDiffResponse>;
  commit(threadId: string, message: string): Promise<WorktreeCommitResponse>;
  apply(threadId: string): Promise<WorktreeApplyResponse>;
  discard(threadId: string): Promise<WorktreeDiscardResponse>;
  /** Checks a push or pull request and answers what its approval card shows; sends nothing. */
  ask(request: WorktreeAskRequest): Promise<WorktreeAskResponse>;
  /** The person's answer on that card: only approve on that one live ask sends anything. */
  decide(threadId: string, askId: string, decision: 'approve' | 'deny'): Promise<WorktreeDecideResponse>;
  /** Opens the chat's last pull request (the address GitHub gave) in the person's browser. */
  openPr(threadId: string): Promise<WorktreeOpenPrResponse>;
}

export function createWorktreeService(deps: WorktreeServiceDeps): WorktreeService {
  const told = <T extends { problem: string | null }>(event: WorktreeLogEntry['event'], answer: T): T => {
    deps.log?.(answer.problem === null ? { event } : { event: 'worktree-refused', problem: answer.problem });
    return answer;
  };
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? randomUUID;
  /** At most one live ask per chat; a new ask replaces the one before. Memory only. */
  const asks = new Map<string, PendingAsk>();
  /** Each chat's last pull request, this session. */
  const prs = new Map<string, string>();

  const token = async (): Promise<string | null> => {
    try {
      return (await deps.github?.token()) ?? null;
    } catch {
      return null;
    }
  };
  const refuse = (problem: WorktreeAskProblem): WorktreeAskResponse => {
    deps.log?.({ event: 'worktree-refused', problem });
    return { ask: null, problem };
  };
  const ended = async (threadId: string, problem: WorktreeDecideProblem): Promise<WorktreeDecideResponse> => {
    deps.log?.({ event: 'worktree-refused', problem });
    return { worktree: await deps.manager.view(threadId), done: null, pr: null, problem };
  };

  return {
    get: async (threadId) => ({ worktree: await deps.manager.view(threadId) }),
    async create(threadId) {
      // A chat that already has its copy is told so before any dialog opens.
      const existing = await deps.manager.view(threadId);
      if (existing) return { worktree: existing, problem: 'exists' };
      const folder = await deps.pickFolder();
      if (folder === null) return { worktree: null, problem: 'cancelled' };
      return told('worktree-created', await deps.manager.create(threadId, folder));
    },
    diff: (threadId, runId) => deps.manager.diff(threadId, runId),
    commit: async (threadId, message) => told('worktree-committed', await deps.manager.commit(threadId, message.trim())),
    apply: async (threadId) => told('worktree-applied', await deps.manager.apply(threadId)),
    discard: async (threadId) => told('worktree-discarded', await deps.manager.discard(threadId)),

    async ask(request) {
      const { threadId, action } = request;
      const source = await deps.manager.shareSource(threadId);
      if ('problem' in source) return refuse(source.problem);
      const secret = await token();
      if (secret === null) return refuse('no_connection');
      const state = await deps.manager.remoteState(threadId, secret);
      if ('problem' in state) return refuse(state.problem === 'rejected' ? 'failed' : state.problem);
      if (state.defaultBranch === source.branch) return refuse('default_branch');
      if (action === 'push' && state.remoteHead === source.head) return refuse('up_to_date');
      if (action === 'pr') {
        if (state.remoteHead !== source.head) return refuse('not_pushed');
        if (state.defaultBranch === null) return refuse('failed');
      }
      const pending: PendingAsk = {
        askId: newId(),
        threadId,
        action,
        source,
        base: state.defaultBranch,
        title: action === 'pr' ? request.title.trim() : null,
        body: action === 'pr' ? request.body : '',
        expiresAt: now() + WORKTREE_ASK_TTL_MS,
      };
      asks.set(threadId, pending);
      deps.log?.({ event: 'worktree-share-asked', action });
      return {
        ask: {
          askId: pending.askId,
          action,
          repo: `${source.owner}/${source.repo}`,
          remote: githubRemoteUrl(source),
          branch: source.branch,
          base: pending.base,
          title: pending.title,
          expiresAt: new Date(pending.expiresAt).toISOString(),
        },
        problem: null,
      };
    },

    async decide(threadId, askId, decision) {
      const pending = asks.get(threadId);
      if (!pending || pending.askId !== askId) return ended(threadId, 'expired');
      // Used once, whatever the answer.
      asks.delete(threadId);
      if (pending.expiresAt < now()) return ended(threadId, 'expired');
      if (decision === 'deny') {
        deps.log?.({ event: 'worktree-share-denied', action: pending.action });
        return { worktree: await deps.manager.view(threadId), done: 'denied', pr: null, problem: null };
      }
      const secret = await token();
      if (secret === null) return ended(threadId, 'no_connection');
      if (pending.action === 'push') {
        const pushed = await deps.manager.push(threadId, secret, pending.source);
        if (pushed.problem !== null) return ended(threadId, pushed.problem === 'none' ? 'failed' : pushed.problem);
        deps.log?.({ event: 'worktree-pushed' });
        return { worktree: await deps.manager.view(threadId), done: 'pushed', pr: null, problem: null };
      }
      const current = await deps.manager.shareSource(threadId);
      if ('problem' in current || current.head !== pending.source.head || current.branch !== pending.source.branch) return ended(threadId, 'changed');
      const opened = await openGithubPullRequest({
        token: secret,
        owner: pending.source.owner,
        repo: pending.source.repo,
        head: pending.source.branch,
        base: pending.base as string,
        title: pending.title as string,
        body: pending.body,
        ...(deps.fetch !== undefined && { fetch: deps.fetch }),
      });
      if (!opened.ok) {
        if (opened.problem === 'auth') deps.github?.signInEnded?.();
        return ended(threadId, opened.problem);
      }
      prs.set(threadId, opened.url);
      deps.log?.({ event: 'worktree-pr-opened' });
      return { worktree: await deps.manager.view(threadId), done: 'pr_opened', pr: { number: opened.number, url: opened.url }, problem: null };
    },

    async openPr(threadId) {
      const url = prs.get(threadId);
      if (url === undefined || !GITHUB_PULL_URL_PATTERN.test(url) || !deps.openExternal) return { opened: false };
      await deps.openExternal(url);
      return { opened: true };
    },
  };
}
