import type { Migration } from './migrations.js';

/**
 * P12-J3 and P12-J4: meetings a bot recorded from the person's notes, and their decisions and
 * actions. A meeting belongs to a series (series_key matches it whatever the case or spacing). A
 * decision can replace an earlier one in the same series; an action is open until a later meeting
 * marks it done. Items go with their meeting (ON DELETE CASCADE). Self-contained so it can be
 * renumbered at merge. `down` drops both tables.
 */
const up = `
CREATE TABLE meeting (
  id TEXT PRIMARY KEY,
  series TEXT NOT NULL CHECK (length(series) BETWEEN 1 AND 120),
  series_key TEXT NOT NULL CHECK (length(series_key) BETWEEN 1 AND 120),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  held_on TEXT NOT NULL CHECK (length(held_on) = 10),
  summary TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 4000),
  recorded_at TEXT NOT NULL
) STRICT;
CREATE INDEX meeting_series ON meeting (series_key, held_on);

CREATE TABLE meeting_item (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meeting(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('decision', 'action')),
  position INTEGER NOT NULL,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  owner TEXT CHECK (owner IS NULL OR length(owner) BETWEEN 1 AND 120),
  due TEXT CHECK (due IS NULL OR length(due) = 10),
  replaces TEXT,
  done_on TEXT CHECK (done_on IS NULL OR length(done_on) = 10)
) STRICT;
CREATE INDEX meeting_item_meeting ON meeting_item (meeting_id, kind, position);
CREATE INDEX meeting_item_replaces ON meeting_item (replaces);
`;

const down = `
DROP TABLE meeting_item;
DROP TABLE meeting;
`;

export const SCHEMA_V35: Migration = { version: 35, name: 'meetings', up, down };
