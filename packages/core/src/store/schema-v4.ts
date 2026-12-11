import type { Migration } from './migrations.js';

/**
 * P0-B6: Claude Code's OTel counters land in usage_event as `source = 'otel'`, next to the
 * stream-json `result` rows (`source = 'result'`) for the same run. Both are kept; the ledger
 * (P1-B5) compares them per run, never adds them. This index serves that per-run lookup and the
 * ON DELETE SET NULL from run, which would otherwise scan the whole ledger.
 */
const up = `CREATE INDEX usage_event_run_source ON usage_event(run_id, source);`;

const down = `DROP INDEX usage_event_run_source;`;

export const SCHEMA_V4: Migration = { version: 4, name: 'usage-run-source-index', up, down };
