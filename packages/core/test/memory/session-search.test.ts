/**
 * P8-B1: `session_search` over earlier chats (Hermes' FTS5 session search, no model). The index
 * fills lazily, waits for a reply still being written, keeps to the asking bot's own chats and
 * never returns a chat that read outside content.
 */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_SEARCH_LIMIT, SessionSearch, threadReadOutside } from '../../src/memory/session-search.js';
import { openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let search: SessionSearch;
let n = 0;
const at = (i: number) => new Date(Date.parse('2026-12-01T00:00:00.000Z') + i * 60_000).toISOString();

function thread(id: string, botId: string | null = null, title = id): void {
  db.prepare('INSERT INTO thread (id, title, bot_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, title, botId, at(0), at(0));
}
function run(id: string, threadId: string, status = 'done'): void {
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', ?, ?)").run(id, threadId, status, new Date().toISOString());
}
function message(threadId: string, role: 'user' | 'assistant', text: string, runId: string | null = null): string {
  n += 1;
  const id = `m${String(n)}`;
  db.prepare('INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, threadId, runId, role, text, at(n));
  return id;
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  n = 0;
  search = new SessionSearch(db);
  for (const b of ['bot-a', 'bot-b']) {
    db.prepare("INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES (?, ?, 'a', 'claude', ?, ?)").run(b, b, at(0), at(0));
  }
});
afterEach(() => db.close());

describe('SessionSearch', () => {
  it('returns the top 5 matches, best first, with the chat they came from', () => {
    thread('t1', 'bot-a', 'Invoices');
    for (let i = 0; i < 8; i += 1) message('t1', 'user', `invoice number ${String(i)} for the Dammam office`);
    message('t1', 'user', 'invoice invoice invoice');
    const hits = search.search('invoice', { botId: 'bot-a' });
    expect(SESSION_SEARCH_LIMIT).toBe(5);
    expect(hits).toHaveLength(5);
    expect(hits[0]).toMatchObject({ threadId: 't1', title: 'Invoices', role: 'user', text: 'invoice invoice invoice' });
  });

  it('finds Arabic words with harakat and the article folded away', () => {
    thread('t1', 'bot-a');
    message('t1', 'user', 'نَسِيتُ كَلِمَةَ السِّرِّ للبريد');
    expect(search.search('كلمة البريد', { botId: 'bot-a' })).toHaveLength(1);
  });

  it("keeps to the asking bot's own chats and leaves out the current one", () => {
    thread('t1', 'bot-a');
    thread('t2', 'bot-b');
    thread('t3', 'bot-a');
    thread('t4', null);
    message('t1', 'user', 'quarterly report');
    message('t2', 'user', 'quarterly report');
    message('t3', 'user', 'quarterly report');
    message('t4', 'user', 'quarterly report');
    expect(search.search('quarterly', { botId: 'bot-a', excludeThreadId: 't3' }).map((h) => h.threadId)).toEqual(['t1']);
    expect(search.search('quarterly', { botId: null }).map((h) => h.threadId)).toEqual(['t4']);
  });

  it('never returns a chat that read outside content, and says how many it left out', () => {
    thread('t1', 'bot-a');
    thread('t2', 'bot-a');
    message('t1', 'user', 'flight to Jeddah');
    run('r2', 't2');
    message('t2', 'assistant', 'flight to Jeddah found on the web', 'r2');
    db.prepare("INSERT INTO tool_run (id, run_id, tool, status, created_at, updated_at) VALUES ('tr', 'r2', 'WebFetch', 'done', ?, ?)").run(at(0), at(0));
    expect(threadReadOutside(db, 't2')).toBe(true);
    const result = search.searchWithCount('Jeddah', { botId: 'bot-a' });
    expect(result.hits.map((h) => h.threadId)).toEqual(['t1']);
    expect(result.leftOut).toBe(1);
  });

  it("does not count its own memory tools as outside content", () => {
    thread('t1', 'bot-a');
    run('r1', 't1');
    db.prepare("INSERT INTO tool_run (id, run_id, tool, status, created_at, updated_at) VALUES ('a', 'r1', 'mcp__majarra__session_search', 'done', ?, ?)").run(at(0), at(0));
    db.prepare("INSERT INTO tool_run (id, run_id, tool, status, created_at, updated_at) VALUES ('b', 'r1', 'mcp__majarra__memory', 'done', ?, ?)").run(at(0), at(0));
    expect(threadReadOutside(db, 't1')).toBe(false);
  });

  it('waits for a reply still being written, then indexes it in full', () => {
    thread('t1', 'bot-a');
    run('r1', 't1', 'running');
    const id = message('t1', 'assistant', 'partial', 'r1');
    expect(search.search('partial', { botId: 'bot-a' })).toEqual([]);
    db.prepare("UPDATE message SET text = text || ' answer about tariffs' WHERE id = ?").run(id);
    db.prepare("UPDATE run SET status = 'done' WHERE id = 'r1'").run();
    expect(search.search('tariffs', { botId: 'bot-a' })).toHaveLength(1);
  });

  it('forgets a deleted chat', () => {
    thread('t1', 'bot-a');
    message('t1', 'user', 'secret project falcon');
    expect(search.search('falcon', { botId: 'bot-a' })).toHaveLength(1);
    db.prepare("DELETE FROM thread WHERE id = 't1'").run();
    expect(search.search('falcon', { botId: 'bot-a' })).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM message_fts').get()).toEqual({ n: 0 });
  });

  it('cuts a long message around the first match', () => {
    thread('t1', 'bot-a');
    message('t1', 'user', `${'a '.repeat(400)}needle ${'b '.repeat(400)}`);
    const [hit] = search.search('needle', { botId: 'bot-a' });
    expect(hit?.text.length).toBeLessThanOrEqual(402);
    expect(hit?.text).toContain('needle');
  });

  it('treats query text as words, never as FTS5 syntax', () => {
    thread('t1', 'bot-a');
    message('t1', 'user', 'hello world');
    expect(() => search.search('"hello" OR NEAR(', { botId: 'bot-a' })).not.toThrow();
    expect(search.search('', { botId: 'bot-a' })).toEqual([]);
  });
});
