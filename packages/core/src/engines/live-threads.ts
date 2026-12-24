/** The threads with a turn running on an engine: one turn at a time each (ADR 0001). */
export class LiveThreads {
  readonly #live = new Set<string>();
  #waiting: (() => void)[] = [];

  has(threadId: string): boolean {
    return this.#live.has(threadId);
  }

  add(threadId: string): void {
    this.#live.add(threadId);
  }

  delete(threadId: string): void {
    this.#live.delete(threadId);
    for (const look of this.#waiting.splice(0)) look();
  }

  /** Settles once no turn of the chat, or of a member of its room, is running. */
  async ended(chatId: string): Promise<void> {
    while ([...this.#live].some((id) => isOfChat(id, chatId))) await new Promise<void>((resolve) => this.#waiting.push(resolve));
  }
}

/** An engine's thread is a chat's id, with `:<bot id>` after it for a member of a room. */
const isOfChat = (threadId: string, chatId: string): boolean => threadId === chatId || threadId.startsWith(`${chatId}:`);

/** The chat's own thread id, and those of its room's members among `kept`. */
export function threadsOf(chatId: string, kept: Iterable<string>): string[] {
  return [...new Set([chatId, ...[...kept].filter((id) => isOfChat(id, chatId))])];
}
