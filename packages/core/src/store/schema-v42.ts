import type { Migration } from './migrations.js';

/**
 * P3-B12: spread work across the person's own plans.
 *
 * `bot.skip_full_plan`: when the bot's own subscription plan is known to be out of room, its first
 * backup with room takes the turn at once (off by default).
 *
 * `engine_plan_state`: one row per subscription engine (Claude Code, Codex, Copilot): what its
 * tool last reported about the plan's window, and when it last hit its limit. Times are ms since
 * 1970. Never an account, a token or a message. Codex's own snapshot stays in `codex_plan`
 * (migration 15) and is read from there. `down` drops both.
 */
const up = `
ALTER TABLE bot ADD COLUMN skip_full_plan INTEGER NOT NULL DEFAULT 0 CHECK (skip_full_plan IN (0, 1));
CREATE TABLE engine_plan_state (
  engine TEXT PRIMARY KEY CHECK (engine IN ('claude', 'codex', 'copilot')),
  used_percent REAL CHECK (used_percent IS NULL OR (used_percent >= 0 AND used_percent <= 1000)),
  window_mins INTEGER CHECK (window_mins IS NULL OR window_mins > 0),
  resets_at INTEGER CHECK (resets_at IS NULL OR resets_at >= 0),
  reported_at INTEGER CHECK (reported_at IS NULL OR reported_at >= 0),
  limited_at INTEGER CHECK (limited_at IS NULL OR limited_at >= 0),
  limited_until INTEGER CHECK (limited_until IS NULL OR limited_until >= 0),
  updated_at TEXT NOT NULL
) STRICT;
`;

const down = `
DROP TABLE engine_plan_state;
ALTER TABLE bot DROP COLUMN skip_full_plan;
`;

export const SCHEMA_V42: Migration = { version: 42, name: 'plan-headroom', up, down };
