import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/store/index.js';
import { AT, brokenLinks, down, everyRow, fullV58, rows, schemaText, up, type Db } from './full-v58.js';

const item = (db: Db, seq: number, over: Record<string, string | number | null> = {}): void => {
  const row = { seq, id: `i${String(seq)}`, kind: 'sheet', title: 'Budget', name: 'budget.xlsx', source: 'file', ref: `C:/work/${String(seq)}.xlsx`, bot_id: 'b1', thread_id: 't2', created_at: AT, updated_at: AT, ...over };
  const names = Object.keys(row);
  db.prepare(`INSERT INTO library_item (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(row));
  db.prepare('INSERT INTO library_fts (rowid, title, name, body) VALUES (?, ?, ?, ?)').run(seq, 'Budget', 'budget.xlsx', 'rent and food');
};
const found = (db: Db): unknown[] => rows(db, "SELECT rowid AS seq FROM library_fts WHERE library_fts MATCH 'rent' ORDER BY rowid");

describe('migration 62: library and sheets', () => {
  it('is registered as version 62', () => {
    expect(MIGRATIONS.find((m) => m.version === 62)?.name).toBe('library-and-sheets');
  });

  it('keeps every row, and refuses one bad row in each table', () => {
    const db = fullV58();
    up(db, 61);
    const before = everyRow(db);
    expect(up(db, 62)).toEqual([62]);
    expect(everyRow(db)).toEqual(before);
    expect(() => item(db, 1, { source: 'mail' })).toThrow(/CHECK/);
    expect(() => item(db, 1, { file_hash: 'short' })).toThrow(/CHECK/);
    item(db, 1);
    expect(() => item(db, 2, { ref: 'C:/work/1.xlsx' })).toThrow(/UNIQUE/);
    expect(() => db.exec(`INSERT INTO library_folder (id, name, path, added_at) VALUES ('f', '', 'C:/a', '${AT}')`)).toThrow(/CHECK/);
    expect(() => db.exec(`INSERT INTO sheet_draft (path_key, path, base_hash, ops_json, updated_at) VALUES ('k', 'C:/a', 'short', '[]', '${AT}')`)).toThrow(/CHECK/);
    expect(brokenLinks(db)).toEqual([]);
    db.close();
  });

  it('a deleted item leaves the search, and an item outlives its bot and chat', () => {
    const db = fullV58();
    up(db, 62);
    item(db, 1);
    item(db, 2);
    expect(found(db)).toEqual([{ seq: 1 }, { seq: 2 }]);
    db.exec("DELETE FROM library_item WHERE seq = 1; DELETE FROM thread WHERE id = 't2'; DELETE FROM bot;");
    expect(found(db)).toEqual([{ seq: 2 }]);
    expect(rows(db, 'SELECT id, bot_id, thread_id FROM library_item')).toEqual([{ id: 'i2', bot_id: null, thread_id: null }]);
    db.close();
  });

  it('down gives the schema and the rows it had', () => {
    const db = fullV58();
    up(db, 61);
    const schema = schemaText(db);
    const before = everyRow(db);
    up(db, 62);
    item(db, 1);
    expect(down(db, 61)).toEqual([62]);
    expect(schemaText(db)).toEqual(schema);
    expect(everyRow(db)).toEqual(before);
    expect(up(db, 62)).toEqual([62]);
    db.close();
  });
});
