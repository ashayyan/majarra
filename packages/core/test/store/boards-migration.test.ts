import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/store/index.js';
import { AT, brokenLinks, down, everyRow, fullV58, rows, schemaText, up, type Db } from './full-v58.js';

const board = (db: Db, id: string, name: string): void => {
  db.prepare('INSERT INTO board (id, name, name_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, name, name.toLowerCase(), AT, AT);
};
const tile = (db: Db, id: string, over: Record<string, string | number | null> = {}): void => {
  const row = {
    id, board_id: 'a', name: id, name_key: id, kind: 'note', content_json: '{}', view_json: '{}', x: 0, y: 0, w: 6, h: 6,
    changed_by: 'bot', bot_id: 'b1', thread_id: 't2', routine_id: 'u1', content_at: AT, created_at: AT, ...over,
  };
  const names = Object.keys(row);
  db.prepare(`INSERT INTO board_tile (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(row));
};

describe('migration 61: boards', () => {
  it('is registered as version 61', () => {
    expect(MIGRATIONS.find((m) => m.version === 61)?.name).toBe('boards');
  });

  it('keeps every row, and refuses a tile that does not fit', () => {
    const db = fullV58();
    up(db, 60);
    const before = everyRow(db);
    expect(up(db, 61)).toEqual([61]);
    expect(everyRow(db)).toEqual(before);
    board(db, 'a', 'Sales');
    tile(db, 'k1');
    expect(() => tile(db, 'k2', { x: 8 })).toThrow(/CHECK/);
    expect(() => tile(db, 'k2', { kind: 'clock' })).toThrow(/CHECK/);
    expect(() => tile(db, 'k2', { content_json: 'not json' })).toThrow(/CHECK/);
    expect(() => tile(db, 'k2', { name_key: 'k1' })).toThrow(/UNIQUE/);
    expect(() => db.exec(`INSERT INTO board_step (board_id, actor, label, patches_json, at) VALUES ('a', 'ghost', 'Move', '[]', '${AT}')`)).toThrow(/CHECK/);
    expect(brokenLinks(db)).toEqual([]);
    db.close();
  });

  it('a removed board frees its name, and a tile stays when its bot, chat and routine go', () => {
    const db = fullV58();
    up(db, 61);
    board(db, 'a', 'Sales');
    tile(db, 'k1');
    expect(() => board(db, 'b', 'SALES')).toThrow(/UNIQUE/);
    db.exec(`UPDATE board SET deleted_at = '${AT}' WHERE id = 'a'`);
    board(db, 'b', 'SALES');
    db.exec("DELETE FROM routine; DELETE FROM thread WHERE id = 't2'; DELETE FROM bot;");
    expect(rows(db, 'SELECT id, bot_id, thread_id, routine_id FROM board_tile')).toEqual([{ id: 'k1', bot_id: null, thread_id: null, routine_id: null }]);
    db.exec("DELETE FROM board WHERE id = 'a'");
    expect(rows(db, 'SELECT id FROM board_tile')).toEqual([]);
    db.close();
  });

  it('down gives the schema and the rows it had', () => {
    const db = fullV58();
    up(db, 60);
    const schema = schemaText(db);
    const before = everyRow(db);
    up(db, 61);
    board(db, 'a', 'Sales');
    tile(db, 'k1');
    expect(down(db, 60)).toEqual([61]);
    expect(schemaText(db)).toEqual(schema);
    expect(everyRow(db)).toEqual(before);
    expect(up(db, 61)).toEqual([61]);
    db.close();
  });
});
