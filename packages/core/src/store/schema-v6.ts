import type { Migration } from './migrations.js';

/**
 * P1-B5: usage_daily becomes the ledger's daily rollup, per local day, bot, engine, model and
 * purpose (foreground replies and background jobs have their own budget lines). It is derived
 * data: UsageLedger rebuilds a day from usage_event, so the v1 table (never written before this
 * migration) is dropped and recreated with purpose in the key, a run count, and how many runs
 * took their cost from OTel because their `result` carried none.
 */
const up = `
DROP TABLE usage_daily;
CREATE TABLE usage_daily (
  day TEXT NOT NULL,
  bot_id TEXT NOT NULL DEFAULT '',
  engine TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL DEFAULT 'foreground' CHECK (purpose IN ('foreground', 'background')),
  runs INTEGER NOT NULL DEFAULT 0 CHECK (runs >= 0),
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cache_read_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
  cache_write_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0),
  cost_usd REAL NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  otel_cost_runs INTEGER NOT NULL DEFAULT 0 CHECK (otel_cost_runs >= 0),
  PRIMARY KEY (day, bot_id, engine, model, purpose)
) STRICT;
`;

const down = `
DROP TABLE usage_daily;
CREATE TABLE usage_daily (
  day TEXT NOT NULL,
  bot_id TEXT NOT NULL DEFAULT '',
  engine TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (day, bot_id, engine, model)
) STRICT;
`;

export const SCHEMA_V6: Migration = { version: 6, name: 'usage-daily-rollup', up, down };
