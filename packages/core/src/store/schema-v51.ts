import type { Migration } from './migrations.js';

/**
 * Model teams (2026-12-17): the person's own orchestrator mode.
 *
 * - `thread.engine`, `thread.effort`: a chat's own engine and effort, picked when it started (a
 *   team role's chat). Absent: the bot's engine and the engine's default effort.
 * - `run.effort`: the effort a run used, so estimates read past runs of the same engine, model and
 *   effort. Index `run_engine_started` serves that read.
 * - `model_team`: a saved team: a name, the bot every role works as, and its roles as JSON (kind,
 *   label, engine, model, effort, cap; never a key).
 * - `model_team_run`, `model_team_role_run`: each run of a team and, per role, the estimate shown
 *   before it and what it really cost and took.
 *
 * Self-contained so it can be renumbered at merge. `down` drops all of it.
 */
const up = `
ALTER TABLE thread ADD COLUMN engine TEXT CHECK (engine IS NULL OR length(engine) BETWEEN 1 AND 64);
ALTER TABLE thread ADD COLUMN effort TEXT CHECK (effort IS NULL OR effort IN ('low', 'medium', 'high', 'max'));
ALTER TABLE run ADD COLUMN effort TEXT CHECK (effort IS NULL OR effort IN ('low', 'medium', 'high', 'max'));
CREATE INDEX run_engine_started ON run(engine, started_at);
CREATE TABLE model_team (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  bot_id TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  roles_json TEXT NOT NULL CHECK (length(roles_json) <= 20000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE model_team_run (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES model_team(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'error', 'cancelled', 'budget', 'cap', 'sent_back_limit')),
  sent_back INTEGER NOT NULL DEFAULT 0 CHECK (sent_back >= 0),
  started_at TEXT NOT NULL,
  ended_at TEXT
) STRICT;
CREATE INDEX model_team_run_team ON model_team_run(team_id, started_at DESC);
CREATE TABLE model_team_role_run (
  team_run_id TEXT NOT NULL REFERENCES model_team_run(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 4),
  role_json TEXT NOT NULL CHECK (length(role_json) <= 4000),
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  estimate_json TEXT NOT NULL CHECK (length(estimate_json) <= 4000),
  status TEXT NOT NULL CHECK (status IN ('not_started', 'running', 'done', 'error', 'cancelled', 'budget', 'cap')),
  cost_usd REAL CHECK (cost_usd IS NULL OR cost_usd >= 0),
  list_usd REAL CHECK (list_usd IS NULL OR list_usd >= 0),
  seconds REAL CHECK (seconds IS NULL OR seconds >= 0),
  turns INTEGER NOT NULL DEFAULT 0 CHECK (turns >= 0),
  PRIMARY KEY (team_run_id, position)
) STRICT;
`;

const down = `
DROP TABLE model_team_role_run;
DROP INDEX model_team_run_team;
DROP TABLE model_team_run;
DROP TABLE model_team;
DROP INDEX run_engine_started;
ALTER TABLE run DROP COLUMN effort;
ALTER TABLE thread DROP COLUMN effort;
ALTER TABLE thread DROP COLUMN engine;
`;

export const SCHEMA_V51: Migration = { version: 51, name: 'model-teams', up, down };
