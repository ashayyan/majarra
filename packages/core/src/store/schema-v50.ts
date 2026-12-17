import type { Migration } from './migrations.js';

/**
 * Plan value (2026-12-17): what the person's plan usage would cost at the API list prices.
 *
 * - `plan_price`: per engine (account), the plan's name and its monthly price as the person typed
 *   them once; both optional. Never an account name, an e-mail or a token.
 * - `price_list`: one row (id 1), the last price list the person refreshed by hand from
 *   models.dev: only model names and four prices each, as JSON. Data, never code. Without the row
 *   the pinned LiteLLM list (P5-B5) prices everything.
 *
 * Self-contained so it can be renumbered at merge. `down` drops both.
 */
const up = `
CREATE TABLE plan_price (
  engine TEXT PRIMARY KEY CHECK (length(engine) BETWEEN 1 AND 64),
  plan_name TEXT CHECK (plan_name IS NULL OR length(plan_name) BETWEEN 1 AND 60),
  monthly_usd REAL CHECK (monthly_usd IS NULL OR (monthly_usd >= 0 AND monthly_usd <= 100000)),
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE price_list (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  source TEXT NOT NULL CHECK (source IN ('models.dev')),
  fetched_at TEXT NOT NULL,
  prices_json TEXT NOT NULL CHECK (length(prices_json) <= 2000000)
) STRICT;
`;

const down = `
DROP TABLE price_list;
DROP TABLE plan_price;
`;

export const SCHEMA_V50: Migration = { version: 50, name: 'plan-value', up, down };
