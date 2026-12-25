import { RESEARCH_NOTE, ResearchTools, SearchApi, SourceStore } from '@majarra/core';
import type { IpcRequest, ModelToolsResponses } from '@majarra/shared';
import type { DatabaseSync } from 'node:sqlite';
import type { ApiProviderVault } from './api-providers.js';
import { SecretUnavailableError } from './ipc-router.js';

/**
 * Web research, main's side: the person's Brave Search key, and what they typed in each chat. The
 * key goes from the clipboard to the vault when they press Paste; the window hears only whether
 * there is one.
 */

export const RESEARCH_KEY_LABEL = 'research.brave.key';
const CHATS_MAX = 200;
const TEXTS_MAX = 50;

/**
 * The person's own words in each chat, for the links in them: research opens such a link without
 * asking. Only what they typed is noted here, never the message as it is stored, which can hold a
 * file's text or another bot's. In memory: after a restart they give a link again.
 */
export class PersonWords {
  readonly #chats = new Map<string, string[]>();

  note(threadId: string, text: string): void {
    const texts = [...(this.#chats.get(threadId) ?? []), text].slice(-TEXTS_MAX);
    this.#chats.delete(threadId);
    this.#chats.set(threadId, texts);
    for (const oldest of this.#chats.keys()) {
      if (this.#chats.size <= CHATS_MAX) break;
      this.#chats.delete(oldest);
    }
  }

  of(threadId: string): readonly string[] {
    return this.#chats.get(threadId) ?? [];
  }
}

export interface ResearchDeps {
  readonly db: DatabaseSync;
  /** Null while the vault cannot open: there is no key then. */
  readonly vault: () => ApiProviderVault | null;
  readonly readClipboard: () => Promise<string> | string;
  readonly clearClipboard: () => void;
  readonly words: PersonWords;
  readonly log: (entry: { event: string; code?: string }) => void;
  readonly audit: (kind: 'secret_put' | 'secret_delete', summary: string) => void;
  readonly api?: SearchApi;
}

export interface ResearchForIpc {
  status(): ModelToolsResponses['research.status'];
  pasteKey(): Promise<ModelToolsResponses['research.pasteKey']>;
  removeKey(): ModelToolsResponses['research.removeKey'];
  sources(ask: IpcRequest<'research.sources'>): ModelToolsResponses['research.sources'];
}

export interface Research extends ResearchForIpc {
  readonly tools: ResearchTools;
  readonly note: string;
}

export function createResearch({ db, vault, readClipboard, clearClipboard, words, log, audit, api = new SearchApi() }: ResearchDeps): Research {
  const sources = new SourceStore(db);
  const key = (): string | null => {
    try {
      return vault()?.get(RESEARCH_KEY_LABEL) ?? null;
    } catch {
      return null;
    }
  };
  return {
    tools: new ResearchTools({ api, key: () => Promise.resolve(key()), sources, personWords: (threadId) => words.of(threadId) }),
    note: RESEARCH_NOTE,
    status: () => ({ key: key() !== null }),
    async pasteKey() {
      const open = vault();
      if (!open) throw new SecretUnavailableError();
      const text = (await Promise.resolve().then(readClipboard).catch(() => '')).trim();
      if (text === '') return { ok: false, problem: 'empty' };
      // The text is never kept, logged or sent anywhere unless it has the shape of a key.
      if (!SearchApi.isKey(text)) return { ok: false, problem: 'shape' };
      const said = await api.check(text);
      log({ event: 'research-key-checked', code: said });
      if (said !== 'ok') return { ok: false, problem: said };
      await open.put(RESEARCH_KEY_LABEL, text);
      try {
        clearClipboard();
      } catch {
        // The key is saved either way.
      }
      audit('secret_put', 'Brave Search key');
      return { ok: true };
    },
    removeKey() {
      if (vault()?.delete(RESEARCH_KEY_LABEL)) audit('secret_delete', 'Brave Search key');
      return { key: false };
    },
    sources: ({ threadId }) => ({ sources: sources.list(threadId) }),
  };
}
