import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { MajarraBridge } from '../bridge';
import { readRunEvent } from '../chat/api';
import { researchSources, type Source } from './api';

/** The pages one chat read, shared by every number and every list in it. */
class ChatSources {
  readonly #bridge: MajarraBridge;
  readonly #threadId: string;
  readonly #listeners = new Set<() => void>();
  /** Numbers looked for once more since the last run ended. */
  readonly #sought = new Set<number>();
  #found: ReadonlyMap<number, Source> | null = null;
  #ticket = 0;
  #leave: (() => void) | undefined;

  constructor(bridge: MajarraBridge, threadId: string) {
    this.#bridge = bridge;
    this.#threadId = threadId;
  }

  readonly now = () => this.#found;

  readonly subscribe = (listen: () => void) => {
    if (this.#listeners.size === 0) {
      void this.#read();
      this.#leave = this.#bridge.onRunEvent?.((payload) => {
        const run = readRunEvent(payload);
        if (run?.threadId !== this.#threadId || run.event.type !== 'result') return;
        this.#sought.clear();
        void this.#read();
      });
    }
    this.#listeners.add(listen);
    return () => {
      this.#listeners.delete(listen);
      if (this.#listeners.size === 0) this.#leave?.();
    };
  };

  /** A reply still being written names a page before anything says that it was read. */
  seek(n: number): void {
    if (this.#found === null || this.#found.has(n) || this.#sought.has(n)) return;
    this.#sought.add(n);
    void this.#read();
  }

  async #read(): Promise<void> {
    const ticket = ++this.#ticket;
    const found = await researchSources(this.#bridge, this.#threadId);
    // What is known stays when an answer fails to come.
    if (ticket !== this.#ticket || found === null) return;
    this.#found = found;
    this.#listeners.forEach((listen) => listen());
  }
}

const chats = new WeakMap<MajarraBridge, Map<string, ChatSources>>();

function sourcesOf(bridge: MajarraBridge, threadId: string): ChatSources {
  const known = chats.get(bridge) ?? new Map<string, ChatSources>();
  chats.set(bridge, known);
  const mine = known.get(threadId) ?? new ChatSources(bridge, threadId);
  known.set(threadId, mine);
  return mine;
}

/** The pages this chat read, by number; null until they are known. Looks once more for a number that has none yet. */
export function useSources(bridge: MajarraBridge, threadId: string, wanted: readonly number[]): ReadonlyMap<number, Source> | null {
  const chat = sourcesOf(bridge, threadId);
  const found = useSyncExternalStore(useCallback((listen) => chat.subscribe(listen), [chat]), chat.now);
  const missing = found ? wanted.filter((n) => !found.has(n)).join() : '';
  useEffect(() => {
    if (missing !== '') for (const n of missing.split(',')) chat.seek(Number(n));
  }, [chat, missing]);
  return found;
}
