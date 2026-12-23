/**
 * Which files each chat has read, and how they looked then. A file that already exists is only
 * written over when the model has read it in this chat and nothing changed it since, so it never
 * wipes out words it has not seen. In memory only: after a restart the model reads again.
 */

const CHATS_MAX = 200;
const FILES_MAX = 1_000;

/** What a file looked like. Part of node's own Stats. */
export interface FileLook {
  readonly size: number;
  readonly mtimeMs: number;
}

export class SeenFiles {
  readonly #chats = new Map<string, Map<string, FileLook>>();

  /** The chat now knows the file at `real` as it looks here. */
  mark(threadId: string, real: string, look: FileLook): void {
    const files = this.#chats.get(threadId) ?? new Map<string, FileLook>();
    // Deleted and set again, so the oldest entries are the ones not used for the longest time.
    this.#chats.delete(threadId);
    this.#chats.set(threadId, files);
    files.delete(real);
    files.set(real, { size: look.size, mtimeMs: look.mtimeMs });
    for (const [map, max] of [
      [this.#chats, CHATS_MAX],
      [files, FILES_MAX],
    ] as const) {
      const oldest = map.keys().next();
      if (map.size > max && oldest.done !== true) map.delete(oldest.value);
    }
  }

  check(threadId: string, real: string, look: FileLook): 'same' | 'changed' | 'never' {
    const seen = this.#chats.get(threadId)?.get(real);
    if (seen === undefined) return 'never';
    return seen.size === look.size && seen.mtimeMs === look.mtimeMs ? 'same' : 'changed';
  }
}
