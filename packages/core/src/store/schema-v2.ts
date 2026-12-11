import type { Migration } from './migrations.js';

/**
 * P1.5-B5 speed telemetry on run. Times are milliseconds from the run's start on a monotonic
 * clock (performance.now), not wall-clock stamps. t_spawn and t_init are set only for the turn
 * that started an engine process; on a warm process (ADR 0001) they stay null and warm = 1.
 * cache_read_ratio = cache read tokens / all input tokens (fresh + cache read + cache write).
 */
const up = `
ALTER TABLE run ADD COLUMN t_spawn REAL CHECK (t_spawn IS NULL OR t_spawn >= 0);
ALTER TABLE run ADD COLUMN t_init REAL CHECK (t_init IS NULL OR t_init >= 0);
ALTER TABLE run ADD COLUMN t_first_token REAL CHECK (t_first_token IS NULL OR t_first_token >= 0);
ALTER TABLE run ADD COLUMN t_first_paint REAL CHECK (t_first_paint IS NULL OR t_first_paint >= 0);
ALTER TABLE run ADD COLUMN t_result REAL CHECK (t_result IS NULL OR t_result >= 0);
ALTER TABLE run ADD COLUMN cache_read_ratio REAL
  CHECK (cache_read_ratio IS NULL OR (cache_read_ratio >= 0 AND cache_read_ratio <= 1));
ALTER TABLE run ADD COLUMN warm INTEGER CHECK (warm IS NULL OR warm IN (0, 1));
`;

const down = `
ALTER TABLE run DROP COLUMN warm;
ALTER TABLE run DROP COLUMN cache_read_ratio;
ALTER TABLE run DROP COLUMN t_result;
ALTER TABLE run DROP COLUMN t_first_paint;
ALTER TABLE run DROP COLUMN t_first_token;
ALTER TABLE run DROP COLUMN t_init;
ALTER TABLE run DROP COLUMN t_spawn;
`;

export const SCHEMA_V2: Migration = { version: 2, name: 'run-speed-telemetry', up, down };
