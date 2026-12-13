import type { Migration } from './migrations.js';

/**
 * P9-B4: the tool-output store (ROADMAP R5, the context-mode idea; no code taken).
 *
 * `tool_output`: one long tool result kept for one chat. `id` is the handle the model is given
 * (`out-` and 12 hex digits); `bytes` is the kept text's size (what counts against the caps) and `lines` the original line count;
 * `cut` is 1 when the middle was too long to keep. Deleting the chat deletes its outputs.
 * `tool_output_line`: the kept lines (blank lines are not kept), already redacted, with their
 * own line numbers. `tool_output_fts`: an FTS5 index over a folded copy of each line, keyed by
 * the line's rowid; a deleted line (cascades included) leaves the index at once by trigger.
 * Self-contained so it can be renumbered at merge. `down` drops all of it.
 */
const up = `
CREATE TABLE tool_output (
  id TEXT PRIMARY KEY CHECK (id GLOB 'out-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  tool TEXT NOT NULL CHECK (length(tool) BETWEEN 1 AND 200),
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  lines INTEGER NOT NULL CHECK (lines >= 0),
  cut INTEGER NOT NULL DEFAULT 0 CHECK (cut IN (0, 1)),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX tool_output_thread ON tool_output(thread_id, created_at);
CREATE INDEX tool_output_age ON tool_output(created_at);
CREATE TABLE tool_output_line (
  id INTEGER PRIMARY KEY,
  output_id TEXT NOT NULL REFERENCES tool_output(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL CHECK (line_no >= 1),
  text TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX tool_output_line_no ON tool_output_line(output_id, line_no);
CREATE VIRTUAL TABLE tool_output_fts USING fts5(search_text, tokenize = 'unicode61 remove_diacritics 2');
CREATE TRIGGER tool_output_fts_forget AFTER DELETE ON tool_output_line BEGIN
  DELETE FROM tool_output_fts WHERE rowid = old.id;
END;
`;

const down = `
DROP TRIGGER tool_output_fts_forget;
DROP TABLE tool_output_fts;
DROP TABLE tool_output_line;
DROP TABLE tool_output;
`;

export const SCHEMA_V46: Migration = { version: 46, name: 'tool-outputs', up, down };
