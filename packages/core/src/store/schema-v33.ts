import type { Migration } from './migrations.js';

/**
 * P12-H1: a bot handed a task to another bot. The receiver works in a new chat of its own, and
 * this row ties that chat to the one that asked, so both show the link and a handed chat never
 * hands the task on again. `from_bot_id` is null when a plain chat asked.
 *
 * A row goes with either thread (ON DELETE CASCADE). Self-contained so it can be renumbered at
 * merge. `down` drops the table.
 */
const up = `
CREATE TABLE bot_handoff (
  id TEXT PRIMARY KEY,
  from_thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  to_thread_id TEXT NOT NULL UNIQUE REFERENCES thread(id) ON DELETE CASCADE,
  from_bot_id TEXT,
  to_bot_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX bot_handoff_from ON bot_handoff(from_thread_id);
`;

const down = `
DROP INDEX bot_handoff_from;
DROP TABLE bot_handoff;
`;

export const SCHEMA_V33: Migration = { version: 33, name: 'bot-handoff', up, down };
