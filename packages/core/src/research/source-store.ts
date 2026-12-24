import type { DatabaseSync } from 'node:sqlite';
import { RESEARCH_SOURCES_MAX } from '@majarra/shared';

/** A page a chat has read. Its number belongs to the chat and never changes. */
export interface ChatSource {
  readonly n: number;
  readonly url: string;
  readonly title: string;
  readonly site: string;
  readonly readAt: string;
}

/**
 * The pages a chat has read, numbered in the order they were read (migration 64). An answer cites
 * those numbers, so a page nobody opened cannot be cited. Deleting the chat deletes them.
 */
export class SourceStore {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;

  constructor(db: DatabaseSync, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  /** Whether a source can be kept for this id at all: a background job's id is no chat. */
  isChat(threadId: string): boolean {
    return this.#db.prepare('SELECT 1 FROM thread WHERE id = ?').get(threadId) !== undefined;
  }

  list(threadId: string): ChatSource[] {
    return this.#db.prepare('SELECT n, url, title, site, read_at AS readAt FROM chat_source WHERE thread_id = ? ORDER BY n').all(threadId) as unknown as ChatSource[];
  }

  /** Room for one more page, or the page is known already. */
  takes(threadId: string, url: string): boolean {
    const { known, total } = this.#db.prepare('SELECT count(*) AS total, coalesce(sum(url = ?), 0) AS known FROM chat_source WHERE thread_id = ?').get(url, threadId) as { known: number; total: number };
    return known > 0 || total < RESEARCH_SOURCES_MAX;
  }

  /** Notes that the page was read now and gives its number: the one it has, else the next one. */
  add(threadId: string, page: { readonly url: string; readonly title: string }): number {
    const row = this.#db
      .prepare(
        `INSERT INTO chat_source (thread_id, n, url, title, site, read_at)
         VALUES (:thread, (SELECT coalesce(max(n), 0) + 1 FROM chat_source WHERE thread_id = :thread), :url, :title, :site, :at)
         ON CONFLICT (thread_id, url) DO UPDATE SET title = excluded.title, read_at = excluded.read_at
         RETURNING n`,
      )
      .get({ thread: threadId, url: page.url, title: page.title.slice(0, 500), site: new URL(page.url).hostname.replace(/^www\./, '').slice(0, 255), at: this.#now().toISOString() }) as { n: number };
    return row.n;
  }
}
