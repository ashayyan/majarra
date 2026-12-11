import type { Migration } from './migrations.js';

/**
 * P3-B1 wiring: what the Codex engine keeps across app restarts (CodexState), so the next turn of a
 * thread calls `thread/resume` instead of rebuilding Codex's context from our history.
 *
 * - `codex_thread`: the Codex thread id behind each Majarra thread and the fingerprint of the role
 *   text it was started with. Cascades with the thread.
 * - `codex_plan`: one row (id 1) with the last plan type and rate-limit windows the CLI reported.
 *   Never an e-mail, user id, workspace name or token (AC5): the engine copies only these fields.
 *
 * Self-contained so it can be renumbered at merge. `down` drops both tables.
 */
const up = `
CREATE TABLE codex_thread (
  thread_id TEXT PRIMARY KEY REFERENCES thread(id) ON DELETE CASCADE,
  codex_thread_id TEXT NOT NULL CHECK (length(codex_thread_id) BETWEEN 1 AND 200),
  fingerprint TEXT,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE codex_plan (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  plan_json TEXT NOT NULL CHECK (length(plan_json) <= 4000),
  updated_at TEXT NOT NULL
) STRICT;
`;

const down = `
DROP TABLE codex_plan;
DROP TABLE codex_thread;
`;

export const SCHEMA_V15: Migration = { version: 15, name: 'codex-state', up, down };
