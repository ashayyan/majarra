import path from 'node:path';
import { CHAT_UNDO_MS, type ChatEssentialsResponses, type ThreadSummary } from '@majarra/shared';
import {
  ThreadNotFoundError,
  type EngineAdapter,
  type GodMode,
  type JobRunner,
  type JobStore,
  type Orchestrator,
  type SideQuestions,
  type TeamRunner,
  type ThreadStore,
  type WorktreeManager,
} from '@majarra/core';
import type { Logger } from './log.js';
import type { TerminalService } from './terminals.js';

/** How long an erase waits for a chat's run and engine process to end before it tries again later. */
export const STOP_WAIT_MS = 10_000;

export interface ChatDeleteDeps {
  readonly threads: Pick<ThreadStore, 'summary' | 'deleteInfo' | 'markDeleted' | 'restore' | 'deletedBefore' | 'erase'>;
  readonly orchestrator: Pick<Orchestrator, 'cancelThread' | 'forgetThread' | 'isBusy' | 'idle'>;
  /** The engine the orchestrator runs on: it drops what every engine and profile keeps of the chat. */
  readonly engine: Pick<EngineAdapter, 'forgetThread'>;
  readonly jobs: Pick<JobRunner, 'cancel'> & { readonly store: Pick<JobStore, 'openFor'> };
  readonly teams: Pick<TeamRunner, 'stop'>;
  readonly terminals?: Pick<TerminalService, 'killThread'> | undefined;
  readonly worktrees: Pick<WorktreeManager, 'view' | 'discard'>;
  readonly godMode: Pick<GodMode, 'state' | 'stop'>;
  readonly sides: Pick<SideQuestions, 'closeFor'>;
  /** The workspace the chats share: each chat's handover folder is in it. */
  readonly workDir: string;
  /** Deletes a folder with everything in it; one that is not there is fine. */
  readonly rm: (dir: string) => Promise<void>;
  /** The chat list changed: push `thread.changed`. */
  readonly onChanged: (threadId: string) => void;
  readonly log: Logger;
}

/**
 * Delete a chat. It is hidden at once, with the chats of its helpers and roles, and all work in it
 * stops. Nothing is removed until the undo time is over: then the engines forget it, its git copy
 * and its handover folder go, and its rows after them. An app that closed before that finishes at
 * the next start. A folder a program still holds open stays with an emptied, hidden row, for a
 * later start.
 */
export function createChatDelete(deps: ChatDeleteDeps) {
  const { threads, orchestrator, log } = deps;
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  /** Chats being erased: too late to bring back. */
  const erasing = new Set<string>();
  /** One erase at a time: two copies of one repository would fight over git's locks. */
  let queue: Promise<void> = Promise.resolve();

  const attempt = (what: string, work: () => unknown): void => {
    const failed = (): void => log({ event: 'chat-delete-stop-failed', what });
    try {
      void Promise.resolve(work()).catch(failed);
    } catch {
      failed();
    }
  };

  const stop = (id: string): void => {
    attempt('run', () => orchestrator.cancelThread(id));
    attempt('team', () => deps.teams.stop(id));
    attempt('job', () => {
      const job = deps.jobs.store.openFor(id);
      if (job) deps.jobs.cancel(job.id);
    });
    attempt('god-mode', () => {
      for (const { id: session, scope } of deps.godMode.state().sessions) if (scope.kind === 'chat' && scope.threadId === id) deps.godMode.stop(session, 'person');
    });
    attempt('terminals', () => deps.terminals?.killThread(id));
    attempt('side-questions', () => deps.sides.closeFor(id));
    attempt('config', () => orchestrator.forgetThread(id));
  };

  /** False when the chat's run, its team or its process has not ended in time. */
  const ended = async (id: string): Promise<boolean> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), STOP_WAIT_MS);
    });
    const done = Promise.all([orchestrator.idle(id), deps.engine.forgetThread?.(id), deps.teams.stop(id)]).then(() => true);
    try {
      return await Promise.race([done, late]);
    } finally {
      clearTimeout(timer);
    }
  };

  /** False when a folder could not be removed. */
  const removeFolders = async (id: string): Promise<boolean> => {
    try {
      const copy = await deps.worktrees.discard(id);
      if (copy.problem !== null) return false;
      // Only ever a folder directly under our own.
      const handovers = path.resolve(deps.workDir, 'handovers');
      const own = path.join(handovers, id);
      if (path.dirname(own) === handovers && path.basename(own) === id) await deps.rm(own);
      return true;
    } catch {
      return false;
    }
  };

  const erase = async (id: string): Promise<void> => {
    if (!(await ended(id))) {
      log({ event: 'chat-erase-waits' });
      eraseLater(id);
      return;
    }
    const clean = await removeFolders(id);
    if (!clean) log({ event: 'chat-folder-kept' });
    threads.erase(id, clean ? {} : { keepRow: true });
  };

  const eraseNow = (id: string): Promise<void> => {
    erasing.add(id);
    queue = queue
      .then(() => erase(id))
      .catch(() => log({ event: 'chat-erase-failed' }))
      .finally(() => erasing.delete(id));
    return queue;
  };

  function eraseLater(id: string): void {
    clearTimeout(waiting.get(id));
    const timer = setTimeout(() => {
      waiting.delete(id);
      void eraseNow(id);
    }, CHAT_UNDO_MS);
    timer.unref();
    waiting.set(id, timer);
  }

  return {
    /** What the confirm says. Throws ThreadNotFoundError. */
    async info(id: string): Promise<ChatEssentialsResponses['thread.deleteInfo']> {
      const info = threads.deleteInfo(id);
      if (!info) throw new ThreadNotFoundError();
      const chats = [id, ...info.helpers];
      const copies = (await Promise.all(chats.map((chat) => deps.worktrees.view(chat)))).filter((copy) => copy !== null);
      return {
        running: chats.some((chat) => orchestrator.isBusy(chat)) || deps.jobs.store.openFor(id) !== null,
        helpers: info.helpers.length,
        copy: copies.length === 0 ? null : { unsaved: copies.some((copy) => copy.uncommitted > 0 || copy.commits > 0) },
        facts: info.facts,
        routine: info.routine,
      };
    },

    /** Throws ThreadNotFoundError for a chat that is not there or was deleted already. */
    delete(id: string, options: { readonly forgetFacts: boolean }): ChatEssentialsResponses['thread.delete'] {
      const threadIds = threads.markDeleted(id, options);
      if (threadIds.length === 0) throw new ThreadNotFoundError();
      for (const chat of threadIds) {
        stop(chat);
        eraseLater(chat);
      }
      deps.onChanged(id);
      return { threadIds, undoMs: CHAT_UNDO_MS };
    },

    /** Undo: the chat and what went with it are back. Throws ThreadNotFoundError once the erase began. */
    restore(id: string): ThreadSummary {
      const back = erasing.has(id) ? [] : threads.restore(id);
      for (const chat of back) {
        clearTimeout(waiting.get(chat));
        waiting.delete(chat);
      }
      const summary = back.length === 0 ? undefined : threads.summary(id);
      if (!summary) throw new ThreadNotFoundError();
      deps.onChanged(id);
      return summary;
    },

    /** Finishes what the last time the app ran left: every chat deleted then is erased. Never rejects. */
    async purgeAtStart(): Promise<void> {
      await Promise.all(threads.deletedBefore(null).map((id) => eraseNow(id)));
    },
  };
}

export type ChatDelete = ReturnType<typeof createChatDelete>;
