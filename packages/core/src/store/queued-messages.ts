import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { QUEUE_MAX_PER_THREAD, QUEUE_TEXT_MAX, type QueuedMessageView } from '@majarra/shared';

/**
 * In front of the id of a message that goes out only when the person sends it: the database was put
 * back from a copy, so another Majarra may have sent it. In the id, so it needs no migration.
 */
const HELD = 'held:';

/** Holds every waiting message. Returns how many were not held yet. */
export const holdQueued = (db: DatabaseSync): number =>
  Number(db.prepare('UPDATE queued_message SET id = ? || id WHERE substr(id, 1, ?) <> ?').run(HELD, HELD.length, HELD).changes);

/** Why a message could not join the queue. */
export class QueueError extends Error {
  constructor(readonly code: 'QUEUE_FULL' | 'QUEUE_INVALID' | 'THREAD_NOT_FOUND') {
    super(code);
    this.name = 'QueueError';
  }
}

export interface QueuedMessagesOptions {
  now?: () => Date;
  newId?: () => string;
}

/**
 * P7-B1 (part one): the person's messages waiting behind a live run (table queued_message, v40),
 * oldest first. Only the person adds to it; the orchestrator takes the oldest when a run ends done.
 */
export class QueuedMessages {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  readonly #newId: () => string;

  constructor(db: DatabaseSync, options: QueuedMessagesOptions = {}) {
    this.#db = db;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? (() => randomUUID());
  }

  /** A deleted chat has none: its messages wait for an undo and never go out. */
  list(threadId: string): QueuedMessageView[] {
    const rows = this.#db
      .prepare(
        `SELECT q.id, q.text, q.created_at FROM queued_message q JOIN thread t ON t.id = q.thread_id
         WHERE q.thread_id = ? AND t.deleted_at IS NULL ORDER BY q.created_at, q.rowid`,
      )
      .all(threadId) as { id: string; text: string; created_at: string }[];
    return rows.map((r) => ({ id: r.id, text: r.text, createdAt: r.created_at, ...(r.id.startsWith(HELD) && { held: true as const }) }));
  }

  /** Adds the text at the end. Throws QUEUE_INVALID, QUEUE_FULL or THREAD_NOT_FOUND. */
  add(threadId: string, text: string): QueuedMessageView {
    if (text.trim() === '' || text.length > QUEUE_TEXT_MAX) throw new QueueError('QUEUE_INVALID');
    if (this.#db.prepare('SELECT 1 FROM thread WHERE id = ? AND deleted_at IS NULL').get(threadId) === undefined) throw new QueueError('THREAD_NOT_FOUND');
    const { n } = this.#db.prepare('SELECT COUNT(*) AS n FROM queued_message WHERE thread_id = ?').get(threadId) as { n: number };
    if (n >= QUEUE_MAX_PER_THREAD) throw new QueueError('QUEUE_FULL');
    const row = { id: this.#newId(), text, createdAt: this.#now().toISOString() };
    this.#db
      .prepare('INSERT INTO queued_message (id, thread_id, text, created_at) VALUES (?, ?, ?, ?)')
      .run(row.id, threadId, row.text, row.createdAt);
    return row;
  }

  /** The person's new words for a waiting message. False when it was sent or removed. Throws QUEUE_INVALID. */
  edit(threadId: string, id: string, text: string): boolean {
    if (text.trim() === '' || text.length > QUEUE_TEXT_MAX) throw new QueueError('QUEUE_INVALID');
    return this.#db.prepare('UPDATE queued_message SET text = ? WHERE thread_id = ? AND id = ?').run(text, threadId, id).changes > 0;
  }

  /** The oldest message that may go out by itself, or null. */
  nextUp(threadId: string): QueuedMessageView | null {
    return this.list(threadId).find((m) => m.held !== true) ?? null;
  }

  /** The oldest waiting message, held or not, or null. */
  oldest(threadId: string): QueuedMessageView | null {
    return this.list(threadId)[0] ?? null;
  }

  /** False when the thread has no such message (already sent or removed). */
  remove(threadId: string, id: string): boolean {
    return this.#db.prepare('DELETE FROM queued_message WHERE thread_id = ? AND id = ?').run(threadId, id).changes > 0;
  }
}
