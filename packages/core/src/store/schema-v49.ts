import type { Migration } from './migrations.js';

/**
 * Speed pass (2026-12-17): an index on message by run. Jobs, rooms, pipelines, helpers and the
 * learning review read a run's reply text by run id; without it each read scanned every message
 * (10,000 messages: a full scan per read). Partial, so the person's own messages (no run) cost
 * nothing. Self-contained so it can be renumbered at merge. `down` drops it.
 */
const up = `
CREATE INDEX message_run ON message(run_id) WHERE run_id IS NOT NULL;
`;

const down = `
DROP INDEX message_run;
`;

export const SCHEMA_V49: Migration = { version: 49, name: 'message-run-index', up, down };
