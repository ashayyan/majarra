import type { DatabaseSync } from 'node:sqlite';
import { MemoryStore } from '../memory/memory-store.js';
import { inSavepoint } from './bots.js';

/**
 * Erases a chat the person deleted, for good and in one transaction. Deleting the `thread` row
 * takes everything said and done in it along (foreign keys), and its words leave the search index
 * (triggers). What the person spent stays counted, and so do boards, documents and facts, without
 * their link to the chat; the facts go too when the person asked for that.
 *
 * With `keepRow` the chat's folder copy could not be removed yet: an empty, hidden row and the
 * copy's place stay, so that a later start can finish.
 */
export function eraseChat(db: DatabaseSync, id: string, options: { readonly keepRow?: true } = {}): void {
  inSavepoint(db, () => {
    const chat = db.prepare('SELECT deleted_at, created_at, delete_facts FROM thread WHERE id = ? AND deleted_at IS NOT NULL').get(id) as
      | { deleted_at: string; created_at: string; delete_facts: number }
      | undefined;
    if (!chat) return;
    if (chat.delete_facts === 1) {
      const memory = new MemoryStore(db);
      const facts = db.prepare('SELECT m.id FROM memory m JOIN run r ON r.id = m.source_run_id WHERE r.thread_id = ?').all(id) as { id: string }[];
      for (const fact of facts) memory.forget(fact.id);
    }
    settleUsage(db, id);
    const copy = options.keepRow === true ? (db.prepare('SELECT * FROM thread_worktree WHERE thread_id = ?').get(id) as CopyRow | undefined) : undefined;
    db.prepare('DELETE FROM thread WHERE id = ?').run(id);
    if (options.keepRow !== true) return;
    db.prepare("INSERT INTO thread (id, title, created_at, updated_at, deleted_at) VALUES (?, '', ?, ?, ?)").run(id, chat.created_at, chat.deleted_at, chat.deleted_at);
    if (copy) {
      db.prepare('INSERT INTO thread_worktree (thread_id, repo_dir, dir, branch, base_branch, base_commit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        id,
        copy.repo_dir,
        copy.dir,
        copy.branch,
        copy.base_branch,
        copy.base_commit,
        copy.created_at,
      );
    }
  });
}

interface CopyRow {
  repo_dir: string;
  dir: string;
  branch: string;
  base_branch: string | null;
  base_commit: string;
  created_at: string;
}

interface UsageRow {
  id: string;
  model: string | null;
  source: 'result' | 'otel' | 'api';
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number | null;
  cost_estimated: number;
  purpose: string;
  plan_unit: string | null;
  plan_units: number | null;
}

/**
 * The ledger counts a run on the day it started, by its reported rows, else by its counters. Once
 * the run is gone each of its rows would count alone, on the day it was written, and counters not
 * at all. So each run's usage becomes the one row the ledger made of it, and a day rolled up again
 * keeps its totals.
 */
function settleUsage(db: DatabaseSync, threadId: string): void {
  const runs = db
    .prepare('SELECT id, bot_id, engine, model, started_at FROM run WHERE thread_id = ? AND EXISTS (SELECT 1 FROM usage_event u WHERE u.run_id = run.id)')
    .all(threadId) as { id: string; bot_id: string | null; engine: string; model: string | null; started_at: string }[];
  const read = db.prepare('SELECT * FROM usage_event WHERE run_id = ? ORDER BY created_at, rowid');
  const drop = db.prepare('DELETE FROM usage_event WHERE id = ?');
  const settle = db.prepare(
    `UPDATE usage_event SET source = ?, bot_id = ?, engine = ?, model = ?, input_tokens = ?, output_tokens = ?, cache_read_tokens = ?,
       cache_write_tokens = ?, cost_usd = ?, cost_estimated = ?, purpose = ?, plan_unit = ?, plan_units = ?, created_at = ? WHERE id = ?`,
  );
  for (const run of runs) {
    const rows = read.all(run.id) as unknown as UsageRow[];
    const counters = rows.filter((r) => r.source === 'otel');
    const reported = rows.filter((r) => r.source !== 'otel');
    const counted = reported.length > 0 ? reported : counters;
    const [first, ...rest] = counted as [UsageRow, ...UsageRow[]];
    const sum = (key: 'input_tokens' | 'output_tokens' | 'cache_read_tokens' | 'cache_write_tokens'): number => counted.reduce((n, r) => n + r[key], 0);
    const own = costOf(reported);
    const cost = own ?? costOf(counters);
    const estimated = own === null ? cost !== null : reported.some((r) => r.cost_usd !== null && r.cost_estimated === 1);
    // An engine reports one kind of plan unit.
    const unit = reported.find((r) => r.plan_unit !== null)?.plan_unit ?? null;
    const model = counted.flatMap((r) => (r.model === null ? [] : [r.model])).sort()[0] ?? run.model;
    settle.run(
      first.source === 'otel' ? 'result' : first.source,
      run.bot_id,
      run.engine,
      model,
      sum('input_tokens'),
      sum('output_tokens'),
      sum('cache_read_tokens'),
      sum('cache_write_tokens'),
      cost,
      estimated ? 1 : 0,
      first.purpose,
      unit,
      unit === null ? null : reported.reduce((n, r) => n + (r.plan_units ?? 0), 0),
      run.started_at,
      first.id,
    );
    for (const row of rest) drop.run(row.id);
  }
}

/** Null when no row carried a cost. */
function costOf(rows: readonly UsageRow[]): number | null {
  const costs = rows.flatMap((r) => (r.cost_usd === null ? [] : [r.cost_usd]));
  return costs.length === 0 ? null : costs.reduce((n, c) => n + c, 0);
}
