import type { WorktreeManager } from '@majarra/core';
import type {
  Locale,
  WorktreeApplyResponse,
  WorktreeCommitResponse,
  WorktreeCreateResponse,
  WorktreeDiffResponse,
  WorktreeDiscardResponse,
  WorktreeGetResponse,
} from '@majarra/shared';

/**
 * P7-B4: main's side of a chat's own git worktree. The folder comes from main's own dialog, so
 * the window never names a path. Apply and discard arrive only with the person's second press
 * (confirm: true, checked by the request schema); nothing here pushes. Logs carry codes only,
 * never a path, branch, file or commit message.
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
  event: 'worktree-created' | 'worktree-committed' | 'worktree-applied' | 'worktree-discarded' | 'worktree-refused';
  problem?: string;
};

export interface WorktreeServiceDeps {
  readonly manager: Pick<WorktreeManager, 'view' | 'create' | 'diff' | 'commit' | 'apply' | 'discard'>;
  readonly pickFolder: () => Promise<string | null>;
  readonly log?: (entry: WorktreeLogEntry) => void;
}

export interface WorktreeService {
  get(threadId: string): Promise<WorktreeGetResponse>;
  create(threadId: string): Promise<WorktreeCreateResponse>;
  diff(threadId: string, runId: string | null): Promise<WorktreeDiffResponse>;
  commit(threadId: string, message: string): Promise<WorktreeCommitResponse>;
  apply(threadId: string): Promise<WorktreeApplyResponse>;
  discard(threadId: string): Promise<WorktreeDiscardResponse>;
}

export function createWorktreeService(deps: WorktreeServiceDeps): WorktreeService {
  const told = <T extends { problem: string | null }>(event: WorktreeLogEntry['event'], answer: T): T => {
    deps.log?.(answer.problem === null ? { event } : { event: 'worktree-refused', problem: answer.problem });
    return answer;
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
  };
}
