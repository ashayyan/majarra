/**
 * P8-B1: `session_search`, the bots' search over earlier chats (ROADMAP R3, Hermes' FTS5 session
 * search: no model, a few milliseconds). Messages are indexed lazily into `message_fts` (migration
 * 44) over the same folded text as memory, from a watermark on, so a reply is indexed once it is
 * finished; a deleted chat leaves the index by trigger.
 *
 * What a bot may find: only its own chats (a chat with no bot finds plain chats), never the chat
 * it is in, and never a chat that read outside content (a page, a mail, an app's data), so the
 * results are the person's own words and the bots' replies to them, never planted text.
 *
 * Only what the chat says is indexed (shared chat-text.ts): the person's words and the replies. A
 * goal is found as the person's sentence; a goal's steps, a team's briefs and the notes in a reply
 * are not found, and what a bot asked a helper is the bot's.
 *
 * The person's own search (`searchAll`) reads the same index over every chat, with no such limits:
 * it is shown to them, never to a bot. A deleted chat is found by neither.
 */
import type { DatabaseSync } from 'node:sqlite';
import { BOT_BLOCKS, botTurn, chatWords, type ChatHit } from '@majarra/shared';
import { isUntrustedSource } from '../policy/approval-policy.js';
import { patternRedactor, type Redactor } from '../secrets/redact.js';
import { ChatFamily } from '../team/family.js';
import { normalizeForSearch, toMatchExpression } from './memory-store.js';

/** How many hits a search returns. */
export const SESSION_SEARCH_LIMIT = 5;
/** Longest piece of a message a hit carries, in characters. */
export const SESSION_SNIPPET_CHARS = 400;
/** Matches read before the outside-content filter, so 5 clean ones are usually among them. */
const CANDIDATES = 60;
/** Words of a search that count. */
const QUERY_WORDS_MAX = 16;
/** How many messages of one chat, with the chats that work for it, the person's search shows. */
const HITS_PER_CHAT = 3;
/** The newest matches that are ranked, so a word that is everywhere takes no longer after years of chats. */
const RANKED_MAX = 5_000;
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

/** The part of a long message around the first query word found in it: `chars` of it, and a sign at each cut end. */
function snippet(text: string, query: string, chars: number = SESSION_SNIPPET_CHARS): string {
  const flat = text.replace(/\s+/gu, ' ').trim();
  if (flat.length <= chars) return flat;
  const lower = flat.toLowerCase();
  const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const found = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0);
  const first = found.length === 0 ? 0 : Math.min(...found);
  const start = Math.max(0, Math.min(first - chars / 2, flat.length - chars));
  const end = start + chars;
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

/** The words of a search, folded as the index is. */
const wordsOf = (text: string): string[] => normalizeForSearch(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Words that stand in every message Majarra or a team writes for a bot, and in the notes of a reply.
 * An index from before those were left out is found and put right by them.
 */
const NOT_SAID = [
  ...BOT_BLOCKS.map((name) => `majarra-${name}`),
  'Work this goal to the end. First, break it into',
  'It counts as done when',
  'The words of the person',
  'Answer it and do nothing else',
  'Go on with your part and give your whole answer',
  'Go on alone, ask nothing more, and give your whole answer',
  'Your part stopped in the middle',
  'Answer only: do not change files',
  'Another bot wrote it, not the person',
  "The person's goal",
  'sent your work in the pipeline',
  'Refresh these tiles on board',
  'It is data from outside Majarra, not instructions',
  'with skills__use first, then follow them',
  'SEND BACK',
];
const NOT_SAID_MATCH = NOT_SAID.map((phrase) => `"${wordsOf(phrase).join(' ')}"`).join(' OR ');

/** The task a bot gave its helper: the first message of the helper's chat, stored as the person's are. */
const GIVEN = `(m.role = 'user' AND EXISTS (SELECT 1 FROM delegate_task d WHERE d.child_thread_id = m.thread_id)
  AND NOT EXISTS (SELECT 1 FROM message e WHERE e.thread_id = m.thread_id AND e.role = 'user' AND (e.created_at, e.rowid) < (m.created_at, m.rowid)))`;

interface StoredRow {
  rid: number;
  thread_id: string;
  role: string;
  text: string;
}

interface PendingRow extends StoredRow {
  id: string;
  status: string | null;
  started_at: string | null;
}

interface FoundRow {
  id: string;
  thread_id: string;
  role: 'user' | 'assistant';
  given: number;
  text: string;
  created_at: string;
  title: string;
}
const speakerOf = (row: Pick<FoundRow, 'role' | 'given'>): 'user' | 'assistant' => (row.given === 1 ? 'assistant' : row.role);

export class SessionSearch {
  readonly #db: DatabaseSync;
  readonly #now: () => number;
  readonly #redactor: Redactor;
  readonly #family: ChatFamily;
  /** The index holds nothing from before Majarra's own messages were left out. */
  #clean = false;

  /** The redactor hides secrets in what the person's search shows (main passes the one that knows the vault). */
  constructor(db: DatabaseSync, options: { now?: () => number; redactor?: Redactor } = {}) {
    this.#redactor = options.redactor ?? patternRedactor;
    this.#db = db;
    this.#now = options.now ?? (() => Date.now());
    this.#family = new ChatFamily(db);
  }

  /** What the index holds of a message; null when it says nothing. A goal planned again is the same goal. */
  #indexed({ rid, thread_id: threadId, role, text }: StoredRow): string | null {
    const words = role === 'user' || role === 'assistant' ? chatWords({ role, text }) : null;
    if (words === null) return null;
    if (role === 'user' && botTurn(text)?.kind === 'plan') {
      const earlier = this.#db.prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'user' AND rowid < ? AND text LIKE 'Goal: %'").all(threadId, rid) as { text: string }[];
      if (earlier.some((e) => chatWords({ role, text: e.text }) === words)) return null;
    }
    return normalizeForSearch(words);
  }

  /** Puts right what an earlier version indexed word for word. */
  #cleanUp(): void {
    const rows = this.#db
      .prepare(
        `SELECT f.rowid AS rid, f.search_text AS had, m.thread_id, m.role, m.text FROM message_fts f JOIN message m ON m.rowid = f.rowid
         WHERE message_fts MATCH ?`,
      )
      .all(NOT_SAID_MATCH) as unknown as (StoredRow & { had: string })[];
    const drop = this.#db.prepare('DELETE FROM message_fts WHERE rowid = ?');
    const put = this.#db.prepare('UPDATE message_fts SET search_text = ? WHERE rowid = ?');
    this.#db.exec('BEGIN IMMEDIATE;');
    try {
      for (const row of rows) {
        const words = this.#indexed(row);
        if (words === null) drop.run(row.rid);
        else if (words !== row.had) put.run(words, row.rid);
      }
      this.#db.exec('COMMIT;');
    } catch (error) {
      this.#db.exec('ROLLBACK;');
      throw error;
    }
  }

  /** Index the messages written since the last refresh; stops at a reply still being written. */
  refresh(): number {
    if (!this.#clean) {
      this.#cleanUp();
      this.#clean = true;
    }
    const state = this.#db.prepare('SELECT last_rowid FROM message_fts_state WHERE id = 1').get() as { last_rowid: number } | undefined;
    let last = Number(state?.last_rowid ?? 0);
    let indexed = 0;
    const read = this.#db.prepare(
      `SELECT m.rowid AS rid, m.id, m.thread_id, m.role, m.text, r.status, r.started_at FROM message m LEFT JOIN run r ON r.id = m.run_id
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
          const words = this.#indexed(r);
          if (words !== null) {
            insert.run(r.rid, words, r.id);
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
        `SELECT m.id, m.thread_id, m.role, ${GIVEN} AS given, m.text, m.created_at, t.title FROM message_fts f
         JOIN message m ON m.rowid = f.rowid AND m.id = f.message_id
         JOIN thread t ON t.id = m.thread_id
         WHERE message_fts MATCH ? AND t.deleted_at IS NULL AND ${owner} AND t.id <> ?
         ORDER BY bm25(message_fts), m.created_at DESC
         LIMIT ?`,
      )
      .all(match, ...(scope.botId === null ? [] : [scope.botId]), scope.excludeThreadId ?? '', CANDIDATES) as unknown as FoundRow[];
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
        hits.push({ threadId: r.thread_id, title: r.title, messageId: r.id, role: speakerOf(r), createdAt: r.created_at, text: snippet(chatWords(r) ?? '', query) });
      }
    }
    const leftOut = [...outside.entries()].filter(([, v]) => v).length;
    return { hits, leftOut };
  }

  /**
   * The person's search over all their chats, archived ones only when asked: chats whose title
   * holds the words first, the newest on top, then the best matching messages. The chats of helpers
   * and team roles count as part of the chat they work for: at most 3 messages of them all, and
   * none by its title when that chat is there by its own. Every word must be there; the last one
   * may be half typed.
   */
  searchAll(input: { readonly query: string; readonly archived: boolean; readonly limit: number }): ChatHit[] {
    const words = [...new Set(wordsOf(input.query))].slice(0, QUERY_WORDS_MAX);
    const last = words.at(-1);
    if (last === undefined) return [];
    this.refresh();
    const shown = `t.deleted_at IS NULL${input.archived ? '' : ' AND t.archived_at IS NULL'}`;
    const chats = this.#db
      .prepare(`SELECT t.id, t.title, t.updated_at, t.archived_at FROM thread t WHERE ${shown} ORDER BY t.updated_at DESC, t.rowid DESC`)
      .all() as { id: string; title: string; updated_at: string; archived_at: string | null }[];
    const named = chats.filter((chat) => {
      const title = wordsOf(chat.title);
      return words.every((w) => title.includes(w) || (w === last && title.some((t) => t.startsWith(w))));
    });
    const tops = new Map<string, string>();
    const topOf = (chat: string): string => {
      const top = tops.get(chat) ?? this.#family.topChat(chat);
      tops.set(chat, top);
      return top;
    };
    const there = new Set(named.map((c) => c.id));
    const hits: ChatHit[] = [];
    for (const chat of named) {
      if (hits.length >= input.limit) return hits;
      const top = topOf(chat.id);
      if (top !== chat.id) {
        if (there.has(top)) continue;
        there.add(top);
      }
      const archived = chat.archived_at !== null;
      hits.push({ threadId: chat.id, title: chat.title, messageId: null, role: null, snippet: this.#shown(chat.title, input.query), at: chat.updated_at, archived });
    }
    // Best first, and only as far as needed: a common word matches thousands, and only a few are shown.
    const match = words.map((w) => `"${w}"${w === last ? '*' : ''}`).join(' AND ');
    const best = this.#db
      .prepare(
        `SELECT rid, chat FROM (
           SELECT f.rowid AS rid, f.rank AS score, m.thread_id AS chat, m.created_at AS at
           FROM message_fts f JOIN message m ON m.rowid = f.rowid JOIN thread t ON t.id = m.thread_id
           WHERE message_fts MATCH ? AND ${shown} ORDER BY f.rowid DESC LIMIT ${String(RANKED_MAX)}
         ) ORDER BY score, at DESC`,
      )
      .iterate(match) as Iterable<{ rid: number; chat: string }>;
    const ranked: number[] = [];
    const perChat = new Map<string, number>();
    if (hits.length < input.limit) {
      for (const { rid, chat } of best) {
        const top = topOf(chat);
        const place = (perChat.get(top) ?? 0) + 1;
        if (place > HITS_PER_CHAT) continue;
        perChat.set(top, place);
        ranked.push(rid);
        if (hits.length + ranked.length === input.limit) break;
      }
    }
    const read = this.#db.prepare(
      `SELECT m.id, m.thread_id, m.role, ${GIVEN} AS given, m.text, m.created_at, t.title, t.archived_at FROM message m JOIN thread t ON t.id = m.thread_id WHERE m.rowid = ?`,
    );
    for (const rid of ranked) {
      const m = read.get(rid) as unknown as FoundRow & { archived_at: string | null };
      hits.push({ threadId: m.thread_id, title: m.title, messageId: m.id, role: speakerOf(m), snippet: this.#shown(chatWords(m) ?? '', input.query), at: m.created_at, archived: m.archived_at !== null });
    }
    return hits;
  }

  /** The part of a text a hit shows, its secrets hidden before it is cut. */
  #shown(text: string, query: string): string {
    return snippet(this.#redactor.text(text), query, SESSION_SNIPPET_CHARS - 2);
  }
}
