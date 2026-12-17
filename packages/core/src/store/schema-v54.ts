import type { Migration } from './migrations.js';

/**
 * Trophies and the season pass (owner, 2026-12-17). Everything stays on this PC.
 *
 * - `trophy_earned`: each trophy the person earned and when, and when they first saw it lit (the
 *   star-burst shows once). Kept even if the records that earned it are later deleted.
 * - `trophy_note`: two facts no other table keeps: a routine's scheduled time that was missed or
 *   refused, and a recorded skill that was saved. Only a kind and a time; never a name or text.
 * - `season_challenge`: each season challenge finished, with its points then.
 * - `season_reward`: each cosmetic reward earned; kept after its season ends.
 * - `cosmetic_wear`: what is worn: the galaxy's theme, and a skin or a badge per bot.
 * - `partner_reward`: RESERVED AND EMPTY. Later partner offers (docs/PLAN.md, "Partner rewards");
 *   nothing writes here yet.
 *
 * Self-contained so it can be renumbered at merge. `down` drops all of it.
 */
const up = `
CREATE TABLE trophy_earned (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  earned_at TEXT NOT NULL,
  seen_at TEXT
) STRICT;
CREATE TABLE trophy_note (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('routine_missed', 'recorded_skill_saved')),
  at TEXT NOT NULL
) STRICT;
CREATE INDEX trophy_note_kind_at ON trophy_note(kind, at);
CREATE TABLE season_challenge (
  season INTEGER NOT NULL CHECK (season >= 1),
  id TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 64),
  points INTEGER NOT NULL CHECK (points >= 1),
  done_at TEXT NOT NULL,
  PRIMARY KEY (season, id)
) STRICT;
CREATE TABLE season_reward (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  season INTEGER NOT NULL CHECK (season >= 1),
  earned_at TEXT NOT NULL
) STRICT;
CREATE TABLE cosmetic_wear (
  slot TEXT PRIMARY KEY CHECK (slot = 'theme' OR slot LIKE 'skin:%' OR slot LIKE 'badge:%'),
  item TEXT NOT NULL REFERENCES season_reward(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE partner_reward (
  id TEXT PRIMARY KEY,
  partner TEXT NOT NULL CHECK (length(partner) BETWEEN 1 AND 60),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  opted_in INTEGER NOT NULL DEFAULT 0 CHECK (opted_in IN (0, 1)),
  created_at TEXT NOT NULL
) STRICT;
`;

const down = `
DROP TABLE partner_reward;
DROP TABLE cosmetic_wear;
DROP TABLE season_reward;
DROP TABLE season_challenge;
DROP INDEX trophy_note_kind_at;
DROP TABLE trophy_note;
DROP TABLE trophy_earned;
`;

export const SCHEMA_V54: Migration = { version: 54, name: 'trophies-season', up, down };
