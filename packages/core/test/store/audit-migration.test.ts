import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';
import { SEEDED_TOKENS } from '../secrets/seeded-secrets.js';

/**
 * P4-B3: the append-only audit_event table, and a one-time pass that redacts tool_run inputs
 * (and running summaries) stored before redaction existed.
 */
type Db = ReturnType<typeof openDatabase>;
const columns = (db: Db, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
const tables = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
const UP_TO = MIGRATIONS.findIndex((m) => m.name === 'audit-log') + 1;
const AT = '2026-12-11T10:00:00.000Z';

function seedRun(db: Db): void {
  db.exec(`INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t', 'T', '${AT}', '${AT}')`);
  db.exec(`INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r', 't', 'fake', 'done', '${AT}')`);
}

describe('migration 13: audit log', () => {
  it('is registered as version 13', () => {
    expect(UP_TO).toBeGreaterThan(0);
    expect(MIGRATIONS[UP_TO - 1]?.version).toBe(13);
  });

  it('adds audit_event, which refuses UPDATE and DELETE', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(columns(db, 'audit_event')).toEqual(['id', 'at', 'kind', 'thread_id', 'run_id', 'bot_id', 'room_id', 'summary']);
    db.prepare("INSERT INTO audit_event (at, kind, run_id, summary) VALUES (?, 'tool_call', 'r', 'Bash: ls')").run(AT);
    expect(() => db.exec("UPDATE audit_event SET summary = 'tampered'")).toThrow(/append-only/);
    expect(() => db.exec('DELETE FROM audit_event')).toThrow(/append-only/);
    expect(() => db.exec("INSERT INTO audit_event (at, kind, summary) VALUES ('x', 'made_up', '')")).toThrow(/CHECK/);
    expect(() =>
      db.prepare("INSERT INTO audit_event (at, kind, summary) VALUES ('x', 'tool_call', ?)").run('x'.repeat(501)),
    ).toThrow(/CHECK/);
    expect(db.prepare('SELECT kind, summary FROM audit_event').all()).toEqual([{ kind: 'tool_call', summary: 'Bash: ls' }]);
    db.close();
  });

  it('keeps audit rows when the thread and run they name are deleted (no foreign keys)', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    seedRun(db);
    db.prepare("INSERT INTO audit_event (at, kind, thread_id, run_id, summary) VALUES (?, 'run_stop', 't', 'r', 'cancelled')").run(AT);
    db.exec("DELETE FROM thread WHERE id = 't'");
    expect(db.prepare('SELECT thread_id, run_id FROM audit_event').all()).toEqual([{ thread_id: 't', run_id: 'r' }]);
    db.close();
  });

  it('redacts tool_run inputs and summaries stored before it, and keeps everything else', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO - 1));
    seedRun(db);
    const insert = db.prepare(
      "INSERT INTO tool_run (id, run_id, tool, input_json, status, created_at, updated_at) VALUES (?, 'r', 'Bash', ?, 'done', ?, ?)",
    );
    SEEDED_TOKENS.forEach(([, , context], i) => insert.run(`tr-${i}`, JSON.stringify({ command: context }), AT, AT));
    insert.run('plain', JSON.stringify({ command: 'git status', password: 'hunter2hunter2' }), AT, AT);
    insert.run('not-json', 'export GITHUB_TOKEN=abcdef0123456789', AT, AT);
    insert.run('ordinary', JSON.stringify({ command: 'git show 3f9a1c2b7e4d5f60718293a4b5c6d7e8f9012345' }), AT, AT);
    insert.run('none', null, AT, AT);
    db.exec(`INSERT INTO message (id, thread_id, role, text, created_at) VALUES ('m', 't', 'user', 'hi', '${AT}')`);
    const [, gh, ghContext] = SEEDED_TOKENS.find(([k]) => k === 'github-token') ?? ['', '', ''];
    db.prepare(
      `INSERT INTO thread_summary (thread_id, scope_key, summary, index_json, covered_through_message_id, covered_messages,
         token_estimate, updated_at) VALUES ('t', '', ?, ?, 'm', 1, 10, ?)`,
    ).run(`Pushed with ${ghContext}`, JSON.stringify({ ids: [gh], paths: [], errors: [], decisions: [] }), AT);

    runMigrations(db, MIGRATIONS.slice(0, UP_TO));

    const rows = db.prepare('SELECT id, input_json FROM tool_run ORDER BY id').all() as { id: string; input_json: string | null }[];
    const all = JSON.stringify(rows) + JSON.stringify(db.prepare('SELECT * FROM thread_summary').all());
    for (const [, token] of SEEDED_TOKENS) expect(all).not.toContain(token);
    expect(all).not.toContain('hunter2hunter2');
    expect(all).not.toContain('abcdef0123456789');
    const byId = new Map(rows.map((r) => [r.id, r.input_json]));
    expect(JSON.parse(byId.get('plain') ?? '')).toEqual({ command: 'git status', password: '‹secret:password›' });
    expect(byId.get('not-json')).toBe('export GITHUB_TOKEN=‹secret:token›');
    expect(byId.get('ordinary')).toBe(JSON.stringify({ command: 'git show 3f9a1c2b7e4d5f60718293a4b5c6d7e8f9012345' }));
    expect(byId.get('none')).toBeNull();
    // Every stored input is still valid JSON after redaction.
    for (const r of rows) if (r.input_json !== null && r.id !== 'not-json') expect(() => JSON.parse(r.input_json as string)).not.toThrow();
    expect(() => JSON.parse((db.prepare('SELECT index_json FROM thread_summary').get() as { index_json: string }).index_json)).not.toThrow();
    db.close();
  });

  it('migrates back down (dropping the audit log; redaction is not undone)', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    db.prepare("INSERT INTO audit_event (at, kind, summary) VALUES (?, 'secret_put', 'openai')").run(AT);
    expect(migrateDown(db, UP_TO - 1, MIGRATIONS.slice(0, UP_TO))).toEqual([UP_TO]);
    expect(currentVersion(db)).toBe(UP_TO - 1);
    expect(tables(db)).not.toContain('audit_event');
    db.close();
  });
});
