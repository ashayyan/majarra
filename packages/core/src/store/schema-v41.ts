import type { Migration } from './migrations.js';

/**
 * P5-F1: the usage dashboard counts failed runs per local day, and the ledger's rollup reads a
 * day's runs, both by a range of start times. `run_started` lets both search the run table
 * instead of scanning it. `down` drops it.
 */
const up = `
CREATE INDEX run_started ON run(started_at);
`;

const down = `
DROP INDEX run_started;
`;

export const SCHEMA_V41: Migration = { version: 41, name: 'run-started-index', up, down };
