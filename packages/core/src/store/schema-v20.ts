import type { Migration } from './migrations.js';

/**
 * P3-B11: how far each cost can be trusted, and plan units for engines that bill in their own.
 *
 * - `usage_event.cost_estimated`: 1 when the engine marked cost_usd as its own estimate (a price
 *   table), so it is never shown as a bill. OTel rows are estimates by their source already.
 * - `usage_event.plan_unit` / `plan_units`: what the turn used of a plan that bills in premium
 *   requests, ACUs or credits. Both set or both null; never converted to dollars.
 * - `usage_daily.estimated_cost_runs` / `unknown_cost_runs`: per rollup line, the runs whose cost
 *   is an estimate and the runs that reported none (their cost is left out, never counted as $0).
 * - `usage_units_daily`: plan units per local day and engine, rebuilt with usage_daily.
 *
 * Self-contained so it can be renumbered at merge. `down` drops what `up` added.
 */
const up = `
ALTER TABLE usage_event ADD COLUMN cost_estimated INTEGER NOT NULL DEFAULT 0 CHECK (cost_estimated IN (0, 1));
ALTER TABLE usage_event ADD COLUMN plan_unit TEXT
  CHECK (plan_unit IS NULL OR plan_unit IN ('premium_request', 'acu', 'credit'));
ALTER TABLE usage_event ADD COLUMN plan_units REAL
  CHECK (plan_units IS NULL OR (plan_units >= 0 AND plan_unit IS NOT NULL));
ALTER TABLE usage_daily ADD COLUMN estimated_cost_runs INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_runs >= 0);
ALTER TABLE usage_daily ADD COLUMN unknown_cost_runs INTEGER NOT NULL DEFAULT 0 CHECK (unknown_cost_runs >= 0);
CREATE TABLE usage_units_daily (
  day TEXT NOT NULL,
  engine TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('premium_request', 'acu', 'credit')),
  amount REAL NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (day, engine, unit)
) STRICT;
`;

const down = `
DROP TABLE usage_units_daily;
ALTER TABLE usage_daily DROP COLUMN unknown_cost_runs;
ALTER TABLE usage_daily DROP COLUMN estimated_cost_runs;
ALTER TABLE usage_event DROP COLUMN plan_units;
ALTER TABLE usage_event DROP COLUMN plan_unit;
ALTER TABLE usage_event DROP COLUMN cost_estimated;
`;

export const SCHEMA_V20: Migration = { version: 20, name: 'cost-status', up, down };
