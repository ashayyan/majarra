import type { ServedTools } from '../browser/browser-tools.js';

/**
 * Which connected apps each chat may use (the composer's "+" menu, 2026-12-19). Every app the
 * person connected is on for every chat unless that chat turned it off; the choice lives in memory
 * for this run of the app and a new chat starts with everything on. Only the person sets it.
 */
export class ChatToolChoices {
  readonly #off = new Map<string, ReadonlySet<string>>();
  readonly #max: number;

  constructor(options: { maxChats?: number } = {}) {
    this.#max = options.maxChats ?? 500;
  }

  /** The ids this chat turned off. */
  off(threadId: string): ReadonlySet<string> {
    return this.#off.get(threadId) ?? new Set();
  }

  /** Replace this chat's list. An empty list forgets the chat. */
  set(threadId: string, ids: readonly string[]): void {
    this.#off.delete(threadId);
    if (ids.length === 0) return;
    while (this.#off.size >= this.#max) {
      const oldest = this.#off.keys().next().value;
      if (oldest === undefined) break;
      this.#off.delete(oldest);
    }
    this.#off.set(threadId, new Set(ids));
  }
}

/**
 * The connected apps' tools as one chat may use them: a tool of an app this chat turned off is not
 * listed for it, and a call to one is refused with a plain reason. A call with no chat (a routine,
 * a check) sees every app. `connectionOf` names the app an offered tool belongs to.
 */
export function withChatToolChoices(apps: ServedTools, choices: ChatToolChoices, connectionOf: (name: string) => string | null): ServedTools {
  const blocked = (name: string, threadId: string | undefined): boolean => {
    if (threadId === undefined) return false;
    const off = choices.off(threadId);
    if (off.size === 0) return false;
    const id = connectionOf(name);
    return id !== null && off.has(id);
  };
  return {
    async list(context) {
      const all = await apps.list(context);
      return all.filter((tool) => !blocked(tool.name, context?.threadId));
    },
    async call(name, args, signal, context) {
      if (blocked(name, context?.threadId)) return { text: 'The person turned this app off for this chat.', isError: true };
      return apps.call(name, args, signal, context);
    },
  };
}
