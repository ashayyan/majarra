/**
 * Erasing a deleted chat: everything said and done in it goes, links from what stays are cut, and
 * the money the person spent stays counted. The lists here are the whole answer to "what goes?",
 * and the last test fails when a new table points at a chat or a run without being in one of them.
 */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UsageLedger, localDay } from '../../src/ledger/usage-ledger.js';
import { SessionSearch } from '../../src/memory/session-search.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const AT = '2026-12-24T10:00:00.000Z';
const NEXT_DAY = '2026-12-25T00:00:01.000Z';

/** Rows that go with the chat. */
const GONE = [
  'run', 'run_event', 'message', 'tool_run', 'approval', 'tool_output', 'tool_output_line', 'thread_summary', 'queued_message',
  'goal_job', 'goal_item', 'goal_run', 'learn_proposal', 'delegate_task', 'bot_handoff', 'model_team_role_run', 'room_owner_change',
  'routine_run', 'codex_thread', 'thread_account', 'account_switch', 'thread_machine', 'thread_worktree', 'worktree_turn',
  'thread_context', 'thread_plan', 'god_session', 'chat_source', 'model_team_turn',
] as const;
/** Rows that stay, with the link cut. */
const CUT: readonly (readonly [table: string, column: string])[] = [
  ['memory', 'source_run_id'],
  ['usage_event', 'run_id'],
  ['god_entry', 'thread_id'],
  ['model_team_run', 'thread_id'],
  ['model_team_run', 'run_id'],
  ['board_tile', 'thread_id'],
  ['library_item', 'thread_id'],
  ['routine', 'thread_id'],
];

let db: DatabaseSync;
let threads: ThreadStore;

const count = (table: string, where = '1 = 1'): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n;

/** A chat 't' with a row in every table that points at a chat or a run, and a second chat 'o' beside it. */
function fill(): void {
  db.exec(`
    INSERT INTO bot (id, name, name_key, avatar, engine, created_at, updated_at) VALUES ('b', 'Noor', 'noor', 'sky', 'claude', '${AT}', '${AT}');
    INSERT INTO machine (id, kind, name, distro, position, created_at) VALUES ('mc', 'wsl', 'Ubuntu', 'Ubuntu', 0, '${AT}');
    INSERT INTO model_team (id, name, bot_id, roles_json, created_at, updated_at) VALUES ('w', 'Team', 'b', '[]', '${AT}', '${AT}');
    INSERT INTO routine (id, name, bot_id, prompt, schedule_json, timezone, created_at, updated_at) VALUES ('u', 'Daily', 'b', 'Report', '{}', 'UTC', '${AT}', '${AT}');
    INSERT INTO board (id, name, name_key, created_at, updated_at) VALUES ('bd', 'Board', 'board', '${AT}', '${AT}');
    INSERT INTO thread (id, title, bot_id, team_id, created_at, updated_at) VALUES ('t', 'Secret plans', 'b', 'w', '${AT}', '${AT}'), ('o', 'Other', 'b', NULL, '${AT}', '${AT}');
    INSERT INTO run (id, thread_id, bot_id, engine, status, started_at, ended_at) VALUES
      ('r', 't', 'b', 'claude', 'done', '${AT}', '${AT}'), ('ro', 'o', 'b', 'claude', 'done', '${AT}', '${AT}');
    INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES
      ('m1', 't', NULL, 'user', 'The launch is on Sunday', '${AT}'), ('m2', 't', 'r', 'assistant', 'Sunday it is', '${AT}'), ('mo', 'o', 'ro', 'assistant', 'Something else', '${AT}');
    INSERT INTO tool_run (id, run_id, tool, input_json, status, created_at, updated_at) VALUES ('tr', 'r', 'Read', '{}', 'done', '${AT}', '${AT}');
    INSERT INTO approval (id, tool_run_id, decision, decided_by, decided_at) VALUES ('ap', 'tr', 'approved', 'person', '${AT}');
    INSERT INTO tool_output (id, thread_id, tool, bytes, lines, created_at) VALUES ('out-0123456789ab', 't', 'Read', 6, 1, '${AT}');
    INSERT INTO tool_output_line (id, output_id, line_no, text) VALUES (1, 'out-0123456789ab', 1, 'Sunday');
    INSERT INTO tool_output_fts (rowid, search_text) VALUES (1, 'sunday');
    INSERT INTO thread_summary (thread_id, summary, index_json, covered_through_message_id, covered_messages, token_estimate, updated_at) VALUES ('t', 'Launch', '[]', 'm2', 2, 5, '${AT}');
    INSERT INTO queued_message (id, thread_id, text, created_at) VALUES ('q', 't', 'Later', '${AT}');
    INSERT INTO goal_job (id, thread_id, goal, status, created_at, updated_at) VALUES ('j', 't', 'Launch', 'done', '${AT}', '${AT}');
    INSERT INTO goal_item (job_id, position, title, evidence_json, status, updated_at) VALUES ('j', 0, 'Write', '{}', 'done', '${AT}');
    INSERT INTO goal_run (run_id, job_id) VALUES ('r', 'j');
    INSERT INTO learn_proposal (id, thread_id, run_id, kind, scope, text, created_at) VALUES ('lp', 't', 'r', 'memory', 'user', 'Likes Sundays', '${AT}');
    INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, title, status, created_at, updated_at) VALUES ('d', 't', 'o', 'Part', 'done', '${AT}', '${AT}');
    INSERT INTO bot_handoff (id, from_thread_id, to_thread_id, to_bot_id, title, created_at) VALUES ('h', 't', 'o', 'b', 'Task', '${AT}');
    INSERT INTO model_team_run (id, team_id, thread_id, run_id, status, started_at) VALUES ('x', 'w', 't', 'r', 'done', '${AT}');
    INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, state) VALUES ('x', 0, '{}', 't', '{}', 'done', 'done');
    INSERT INTO model_team_turn (run_id, team_run_id, position) VALUES ('r', 'x', 0);
    INSERT INTO room_owner_change (thread_id, to_bot_id, at) VALUES ('t', 'b', '${AT}');
    INSERT INTO routine_run (run_id, routine_id, trigger, created_at) VALUES ('r', 'u', 'manual', '${AT}');
    UPDATE routine SET thread_id = 't' WHERE id = 'u';
    INSERT INTO codex_thread (thread_id, codex_thread_id, updated_at) VALUES ('t', 'c', '${AT}');
    INSERT INTO thread_account (thread_id, updated_at) VALUES ('t', '${AT}');
    INSERT INTO account_switch (id, thread_id, from_label, to_label, percent, created_at) VALUES ('as', 't', 'Work', 'Home', 90, '${AT}');
    INSERT INTO thread_machine (thread_id, machine_id, updated_at) VALUES ('t', 'mc', '${AT}');
    INSERT INTO thread_worktree (thread_id, repo_dir, dir, branch, base_commit, created_at) VALUES ('t', '/repo', '/copies/t', 'majarra/t', 'abc', '${AT}');
    INSERT INTO worktree_turn (run_id, thread_id, before_tree, after_tree, files, created_at) VALUES ('r', 't', 'a', 'b', 1, '${AT}');
    INSERT INTO thread_context (thread_id, engine, updated_at) VALUES ('t', 'claude', '${AT}');
    INSERT INTO thread_plan (id, thread_id, run_id, text, status, created_at) VALUES ('p', 't', 'r', 'Launch on Sunday', 'draft', '${AT}');
    INSERT INTO chat_source (thread_id, n, url, title, site, read_at) VALUES ('t', 1, 'https://a.example', 'A', 'a.example', '${AT}');
    INSERT INTO god_session (id, scope_kind, thread_id, target_kind, started_at, ends_at, until_job_end, cap, currency, status, ended, heartbeat_at, boot_id, app_version, seal)
      VALUES ('g', 'chat', 't', 'pc', '${AT}', '${AT}', 0, 0, 'USD', 'ended', 'done', '${AT}', 'boot', '1', '${'0'.repeat(64)}');
    INSERT INTO god_session (id, scope_kind, bot_id, target_kind, started_at, ends_at, until_job_end, cap, currency, status, ended, heartbeat_at, boot_id, app_version, seal)
      VALUES ('gb', 'bot', 'b', 'pc', '${AT}', '${AT}', 0, 0, 'USD', 'ended', 'done', '${AT}', 'boot', '1', '${'0'.repeat(64)}');
    INSERT INTO god_entry (id, session_id, at, kind, thread_id, text) VALUES ('ge', 'g', '${AT}', 'done', 't', 'Did it'), ('gb1', 'gb', '${AT}', 'done', 't', 'Did it');
    INSERT INTO memory (id, scope, text, search_text, source, source_run_id, created_at) VALUES ('fact', 'user', 'Likes Sundays', 'likes sundays', 'extracted', 'r', '${AT}');
    INSERT INTO usage_event (id, run_id, bot_id, engine, model, source, input_tokens, output_tokens, cost_usd, created_at) VALUES ('ue', 'r', 'b', 'claude', 'opus', 'result', 100, 10, 0.5, '${AT}');
    INSERT INTO board_tile (id, board_id, name, name_key, kind, content_json, view_json, x, y, w, h, changed_by, thread_id, content_at, created_at) VALUES ('bt', 'bd', 'Note', 'note', 'note', '{}', '{}', 0, 0, 3, 3, 'bot', 't', '${AT}', '${AT}');
    INSERT INTO library_item (id, kind, title, name, source, ref, thread_id, created_at, updated_at) VALUES ('li', 'document', 'Plan', 'plan.md', 'file', 'plan.md', 't', '${AT}', '${AT}');
  `);
  new SessionSearch(db).refresh();
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
});
afterEach(() => db.close());

describe('erase', () => {
  it('removes every row the chat made and cuts the links of what stays', () => {
    fill();
    for (const table of GONE) expect(count(table), `${table} is filled`).toBeGreaterThan(0);
    for (const [table, column] of CUT) expect(count(table, `${column} IS NOT NULL`), `${table}.${column} is filled`).toBeGreaterThan(0);
    expect(count('message_fts')).toBe(3);
    expect(count('tool_output_fts')).toBe(1);

    threads.markDeleted('t', { forgetFacts: false });
    threads.erase('t');

    // The other chat keeps its one run and its one message, with the two lines of its log.
    const kept: Record<string, number> = { run: 1, message: 1, run_event: 2, god_session: 1 };
    for (const table of GONE) expect(count(table), table).toBe(kept[table] ?? 0);
    expect(count('god_entry', "session_id = 'g'")).toBe(0);
    for (const [table, column] of CUT) {
      expect(count(table), table).toBeGreaterThan(0);
      expect(count(table, `${column} IS NOT NULL`), `${table}.${column}`).toBe(0);
    }
    expect(count('message_fts')).toBe(1);
    expect(count('tool_output_fts')).toBe(0);
    expect(count('thread', "id = 't'")).toBe(0);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('a message written after it is still found', () => {
    fill();
    threads.markDeleted('o', { forgetFacts: false });
    threads.erase('o');
    threads.send({ threadId: 't', text: 'Bring the lanterns' });
    expect(new SessionSearch(db).search('lanterns', { botId: 'b' })).toHaveLength(1);
  });

  it('only a chat marked deleted can be erased', () => {
    fill();
    threads.erase('t');
    threads.erase('gone');
    expect(count('thread')).toBe(2);
    expect(count('message', "thread_id = 't'")).toBe(2);
  });

  it('forgets the facts learned there only when the person asked, older versions included', () => {
    const learn = (runId: string): void => {
      db.exec(`DELETE FROM memory;
        INSERT INTO memory (id, scope, text, search_text, source, source_run_id, created_at) VALUES ('now', 'user', 'Sunday', 'sunday', 'extracted', '${runId}', '${AT}'), ('keep', 'user', 'Tea', 'tea', 'extracted', 'ro', '${AT}');
        INSERT INTO memory (id, scope, text, search_text, source, superseded_by, created_at) VALUES ('before', 'user', 'Friday', 'friday', 'user', 'now', '${AT}');`);
    };
    fill();
    learn('r');
    threads.markDeleted('t', { forgetFacts: false });
    threads.erase('t');
    expect(count('memory')).toBe(3);

    db.exec(`INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t2', 'Again', '${AT}', '${AT}');
      INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r2', 't2', 'claude', 'done', '${AT}');`);
    learn('r2');
    threads.markDeleted('t2', { forgetFacts: true });
    // The choice is kept with the chat, so it holds after a restart.
    new ThreadStore(db).erase('t2');
    expect(db.prepare('SELECT id FROM memory').all()).toEqual([{ id: 'keep' }]);
  });

  it('with keepRow only an empty hidden row and its folder copy stay, until the next erase', () => {
    fill();
    threads.markDeleted('t', { forgetFacts: false });
    threads.erase('t', { keepRow: true });
    for (const table of GONE.filter((t) => !['run', 'run_event', 'message', 'god_session', 'thread_worktree'].includes(t))) expect(count(table), table).toBe(0);
    for (const table of ['run', 'message', 'run_event']) expect(count(table, "thread_id = 't'"), table).toBe(0);
    const row = db.prepare("SELECT * FROM thread WHERE id = 't'").get() as Record<string, unknown>;
    expect(row).toMatchObject({ title: '', bot_id: null, team_id: null, model: null });
    expect(row['deleted_at']).not.toBeNull();
    expect(db.prepare('SELECT thread_id, repo_dir, dir, branch FROM thread_worktree').all()).toEqual([{ thread_id: 't', repo_dir: '/repo', dir: '/copies/t', branch: 'majarra/t' }]);
    // Its helper was deleted with it and waits for its own turn.
    expect(threads.deletedBefore(null)).toEqual(['o', 't']);
    threads.erase('t');
    expect(count('thread', "id = 't'")).toBe(0);
    expect(count('thread_worktree')).toBe(0);
  });
});

describe('usage after an erase', () => {
  const usage = (id: string, runId: string, source: 'result' | 'otel' | 'api', over: { cost?: number | null; input?: number; at?: string; unit?: number; estimated?: number } = {}): void => {
    db.prepare(
      `INSERT INTO usage_event (id, run_id, bot_id, engine, model, source, input_tokens, output_tokens, cost_usd, cost_estimated, plan_unit, plan_units, created_at)
       VALUES (?, ?, 'b', 'claude', ?, ?, ?, 7, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      runId,
      source === 'otel' ? null : 'opus',
      source,
      over.input ?? 100,
      over.cost === undefined ? 0.5 : over.cost,
      over.estimated ?? 0,
      over.unit === undefined ? null : 'premium_request',
      over.unit ?? null,
      over.at ?? AT,
    );
  };
  const run = (id: string, threadId = 't', at = AT): void =>
    void db
      .prepare("INSERT INTO run (id, thread_id, bot_id, engine, model, status, started_at) VALUES (?, ?, 'b', 'claude', 'opus', 'done', ?)")
      .run(id, threadId, at);

  it('keeps its cost with a null run, and the totals of every day are equal', () => {
    fill();
    const ledger = new UsageLedger({ db, now: () => new Date(NEXT_DAY) });
    // What the engine reported, seen twice; only seen by the counters; and with no cost of its own.
    usage('r-otel', 'r', 'otel', { cost: 0.51 });
    run('only-otel');
    usage('o1', 'only-otel', 'otel', { cost: 0.2 });
    usage('o2', 'only-otel', 'otel', { cost: 0.1, input: 1 });
    run('no-cost');
    usage('n1', 'no-cost', 'result', { cost: null, unit: 1 });
    usage('n2', 'no-cost', 'otel', { cost: 0.3, input: 999 });
    // Several rows for one run, plan units, a run past midnight, and one nothing priced.
    run('many');
    usage('p1', 'many', 'result', { cost: 0.01, unit: 0.33 });
    usage('p2', 'many', 'api', { cost: 0.02, unit: 1, estimated: 1 });
    run('late', 't', '2026-12-24T23:59:59.000Z');
    usage('l1', 'late', 'result', { at: NEXT_DAY });
    run('unknown');
    usage('k1', 'unknown', 'result', { cost: null });

    const days = [localDay(new Date(AT)), localDay(new Date(NEXT_DAY))];
    const totals = () => {
      for (const day of days) ledger.rollupDay(day);
      return {
        daily: db
          .prepare(
            `SELECT day, bot_id, engine, model, purpose, runs, input_tokens, output_tokens, cost_usd, estimated_cost_runs, unknown_cost_runs, list_price_usd, list_priced_runs
             FROM usage_daily ORDER BY day, bot_id, engine, model, purpose`,
          )
          .all(),
        units: db.prepare('SELECT * FROM usage_units_daily ORDER BY day, engine, unit').all(),
      };
    };
    const before = totals();
    expect(before.daily).toHaveLength(1);
    threads.markDeleted('t', { forgetFacts: false });
    threads.erase('t');
    expect(count('usage_event', 'run_id IS NOT NULL')).toBe(0);
    expect(totals()).toEqual(before);
  });
});

describe('the list of tables', () => {
  it('names every table that points at a chat or a run', () => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
    const links = tables.flatMap((table) =>
      (db.prepare(`PRAGMA foreign_key_list("${table}")`).all() as { table: string; from: string; on_delete: string }[])
        .filter((k) => k.table === 'thread' || k.table === 'run')
        .map((k) => ({ table, from: k.from, onDelete: k.on_delete })),
    );
    const unlisted = links.filter((l) => (l.onDelete === 'CASCADE' ? !(GONE as readonly string[]).includes(l.table) : !CUT.some(([t, c]) => t === l.table && c === l.from)));
    // These two go with the chat by their other key.
    expect(unlisted.map((l) => `${l.table}.${l.from}`).filter((l) => l !== 'message.run_id' && l !== 'thread_plan.run_id')).toEqual([]);
  });
});
