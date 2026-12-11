import type { Migration } from './migrations.js';

/**
 * P2-B4: a thread's running summary (ADR 0002). One row per thread and scope: `scope_key` ''
 * is the whole thread; a bot id is reserved for one room member's own compacted view (P2-B2).
 *
 * - `summary` is the small model's prose; `index_json` is the exact index (ids, paths, error
 *   lines extracted by regex before the model ran, plus the model's decisions), as JSON.
 * - `covered_through_message_id` is the newest message the summary covers; later messages are
 *   sent verbatim. Deleting that message (or the thread) drops the summary, so a stale one is
 *   never used: recovery then falls back to plain truncation until the next summary.
 *
 * Self-contained (create/drop one table) so it can be renumbered at merge.
 */
const up = `
CREATE TABLE thread_summary (
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  scope_key TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  index_json TEXT NOT NULL CHECK (json_valid(index_json)),
  covered_through_message_id TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
  covered_messages INTEGER NOT NULL CHECK (covered_messages >= 0),
  token_estimate INTEGER NOT NULL CHECK (token_estimate >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (thread_id, scope_key)
) STRICT;
CREATE INDEX thread_summary_covered ON thread_summary(covered_through_message_id);
`;

const down = `
DROP TABLE thread_summary;
`;

export const SCHEMA_V9: Migration = { version: 9, name: 'thread-summary', up, down };
