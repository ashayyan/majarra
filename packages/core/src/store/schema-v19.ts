import type { Migration } from './migrations.js';

/**
 * P11-B3: the connector catalogue kept on the device, so the catalogue screen searches it at once
 * and works offline. Only community entries from the official MCP registry live here; the vetted
 * list ships with the app.
 *
 * - `catalogue_entry`: one row per registry server (its latest version), checked and cut to size
 *   before it is written (catalogue.ts). Text is the publisher's: shown as text, never as markup.
 * - `catalogue_sync`: one row, when the last full and the last incremental sync finished, so the
 *   next sync asks only for what changed (`updated_since`).
 *
 * Nothing here is personal: it is a copy of a public list. Self-contained so it can be renumbered
 * at merge. `down` drops both tables.
 */
const up = `
CREATE TABLE catalogue_entry (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 3 AND 200),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  description TEXT NOT NULL CHECK (length(description) <= 300),
  url TEXT NOT NULL CHECK (length(url) BETWEEN 9 AND 2000 AND url LIKE 'https://%'),
  website_url TEXT CHECK (website_url IS NULL OR (length(website_url) <= 2000 AND website_url LIKE 'https://%')),
  own_domain INTEGER NOT NULL CHECK (own_domain IN (0, 1)),
  search_text TEXT NOT NULL
) STRICT;
CREATE INDEX catalogue_entry_title ON catalogue_entry (title COLLATE NOCASE, id);
CREATE TABLE catalogue_sync (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  full_at TEXT,
  synced_at TEXT
) STRICT;
`;

const down = `
DROP TABLE catalogue_sync;
DROP INDEX catalogue_entry_title;
DROP TABLE catalogue_entry;
`;

export const SCHEMA_V19: Migration = { version: 19, name: 'catalogue', up, down };
