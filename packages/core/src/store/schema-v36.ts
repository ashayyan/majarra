import type { Migration } from './migrations.js';

/**
 * P5-B5: what runs that reported no cost would have cost at list prices, per rollup line.
 *
 * - `usage_daily.list_price_usd`: the sum, in US dollars, for the line's runs whose cost is
 *   unknown and whose model is on the pinned price list. Never part of cost_usd, a cap or a budget.
 * - `usage_daily.list_priced_runs`: how many runs that sum covers.
 *
 * Both are rebuilt with usage_daily by UsageLedger.rollupDay. `down` drops them.
 */
const up = `
ALTER TABLE usage_daily ADD COLUMN list_price_usd REAL NOT NULL DEFAULT 0 CHECK (list_price_usd >= 0);
ALTER TABLE usage_daily ADD COLUMN list_priced_runs INTEGER NOT NULL DEFAULT 0 CHECK (list_priced_runs >= 0);
`;

const down = `
ALTER TABLE usage_daily DROP COLUMN list_priced_runs;
ALTER TABLE usage_daily DROP COLUMN list_price_usd;
`;

export const SCHEMA_V36: Migration = { version: 36, name: 'list-prices', up, down };
