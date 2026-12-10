import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { MessageRole, ThreadDetail, ThreadMessage, ThreadSummary } from '@majarra/shared';

export class ThreadNotFoundError extends Error {
  constructor() {
    super('Thread not found');
    this.name = 'ThreadNotFoundError';
  }
}

export interface ThreadStoreOptions {
  now?: () => Date;
  newId?: () => string;
}

interface ThreadRow {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  thread_id: string;
  role: MessageRole;
  text: string;
  created_at: string;
}

const toSummary = (r: ThreadRow): ThreadSummary => ({
  id: r.id,
  title: r.title,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toMessage = (r: MessageRow): ThreadMessage => ({
  id: r.id,
  threadId: r.thread_id,
  role: r.role,
  text: r.text,
  createdAt: r.created_at,
});

/**
 * Threads and their messages in the local database. Input is assumed validated by the
 * IPC schemas; every query is parameterized.
 */
export class ThreadStore {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly db: DatabaseSync,
    options: ThreadStoreOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? (() => randomUUID());
  }

  create(input: { title: string }): ThreadSummary {
    const at = this.now().toISOString();
    const row: ThreadRow = { id: this.newId(), title: input.title, created_at: at, updated_at: at };
    this.db
      .prepare('INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(row.id, row.title, row.created_at, row.updated_at);
    return toSummary(row);
  }

  list(): ThreadSummary[] {
    const rows = this.db
      .prepare('SELECT id, title, created_at, updated_at FROM thread ORDER BY updated_at DESC, rowid DESC')
      .all() as unknown as ThreadRow[];
    return rows.map(toSummary);
  }

  get(id: string): ThreadDetail | null {
    const row = this.db
      .prepare('SELECT id, title, created_at, updated_at FROM thread WHERE id = ?')
      .get(id) as unknown as ThreadRow | undefined;
    if (!row) return null;
    const messages = this.db
      .prepare(
        'SELECT id, thread_id, role, text, created_at FROM message WHERE thread_id = ? ORDER BY created_at, rowid',
      )
      .all(id) as unknown as MessageRow[];
    return { ...toSummary(row), messages: messages.map(toMessage) };
  }

  /** Append a user message and mark the thread active. Unknown thread: nothing is written. */
  send(input: { threadId: string; text: string }): ThreadMessage {
    const row: MessageRow = {
      id: this.newId(),
      thread_id: input.threadId,
      role: 'user',
      text: input.text,
      created_at: this.now().toISOString(),
    };
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const touched = this.db
        .prepare('UPDATE thread SET updated_at = ? WHERE id = ?')
        .run(row.created_at, row.thread_id);
      if (Number(touched.changes) === 0) throw new ThreadNotFoundError();
      this.db
        .prepare('INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(row.id, row.thread_id, row.role, row.text, row.created_at);
      this.db.exec('COMMIT;');
    } catch (error) {
      this.db.exec('ROLLBACK;');
      throw error;
    }
    return toMessage(row);
  }
}
