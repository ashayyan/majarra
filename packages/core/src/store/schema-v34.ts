import type { Migration } from './migrations.js';

/**
 * P12-M1b: files the person named for a bot to remember. Only a reference: the file's name and
 * where it was picked. No text is kept; the bot reads the file again when a new chat with it
 * starts. Rows go with their bot (ON DELETE CASCADE). Self-contained so it can be renumbered at
 * merge. `down` drops the table.
 */
const up = `
CREATE TABLE bot_file (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  path TEXT NOT NULL,
  added_at TEXT NOT NULL,
  UNIQUE (bot_id, path)
) STRICT;
`;

const down = `
DROP TABLE bot_file;
`;

export const SCHEMA_V34: Migration = { version: 34, name: 'bot-files', up, down };
