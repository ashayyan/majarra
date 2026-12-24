import type { Migration } from './migrations.js';

/**
 * Web research (2026-12-24): the pages a chat read, numbered as its answers cite them.
 */
const up = `
CREATE TABLE chat_source (
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  n INTEGER NOT NULL CHECK (n >= 1),
  url TEXT NOT NULL CHECK (length(url) BETWEEN 1 AND 2048),
  title TEXT NOT NULL CHECK (length(title) <= 500),
  site TEXT NOT NULL CHECK (length(site) <= 255),
  read_at TEXT NOT NULL,
  PRIMARY KEY (thread_id, n),
  UNIQUE (thread_id, url)
) STRICT;
`;

const down = `
DROP TABLE chat_source;
`;

export const SCHEMA_V64: Migration = { version: 64, name: 'chat-source', up, down };
