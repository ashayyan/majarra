import type { Migration } from './migrations.js';

/**
 * P2-B7: hard spending caps keyed by a cap scope.
 *
 * - `room.cap_daily`: a room's daily cap in USD (NULL: none). Every foreground run in the room's
 *   threads counts against it, whichever member ran it.
 * - `cap_spend_daily`: the ledger's per-scope daily rollup (derived from usage_event like
 *   usage_daily, rebuilt with it by UsageLedger.rollupDay), so the check before each run is one
 *   primary-key lookup. scope 'room' is filled from run → thread → room; 'routine' is reserved for
 *   the scheduler (P5-B1), which fills it from its own run → routine link.
 *
 * Self-contained (one column and one table of its own) so it can be renumbered at merge.
 */
const up = `
ALTER TABLE room ADD COLUMN cap_daily REAL CHECK (cap_daily IS NULL OR cap_daily >= 0);
CREATE TABLE cap_spend_daily (
  day TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('room', 'routine')),
  scope_id TEXT NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0 CHECK (runs >= 0),
  cost_usd REAL NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  PRIMARY KEY (day, scope, scope_id)
) STRICT;
`;

const down = `
DROP TABLE cap_spend_daily;
ALTER TABLE room DROP COLUMN cap_daily;
`;

export const SCHEMA_V12: Migration = { version: 12, name: 'spending-caps', up, down };
