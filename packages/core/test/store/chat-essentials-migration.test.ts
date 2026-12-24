import { describe, expect, it } from 'vitest';
import { SessionSearch } from '../../src/memory/session-search.js';
import { MIGRATIONS } from '../../src/store/index.js';
import { AT, brokenLinks, down, everyRow, fullV58, rows, schemaText, up, type Db } from './full-v58.js';

const plan = (db: Db, id: string, status = 'draft'): void => {
  db.prepare('INSERT INTO thread_plan (id, thread_id, run_id, text, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, 't1', 'r1', 'First this', status, AT);
};

describe('migration 63: chat essentials', () => {
  it('is registered as version 63', () => {
    expect(MIGRATIONS.find((m) => m.version === 63)?.name).toBe('chat-essentials');
  });

  it('keeps every row; no chat is pinned, archived, deleted or in plan mode', () => {
    const db = fullV58();
    up(db, 62);
    const before = everyRow(db);
    expect(up(db, 63)).toEqual([63]);
    const added = { pinned_at: null, archived_at: null, deleted_at: null, delete_facts: 0, titled_by_person: 0, plan_mode: 0, compact_next: 0, forked_from_thread_id: null, forked_from_message_id: null };
    expect(everyRow(db)).toEqual({ ...before, thread: before.thread?.map((t) => ({ ...(t as object), ...added })) });
    expect(brokenLinks(db)).toEqual([]);
    db.close();
  });

  it('refuses one bad row in each check, and a second draft plan in a chat', () => {
    const db = fullV58();
    up(db, 63);
    expect(() => db.exec('UPDATE thread SET plan_mode = 2')).toThrow(/CHECK/);
    expect(() => db.exec(`INSERT INTO thread_context (thread_id, engine, window_tokens, updated_at) VALUES ('t1', 'claude', 0, '${AT}')`)).toThrow(/CHECK/);
    expect(() => db.exec(`INSERT INTO saved_prompt (id, name, text, created_at) VALUES ('p', '', 'x', '${AT}')`)).toThrow(/CHECK/);
    expect(() => plan(db, 'n0', 'maybe')).toThrow(/CHECK/);
    plan(db, 'n1');
    plan(db, 'n2', 'approved');
    expect(() => plan(db, 'n3')).toThrow(/UNIQUE/);
    db.close();
  });

  it('a fork keeps where it came from after that chat is erased', () => {
    const db = fullV58();
    up(db, 63);
    db.exec("UPDATE thread SET forked_from_thread_id = 't1', forked_from_message_id = 'g1' WHERE id = 't2'; DELETE FROM thread WHERE id = 't1';");
    expect(rows(db, 'SELECT id, forked_from_thread_id FROM thread')).toEqual([{ id: 't2', forked_from_thread_id: 't1' }]);
    db.close();
  });

  it('a message that takes the place of an erased one is still found', () => {
    const db = fullV58();
    up(db, 63);
    const search = new SessionSearch(db);
    search.refresh();
    expect(rows(db, 'SELECT last_rowid FROM message_fts_state')).toEqual([{ last_rowid: 2 }]);
    db.exec('DELETE FROM message');
    expect(rows(db, 'SELECT last_rowid FROM message_fts_state')).toEqual([{ last_rowid: 0 }]);
    db.exec(`INSERT INTO message (id, thread_id, role, text, created_at) VALUES ('g3', 't2', 'user', 'Pomegranate', '${AT}')`);
    search.refresh();
    expect(rows(db, "SELECT message_id FROM message_fts WHERE message_fts MATCH 'pomegranate'")).toEqual([{ message_id: 'g3' }]);
    db.close();
  });

  it('down gives the schema and the rows it had', () => {
    const db = fullV58();
    up(db, 62);
    const schema = schemaText(db);
    const before = everyRow(db);
    up(db, 63);
    plan(db, 'n1');
    db.exec(`UPDATE thread SET pinned_at = '${AT}'`);
    expect(down(db, 62)).toEqual([63]);
    expect(schemaText(db)).toEqual(schema);
    expect(everyRow(db)).toEqual(before);
    expect(up(db, 63)).toEqual([63]);
    db.close();
  });
});
