import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/store/index.js';
import { AT, brokenLinks, count, down, everyRow, fullV58, rows, schemaText, up, type Db } from './full-v58.js';

const session = (db: Db, id: string, over: Record<string, string | number | null> = {}): void => {
  const row = {
    id, scope_kind: 'chat', thread_id: 't2', bot_id: null, job_id: null, target_kind: 'pc', machine_id: null, started_at: AT, ends_at: AT,
    until_job_end: 0, cap: 10, currency: 'USD', status: 'on', ended: null, heartbeat_at: AT, boot_id: 'boot', app_version: '1.0.0', seal: 'a'.repeat(64), ...over,
  };
  const names = Object.keys(row);
  db.prepare(`INSERT INTO god_session (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(row));
};
const entry = (db: Db, id: string, over: Record<string, string | null> = {}): void => {
  const row = { id, session_id: 's1', at: AT, kind: 'done', thread_id: 't2', text: 'Wrote a file', parked: null, ...over };
  const names = Object.keys(row);
  db.prepare(`INSERT INTO god_entry (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(row));
};

describe('migration 59: God mode sessions', () => {
  it('is registered as version 59', () => {
    expect(MIGRATIONS.find((m) => m.version === 59)?.name).toBe('god-mode-sessions');
  });

  it('keeps every row, and a step waits for none', () => {
    const db = fullV58();
    const before = everyRow(db);
    expect(up(db, 59)).toEqual([59]);
    expect(everyRow(db)).toEqual({ ...before, goal_item: [{ ...(before.goal_item?.[0] as object), after_json: '[]', parked_json: null, answer: null }] });
    expect(brokenLinks(db)).toEqual([]);
    db.close();
  });

  it('refuses a session or an entry that says two things at once', () => {
    const db = fullV58();
    up(db, 59);
    session(db, 's1');
    expect(() => session(db, 's2', { bot_id: 'b1' })).toThrow(/CHECK/);
    expect(() => session(db, 's2', { target_kind: 'machine' })).toThrow(/CHECK/);
    expect(() => session(db, 's2', { status: 'ended' })).toThrow(/CHECK/);
    expect(() => session(db, 's2', { seal: 'short' })).toThrow(/CHECK/);
    entry(db, 'e1');
    entry(db, 'e2', { kind: 'parked', parked: 'login' });
    expect(() => entry(db, 'e3', { kind: 'parked' })).toThrow(/CHECK/);
    expect(() => entry(db, 'e3', { parked: 'login' })).toThrow(/CHECK/);
    expect(() => entry(db, 'e3', { kind: 'boasted' })).toThrow(/CHECK/);
    db.close();
  });

  it('a session goes with its chat; a bot session keeps an entry whose chat is gone', () => {
    const db = fullV58();
    up(db, 59);
    session(db, 's1', { scope_kind: 'bot', bot_id: 'b1', thread_id: null });
    session(db, 's2');
    entry(db, 'e1');
    db.exec("DELETE FROM thread WHERE id = 't2'");
    expect(rows(db, 'SELECT id FROM god_session')).toEqual([{ id: 's1' }]);
    expect(rows(db, 'SELECT id, thread_id FROM god_entry')).toEqual([{ id: 'e1', thread_id: null }]);
    db.close();
  });

  it('down gives the schema and the rows it had', () => {
    const db = fullV58();
    const schema = schemaText(db);
    const before = everyRow(db);
    up(db, 59);
    session(db, 's1');
    entry(db, 'e1');
    expect(down(db, 58)).toEqual([59]);
    expect(schemaText(db)).toEqual(schema);
    expect(everyRow(db)).toEqual(before);
    expect(up(db, 59)).toEqual([59]);
    expect(count(db, 'god_session')).toBe(0);
    db.close();
  });
});
