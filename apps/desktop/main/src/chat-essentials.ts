import type { ChatEssentialsChannel, IpcRequest, IpcResponseData, ThreadChangedPayload } from '@majarra/shared';
import {
  exportHtml,
  exportMarkdown,
  ThreadNotFoundError,
  type AttachmentStore,
  type ContextBudgeter,
  type Orchestrator,
  type Redactor,
  type SavedPrompts,
  type SessionSearch,
  type SideQuestions,
  type ThreadContextStore,
  type ThreadStore,
} from '@majarra/core';
import type { createFileFinder } from './attachment-dialog.js';
import type { ChatDelete } from './chat-delete.js';
import type { createChatSaver } from './chat-export.js';

/** Characters of a chat that go along when it is attached to another one, the newest. */
export const ATTACH_CHAT_MAX = 32_000;
const SEARCH_HITS = 20;

export interface ChatEssentialsDeps {
  readonly threads: Pick<ThreadStore, 'rename' | 'pin' | 'archive' | 'get' | 'isLive'>;
  readonly orchestrator: Pick<
    Orchestrator,
    'compact' | 'setPlanMode' | 'planOf' | 'savePlan' | 'approvePlan' | 'dismissPlan' | 'editQueued' | 'queuedMessages'
  >;
  readonly deletes: Pick<ChatDelete, 'info' | 'delete' | 'restore'>;
  readonly search: Pick<SessionSearch, 'searchAll'>;
  readonly context: Pick<ThreadContextStore, 'get'>;
  readonly summaryOf: (threadId: string) => ReturnType<ContextBudgeter['summaryOf']>;
  /** BackgroundQueue.compacting: the chat is being summed up now. */
  readonly compacting: (threadId: string) => boolean;
  readonly sides: Pick<SideQuestions, 'ask' | 'stop' | 'close'>;
  readonly attachments: Pick<AttachmentStore, 'addText'>;
  readonly files: ReturnType<typeof createFileFinder>;
  readonly prompts: Pick<SavedPrompts, 'list' | 'save' | 'remove'>;
  readonly save: ReturnType<typeof createChatSaver>;
  /** A bot's name; null when it is gone. */
  readonly nameOf: (botId: string) => string | null;
  /** The one that knows the vault's values. */
  readonly redactor: Redactor;
  /** Pushes `thread.changed`. What the orchestrator and `deletes` change they push themselves. */
  readonly onChanged: (change: ThreadChangedPayload) => void;
}

/** An answer for each channel of chat essentials. Errors are the stores' own; chat-handlers.ts maps them. */
export type ChatEssentials = {
  readonly [C in ChatEssentialsChannel]: (ask: IpcRequest<C>) => IpcResponseData<C> | Promise<IpcResponseData<C>>;
};

function found<T>(value: T | null): T {
  if (value === null) throw new ThreadNotFoundError();
  return value;
}

export function createChatEssentials(deps: ChatEssentialsDeps): ChatEssentials {
  const { threads, orchestrator, sides, prompts, redactor } = deps;

  /** The chat's row after a change the window's list has to show. */
  const listed = <T>(threadId: string, row: T | null): T => {
    const summary = found(row);
    deps.onChanged({ threadId, what: 'list' });
    return summary;
  };

  /** What was said in a chat, the newest that fits, for a bot in another chat. */
  const wordsOf = (chat: NonNullable<ReturnType<ThreadStore['get']>>): string => {
    const lines: string[] = [];
    let room = ATTACH_CHAT_MAX;
    for (const m of [...chat.messages].reverse()) {
      if ((m.role !== 'user' && m.role !== 'assistant') || m.text.trim() === '') continue;
      const who = m.role === 'user' ? 'Person' : ((m.botId === undefined ? null : deps.nameOf(m.botId)) ?? 'Majarra');
      const line = `${who}: ${redactor.text(m.text)}`;
      if (line.length > room) {
        if (lines.length === 0) lines.push(line.slice(-room));
        break;
      }
      lines.unshift(line);
      room -= line.length + 2;
    }
    return lines.join('\n\n');
  };

  return {
    'thread.rename': ({ threadId, title }) => listed(threadId, threads.rename(threadId, title)),
    'thread.pin': ({ threadId, on }) => listed(threadId, threads.pin(threadId, on)),
    'thread.archive': ({ threadId, on }) => listed(threadId, threads.archive(threadId, on)),
    'thread.deleteInfo': ({ threadId }) => deps.deletes.info(threadId),
    'thread.delete': ({ threadId, forgetFacts }) => deps.deletes.delete(threadId, { forgetFacts }),
    'thread.restore': ({ threadId }) => deps.deletes.restore(threadId),
    'thread.search': ({ query, archived, limit }) => ({ hits: deps.search.searchAll({ query, archived: archived ?? false, limit: limit ?? SEARCH_HITS }) }),
    'thread.export': async ({ threadId, format, steps }) => {
      const chat = found(threads.get(threadId));
      const write = format === 'pdf' ? exportHtml : exportMarkdown;
      const text = write(chat, { steps, redactor, nameOf: deps.nameOf, savedAt: new Date() });
      return { saved: await deps.save({ title: redactor.text(chat.title), format, text }) };
    },
    'thread.context': ({ threadId }) => {
      if (!threads.isLive(threadId)) throw new ThreadNotFoundError();
      const reading = deps.context.get(threadId);
      return {
        engine: reading?.engine ?? null,
        usedTokens: reading?.usedTokens ?? null,
        windowTokens: reading?.windowTokens ?? null,
        compactedAt: reading?.compactedAt ?? null,
        summed: deps.summaryOf(threadId)?.coveredMessages ?? 0,
        compacting: deps.compacting(threadId),
      };
    },
    'thread.compact': ({ threadId }) => ({ status: orchestrator.compact(threadId) }),
    'plan.setMode': ({ threadId, on }) => orchestrator.setPlanMode(threadId, on),
    'plan.get': ({ threadId }) => orchestrator.planOf(threadId),
    'plan.save': ({ threadId, planId, text }) => orchestrator.savePlan({ threadId, planId, text }),
    'plan.approve': ({ threadId, planId, text }) => ({ message: orchestrator.approvePlan({ threadId, planId, text }).message }),
    'plan.dismiss': ({ threadId, planId }) => {
      orchestrator.dismissPlan({ threadId, planId });
      return { on: false };
    },
    'side.ask': ({ threadId, sideId, text }) => sides.ask({ threadId, sideId, text }),
    'side.stop': ({ sideId }) => {
      sides.stop(sideId);
      return { ok: true };
    },
    'side.close': ({ sideId }) => {
      sides.close(sideId);
      return { ok: true };
    },
    'thread.queue.edit': ({ threadId, id, text }) => {
      if (!orchestrator.editQueued(threadId, id, text)) throw new ThreadNotFoundError();
      return { queued: orchestrator.queuedMessages(threadId) };
    },
    'attach.text': ({ name, text }) => ({ files: [deps.attachments.addText(name, text).file], refused: [] }),
    'attach.chat': ({ threadId }) => {
      const chat = found(threads.get(threadId));
      const name = redactor.text(chat.title);
      const text = wordsOf(chat);
      return text === '' ? { files: [], refused: [{ name, reason: 'empty' }] } : { files: [deps.attachments.addText(name, text).file], refused: [] };
    },
    'attach.find': (ask) => deps.files.find(ask),
    'attach.file': (ask) => deps.files.attach(ask),
    'prompt.list': () => ({ prompts: prompts.list() }),
    'prompt.save': (prompt) => ({ prompts: prompts.save(prompt) }),
    'prompt.remove': ({ id }) => ({ prompts: prompts.remove(id) }),
  };
}
