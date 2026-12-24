import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/store/index.js';
import { AT, brokenLinks, down, everyRow, fullV58, rows, schemaText, up } from './full-v58.js';

describe('migration 60: orchestra', () => {
  it('is registered as version 60', () => {
    expect(MIGRATIONS.find((m) => m.version === 60)?.name).toBe('orchestra');
  });

  it('keeps every team run and role run; one left running is interrupted', () => {
    const db = fullV58();
    up(db, 59);
    const before = everyRow(db);
    expect(up(db, 60)).toEqual([60]);
    const after = everyRow(db);
    for (const table of ['bot', 'message', 'goal_job', 'goal_item', 'routine', 'room_member']) expect(after[table]).toEqual(before[table]);
    expect(after.model_team).toEqual([{ ...(before.model_team?.[0] as object), style: 'work', quick: 0, asks: 10 }]);
    expect(after.room).toEqual([{ ...(before.room?.[0] as object), pick: 'lead' }]);
    expect(after.run).toEqual([{ ...(before.run?.[0] as object), why_json: null }]);
    expect(after.thread).toEqual(before.thread?.map((t) => ({ ...(t as object), team_id: null, fallbacks_json: null })));
    expect(rows(db, 'SELECT id, team_id, thread_id, asks_used, status, sent_back, ended_at FROM model_team_run ORDER BY id')).toEqual([
      { id: 'x1', team_id: 'w1', thread_id: null, asks_used: 0, status: 'done', sent_back: 1, ended_at: AT },
      { id: 'x2', team_id: 'w1', thread_id: null, asks_used: 0, status: 'interrupted', sent_back: 0, ended_at: AT },
    ]);
    expect(rows(db, 'SELECT team_run_id, position, stage, role_json, thread_id, status, state, cost_usd, turns FROM model_team_role_run ORDER BY team_run_id, position')).toEqual([
      { team_run_id: 'x1', position: 0, stage: 0, role_json: '{"a":1}', thread_id: 't1', status: 'done', state: 'done', cost_usd: 0.5, turns: 2 },
      { team_run_id: 'x1', position: 1, stage: 1, role_json: '{"a":2}', thread_id: 't2', status: 'budget', state: 'limit', cost_usd: null, turns: 1 },
      { team_run_id: 'x2', position: 0, stage: 0, role_json: '{"a":3}', thread_id: 't1', status: 'interrupted', state: 'stopped', cost_usd: null, turns: 0 },
      { team_run_id: 'x2', position: 1, stage: 1, role_json: '{"a":4}', thread_id: 't2', status: 'not_started', state: 'waiting', cost_usd: null, turns: 0 },
    ]);
    expect(rows(db, "SELECT name FROM sqlite_master WHERE name LIKE '%_keep' OR name LIKE '%_v60'")).toEqual([]);
    expect(brokenLinks(db)).toEqual([]);
    db.close();
  });

  it('refuses one bad value in each new check', () => {
    const db = fullV58();
    up(db, 60);
    for (const sql of [
      "UPDATE model_team SET style = 'race'",
      'UPDATE model_team SET asks = 31',
      'UPDATE model_team SET quick = 2',
      "UPDATE room SET pick = 'worst'",
      "UPDATE model_team_run SET status = 'lost'",
      "UPDATE model_team_run SET prompt_hash = 'short'",
      'UPDATE model_team_run SET kept_position = 12',
      "UPDATE model_team_role_run SET state = 'bored'",
      "UPDATE model_team_role_run SET position = 12 WHERE position = 1 AND team_run_id = 'x1'",
    ]) {
      expect(() => db.exec(sql), sql).toThrow(/CHECK/);
    }
    expect(() => db.exec("INSERT INTO model_team_turn (run_id, team_run_id, position) VALUES ('r1', 'x1', 7)")).toThrow(/FOREIGN KEY/);
    db.close();
  });

  it('a run outlives its team and its links follow what is deleted', () => {
    const db = fullV58();
    up(db, 60);
    db.exec("UPDATE thread SET team_id = 'w1' WHERE id = 't1'; UPDATE model_team_run SET resumed_from = 'x1' WHERE id = 'x2'; INSERT INTO model_team_turn (run_id, team_run_id, position) VALUES ('r1', 'x1', 0);");
    db.exec("DELETE FROM model_team WHERE id = 'w1'");
    expect(rows(db, "SELECT team_id FROM thread WHERE id = 't1'")).toEqual([{ team_id: null }]);
    expect(rows(db, 'SELECT id, team_id, resumed_from FROM model_team_run ORDER BY id')).toEqual([
      { id: 'x1', team_id: null, resumed_from: null },
      { id: 'x2', team_id: null, resumed_from: 'x1' },
    ]);
    db.exec("DELETE FROM model_team_run WHERE id = 'x1'");
    expect(rows(db, 'SELECT * FROM model_team_turn')).toEqual([]);
    expect(rows(db, 'SELECT resumed_from FROM model_team_run')).toEqual([{ resumed_from: null }]);
    db.close();
  });

  it('down gives the old schema, with the runs and roles it can hold', () => {
    const db = fullV58();
    up(db, 59);
    const schema = schemaText(db);
    const before = everyRow(db);
    up(db, 60);
    db.exec(`
      INSERT INTO model_team_run (id, thread_id, status, started_at) VALUES ('x3', 't1', 'done', '${AT}');
      INSERT INTO model_team_run (id, team_id, status, started_at) VALUES ('x4', 'w1', 'refused', '${AT}');
      INSERT INTO model_team_role_run (team_run_id, position, stage, role_json, thread_id, estimate_json, status, state) VALUES ('x4', 4, 1, '{}', 't1', '{}', 'done', 'done'), ('x4', 5, 1, '{}', 't1', '{}', 'done', 'done'), ('x3', 0, 0, '{}', 't1', '{}', 'done', 'done');
    `);
    expect(down(db, 59)).toEqual([60]);
    expect(schemaText(db)).toEqual(schema);
    const after = everyRow(db);
    for (const table of ['bot', 'room', 'thread', 'run', 'message', 'model_team']) expect(after[table]).toEqual(before[table]);
    expect(rows(db, 'SELECT id, status FROM model_team_run ORDER BY id')).toEqual([
      { id: 'x1', status: 'done' },
      { id: 'x2', status: 'error' },
      { id: 'x4', status: 'error' },
    ]);
    expect(rows(db, "SELECT position, status FROM model_team_role_run WHERE team_run_id = 'x4'")).toEqual([{ position: 4, status: 'done' }]);
    expect(rows(db, "SELECT position, status FROM model_team_role_run WHERE team_run_id = 'x2' ORDER BY position")).toEqual([{ position: 0, status: 'error' }, { position: 1, status: 'not_started' }]);
    expect(brokenLinks(db)).toEqual([]);
    expect(up(db, 60)).toEqual([60]);
    db.close();
  });
});
