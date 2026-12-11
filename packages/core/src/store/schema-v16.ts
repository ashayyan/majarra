import type { Migration } from './migrations.js';

/**
 * P11-B1: goal mode. A job is a goal worked to the end on one thread, as a checklist whose items
 * each name the evidence that proves them done.
 *
 * - `goal_job`: the goal, its status and optional budget cap (USD, summed from its runs' usage rows).
 *   `block_json` is the open question when the job waits on the person (P11-B2 kinds), and
 *   `answer` the person's reply, given to the next turn. At most one unfinished job per thread.
 * - `goal_item`: the checklist in order. `evidence_json` is the check fixed at planning time (the
 *   bot cannot change it later); `proof_json` what the check found when it passed.
 * - `goal_run`: which runs worked the job, for its spend. Cascades with the run and the job.
 *
 * Self-contained so it can be renumbered at merge. `down` drops the three tables.
 */
const up = `
CREATE TABLE goal_job (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  goal TEXT NOT NULL CHECK (length(goal) BETWEEN 1 AND 4000),
  status TEXT NOT NULL CHECK (status IN ('planning', 'running', 'blocked', 'done', 'failed', 'cancelled')),
  budget_usd REAL CHECK (budget_usd IS NULL OR budget_usd >= 0),
  plan_attempts INTEGER NOT NULL DEFAULT 0,
  block_json TEXT CHECK (block_json IS NULL OR length(block_json) <= 4000),
  answer TEXT CHECK (answer IS NULL OR length(answer) <= 4000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX goal_job_thread_open ON goal_job(thread_id) WHERE status IN ('planning', 'running', 'blocked');
CREATE INDEX goal_job_active ON goal_job(status) WHERE status IN ('planning', 'running');
CREATE TABLE goal_item (
  job_id TEXT NOT NULL REFERENCES goal_job(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  evidence_json TEXT NOT NULL CHECK (length(evidence_json) <= 1000),
  status TEXT NOT NULL CHECK (status IN ('open', 'done', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_failure TEXT CHECK (last_failure IS NULL OR length(last_failure) <= 500),
  proof_json TEXT CHECK (proof_json IS NULL OR length(proof_json) <= 1000),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (job_id, position)
) STRICT;
CREATE TABLE goal_run (
  run_id TEXT PRIMARY KEY REFERENCES run(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES goal_job(id) ON DELETE CASCADE,
  position INTEGER
) STRICT;
CREATE INDEX goal_run_job ON goal_run(job_id);
`;

const down = `
DROP TABLE goal_run;
DROP TABLE goal_item;
DROP TABLE goal_job;
`;

export const SCHEMA_V16: Migration = { version: 16, name: 'jobs', up, down };
