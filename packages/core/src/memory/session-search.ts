/**
 * P8-B1: `session_search`, the bots' search over earlier chats (ROADMAP R3, Hermes' FTS5 session
 * search: no model, a few milliseconds). Messages are indexed lazily into `message_fts` (migration
 * 43) over the same folded text as memory, from a watermark on, so a reply is indexed once it is
 * finished; a deleted chat leaves the index by trigger.
 *
 * What a bot may find: only its own chats (a chat with no bot finds plain chats), never the chat
 * it is in, and never a chat that read outside content (a page, a mail, an app's data), so the
 * results are the person's own words and the bots' replies to them, never planted text.
 */
import type { DatabaseSync } from 'node:sqlite';
import { isUntrustedSource } from '../policy/approval-policy.js';
import { normalizeForSearch, toMatchExpression } from './memory-store.js';

/** How many hits a search returns. */
export const SESSION_SEARCH_LIMIT = 5;
/** Longest piece of a message a hit carries, in characters. */
export const SESSION_SNIPPET_CHARS = 400;
/** Matches read before the outside-content filter, so 5 clean ones are usually among them. */
const CANDIDATES = 60;
/** Messages indexed per batch; refresh keeps going until it is caught up. */
const BATCH = 500;
/** A run still "running" after this long is a leftover from a crash: index its text as it is. */
const STALE_RUN_MS = 6 * 3_600_000;

/** Majarra's own memory tools: their output is the person's memory or clean chats, not outside content. */
export const OWN_MEMORY_TOOLS: ReadonlySet<string> = new Set(['mcp__majarra__memory', 'mcp__majarra__session_search']);

/**
 * Whether the chat read outside content, as threadTaintedIn says, except that a call to our own
 * memory tools does not count (every MCP call taints a thread for approvals; that stays as is).
 */
export function threadReadOutside(db: DatabaseSync, threadId: string): boolean {
  const marked = db.prepare('SELECT untrusted_at FROM thread WHERE id = ?').get(threadId) as { untrusted_at: string | null } | undefined;
  if (marked?.untrusted_at != null) return true;
  const rows = db
    .prepare(
      `SELECT DISTINCT tr.tool AS tool FROM tool_run tr JOIN run r ON r.id = tr.run_id
       WHERE r.thread_id = ? AND tr.status != 'denied'`,
    )
    .all(threadId) as { tool: string }[];
  return rows.some((r) => !OWN_MEMORY_TOOLS.has(r.tool) && isUntrustedSource(r.tool));
}

export interface SessionHit {
  readonly threadId: string;
  readonly title: string;
  readonly messageId: string;
  readonly role: 'user' | 'assistant';
  readonly createdAt: string;
  /** The message, or the part of it around the first match. */
  readonly text: string;
}

export interface SessionSearchScope {
  /** The asking bot; null for a chat with no bot. */
  readonly botId: string | null;
  /** The chat asking: never searched. */
  readonly excludeThreadId?: string;
  readonly limit?: number;
}

/** The part of a long message around the first query word found in it. */
function snippet(text: string, query: string): string {
  const flat = text.replace(/\s+/gu, ' ').trim();
  if (flat.length <= SESSION_SNIPPET_CHARS) return flat;
  const lower = flat.toLowerCase();
  const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const found = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0);
  const first = found.length === 0 ? 0 : Math.min(...found);
  const start = Math.max(0, Math.min(first - SESSION_SNIPPET_CHARS / 2, flat.length - SESSION_SNIPPET_CHARS));
  const end = start + SESSION_SNIPPET_CHARS;
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

interface PendingRow {
  rid: number;
  id: string;
  role: string;
  text: string;
  status: string | null;
  started_at: string | null;
}

export class SessionSearch {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  constructor(db: DatabaseSync, options: { now?: () => number } = {}) {
    this.#db = db;
    this.#now = options.now ?? (() => Date.now());
  }

  /** Index the messages written since the last refresh; stops at a reply still being written. */
  refresh(): number {
    const state = this.#db.prepare('SELECT last_rowid FROM message_fts_state WHERE id = 1').get() as { last_rowid: number } | undefined;
    let last = Number(state?.last_rowid ?? 0);
    let indexed = 0;
    const read = this.#db.prepare(
      `SELECT m.rowid AS rid, m.id, m.role, m.text, r.status, r.started_at FROM message m LEFT JOIN run r ON r.id = m.run_id
       WHERE m.rowid > ? ORDER BY m.rowid LIMIT ?`,
    );
    const insert = this.#db.prepare('INSERT INTO message_fts (rowid, search_text, message_id) VALUES (?, ?, ?)');
    const mark = this.#db.prepare('UPDATE message_fts_state SET last_rowid = ? WHERE id = 1');
    for (;;) {
      const rows = read.all(last, BATCH) as unknown as PendingRow[];
      if (rows.length === 0) break;
      let blocked = false;
      this.#db.exec('BEGIN IMMEDIATE;');
      try {
        for (const r of rows) {
          const writing = r.status === 'queued' || r.status === 'running';
          if (writing && r.started_at !== null && this.#now() - Date.parse(r.started_at) < STALE_RUN_MS) {
            blocked = true;
            break;
          }
          if ((r.role === 'user' || r.role === 'assistant') && r.text.trim() !== '') {
            insert.run(r.rid, normalizeForSearch(r.text), r.id);
            indexed += 1;
          }
          last = r.rid;
        }
        mark.run(last);
        this.#db.exec('COMMIT;');
      } catch (error) {
        this.#db.exec('ROLLBACK;');
        throw error;
      }
      if (blocked || rows.length < BATCH) break;
    }
    return indexed;
  }

  /** The best matches, at most 5 by default. */
  search(query: string, scope: SessionSearchScope): SessionHit[] {
    return this.searchWithCount(query, scope).hits;
  }

  /** The best matches, and how many matching chats were left out for having read outside content. */
  searchWithCount(query: string, scope: SessionSearchScope): { hits: SessionHit[]; leftOut: number } {
    const match = toMatchExpression(query);
    if (match === null) return { hits: [], leftOut: 0 };
    this.refresh();
    const limit = Math.min(Math.max(Math.trunc(scope.limit ?? SESSION_SEARCH_LIMIT), 1), SESSION_SEARCH_LIMIT);
    const owner = scope.botId === null ? 't.bot_id IS NULL AND t.room_id IS NULL' : 't.bot_id = ?';
    const rows = this.#db
      .prepare(
        `SELECT m.id, m.thread_id, m.role, m.text, m.created_at, t.title FROM message_fts f
         JOIN message m ON m.rowid = f.rowid AND m.id = f.message_id
         JOIN thread t ON t.id = m.thread_id
         WHERE message_fts MATCH ? AND ${owner} AND t.id <> ?
         ORDER BY bm25(message_fts), m.created_at DESC
         LIMIT ?`,
      )
      .all(match, ...(scope.botId === null ? [] : [scope.botId]), scope.excludeThreadId ?? '', CANDIDATES) as {
      id: string;
      thread_id: string;
      role: 'user' | 'assistant';
      text: string;
      created_at: string;
      title: string;
    }[];
    const outside = new Map<string, boolean>();
    const isOutside = (threadId: string): boolean => {
      let v = outside.get(threadId);
      if (v === undefined) {
        try {
          v = threadReadOutside(this.#db, threadId);
        } catch {
          v = true;
        }
        outside.set(threadId, v);
      }
      return v;
    };
    const hits: SessionHit[] = [];
    for (const r of rows) {
      if (isOutside(r.thread_id)) continue;
      if (hits.length < limit) {
        hits.push({ threadId: r.thread_id, title: r.title, messageId: r.id, role: r.role, createdAt: r.created_at, text: snippet(r.text, query) });
      }
    }
    const leftOut = [...outside.entries()].filter(([, v]) => v).length;
    return { hits, leftOut };
  }
}
