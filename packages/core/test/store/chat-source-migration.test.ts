import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/store/index.js';
import { AT, brokenLinks, count, down, everyRow, fullV58, schemaText, up, type Db } from './full-v58.js';

const source = (db: Db, n: number, url: string): void => {
  db.prepare('INSERT INTO chat_source (thread_id, n, url, title, site, read_at) VALUES (?, ?, ?, ?, ?, ?)').run('t2', n, url, 'A page', 'example.com', AT);
};

describe('migration 64: chat sources', () => {
  it('is registered as version 64', () => {
    expect(MIGRATIONS.find((m) => m.version === 64)?.name).toBe('chat-source');
  });

  it('keeps every row, refuses a source with no number or the same page twice, and goes with its chat', () => {
    const db = fullV58();
    up(db, 63);
    const before = everyRow(db);
    expect(up(db, 64)).toEqual([64]);
    expect(everyRow(db)).toEqual(before);
    source(db, 1, 'https://example.com/a');
    expect(() => source(db, 0, 'https://example.com/b')).toThrow(/CHECK/);
    expect(() => source(db, 2, 'https://example.com/a')).toThrow(/UNIQUE/);
    db.exec("DELETE FROM thread WHERE id = 't2'");
    expect(count(db, 'chat_source')).toBe(0);
    expect(brokenLinks(db)).toEqual([]);
    db.close();
  });

  it('down gives the schema it had, and all six go down to 58 and up again', () => {
    const db = fullV58();
    const old = schemaText(db);
    up(db, 63);
    const schema = schemaText(db);
    up(db, 64);
    const newest = schemaText(db);
    source(db, 1, 'https://example.com/a');
    expect(down(db, 63)).toEqual([64]);
    expect(schemaText(db)).toEqual(schema);
    expect(down(db, 58)).toEqual([63, 62, 61, 60, 59]);
    expect(schemaText(db)).toEqual(old);
    expect(up(db, 64)).toEqual([59, 60, 61, 62, 63, 64]);
    expect(schemaText(db)).toEqual(newest);
    expect(brokenLinks(db)).toEqual([]);
    db.close();
  });
});
