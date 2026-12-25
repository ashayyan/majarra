import type { Migration } from './migrations.js';

/**
 * Orchestra (2026-12-24): a team has a style, quick answers and an ask limit; its runs and role
 * runs belong to a chat, take up to twelve roles and keep a live state; each run of a role's chat
 * is a turn. The two run tables are rebuilt because a CHECK cannot be altered in place: the role
 * runs are kept aside while their parent is dropped, or its cascade would empty them. A team run
 * still marked running becomes `interrupted`, since nothing runs while the store opens.
 * `down` turns `interrupted` and `refused` into `error` and drops the runs with no team and the
 * roles past the fifth, which the old CHECKs cannot hold.
 */
const up = `
ALTER TABLE model_team ADD COLUMN style TEXT NOT NULL DEFAULT 'work' CHECK (style IN ('work', 'compare'));
ALTER TABLE model_team ADD COLUMN quick INTEGER NOT NULL DEFAULT 0 CHECK (quick IN (0, 1));
ALTER TABLE model_team ADD COLUMN asks INTEGER NOT NULL DEFAULT 10 CHECK (asks BETWEEN 1 AND 30);
CREATE TABLE model_team_role_run_keep AS SELECT * FROM model_team_role_run;
DROP TABLE model_team_role_run;
CREATE TABLE model_team_run_v60 (
  id TEXT PRIMARY KEY,
  team_id TEXT REFERENCES model_team(id) ON DELETE SET NULL,
  thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  run_id TEXT REFERENCES run(id) ON DELETE SET NULL,
  team_json TEXT CHECK (team_json IS NULL OR (json_valid(team_json) AND length(team_json) <= 48000)),
  prompt_hash TEXT CHECK (prompt_hash IS NULL OR length(prompt_hash) = 64),
  asks_used INTEGER NOT NULL DEFAULT 0 CHECK (asks_used >= 0),
  kept_position INTEGER CHECK (kept_position IS NULL OR kept_position BETWEEN 0 AND 11),
  resumed_from TEXT REFERENCES model_team_run_v60(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'error', 'cancelled', 'budget', 'cap', 'sent_back_limit', 'interrupted', 'refused')),
  sent_back INTEGER NOT NULL DEFAULT 0 CHECK (sent_back >= 0),
  started_at TEXT NOT NULL,
  ended_at TEXT
) STRICT;
INSERT INTO model_team_run_v60 (id, team_id, status, sent_back, started_at, ended_at)
  SELECT id, team_id, CASE status WHEN 'running' THEN 'interrupted' ELSE status END, sent_back, started_at, COALESCE(ended_at, CASE status WHEN 'running' THEN started_at END) FROM model_team_run;
DROP TABLE model_team_run;
ALTER TABLE model_team_run_v60 RENAME TO model_team_run;
CREATE INDEX model_team_run_team ON model_team_run(team_id, started_at DESC);
CREATE INDEX model_team_run_thread ON model_team_run(thread_id, started_at DESC) WHERE thread_id IS NOT NULL;
CREATE INDEX model_team_run_run ON model_team_run(run_id) WHERE run_id IS NOT NULL;
CREATE INDEX model_team_run_resumed ON model_team_run(resumed_from) WHERE resumed_from IS NOT NULL;
CREATE TABLE model_team_role_run (
  team_run_id TEXT NOT NULL REFERENCES model_team_run(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 11),
  stage INTEGER CHECK (stage IS NULL OR stage BETWEEN 0 AND 11),
  role_json TEXT NOT NULL CHECK (length(role_json) <= 4000),
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  estimate_json TEXT NOT NULL CHECK (length(estimate_json) <= 4000),
  status TEXT NOT NULL CHECK (status IN ('not_started', 'running', 'done', 'error', 'cancelled', 'budget', 'cap', 'interrupted')),
  state TEXT NOT NULL CHECK (state IN ('waiting', 'working', 'needs_you', 'asking', 'done', 'sent_back', 'stopped', 'limit', 'failed')),
  cost_usd REAL CHECK (cost_usd IS NULL OR cost_usd >= 0),
  list_usd REAL CHECK (list_usd IS NULL OR list_usd >= 0),
  seconds REAL CHECK (seconds IS NULL OR seconds >= 0),
  turns INTEGER NOT NULL DEFAULT 0 CHECK (turns >= 0),
  PRIMARY KEY (team_run_id, position)
) STRICT;
INSERT INTO model_team_role_run (team_run_id, position, stage, role_json, thread_id, estimate_json, status, state, cost_usd, list_usd, seconds, turns)
  SELECT team_run_id, position, position, role_json, thread_id, estimate_json,
    CASE status WHEN 'running' THEN 'interrupted' ELSE status END,
    CASE status WHEN 'not_started' THEN 'waiting' WHEN 'done' THEN 'done' WHEN 'error' THEN 'failed' WHEN 'budget' THEN 'limit' WHEN 'cap' THEN 'limit' ELSE 'stopped' END,
    cost_usd, list_usd, seconds, turns FROM model_team_role_run_keep;
DROP TABLE model_team_role_run_keep;
CREATE INDEX model_team_role_run_thread ON model_team_role_run(thread_id);
CREATE TABLE model_team_turn (
  run_id TEXT PRIMARY KEY REFERENCES run(id) ON DELETE CASCADE,
  team_run_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  FOREIGN KEY (team_run_id, position) REFERENCES model_team_role_run(team_run_id, position) ON DELETE CASCADE
) STRICT;
CREATE INDEX model_team_turn_role ON model_team_turn(team_run_id, position);
ALTER TABLE thread ADD COLUMN team_id TEXT REFERENCES model_team(id) ON DELETE SET NULL;
ALTER TABLE thread ADD COLUMN fallbacks_json TEXT CHECK (fallbacks_json IS NULL OR length(fallbacks_json) <= 1000);
CREATE INDEX thread_team ON thread(team_id) WHERE team_id IS NOT NULL;
ALTER TABLE room ADD COLUMN pick TEXT NOT NULL DEFAULT 'lead' CHECK (pick IN ('lead', 'best'));
ALTER TABLE run ADD COLUMN why_json TEXT CHECK (why_json IS NULL OR length(why_json) <= 500);
`;

const down = `
ALTER TABLE run DROP COLUMN why_json;
ALTER TABLE room DROP COLUMN pick;
DROP INDEX thread_team;
ALTER TABLE thread DROP COLUMN fallbacks_json;
ALTER TABLE thread DROP COLUMN team_id;
DROP TABLE model_team_turn;
CREATE TABLE model_team_role_run_keep AS SELECT * FROM model_team_role_run
  WHERE position <= 4 AND team_run_id IN (SELECT id FROM model_team_run WHERE team_id IS NOT NULL);
DROP TABLE model_team_role_run;
CREATE TABLE model_team_run_v53 (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES model_team(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'error', 'cancelled', 'budget', 'cap', 'sent_back_limit')),
  sent_back INTEGER NOT NULL DEFAULT 0 CHECK (sent_back >= 0),
  started_at TEXT NOT NULL,
  ended_at TEXT
) STRICT;
INSERT INTO model_team_run_v53 (id, team_id, status, sent_back, started_at, ended_at)
  SELECT id, team_id, CASE status WHEN 'interrupted' THEN 'error' WHEN 'refused' THEN 'error' ELSE status END, sent_back, started_at, ended_at FROM model_team_run WHERE team_id IS NOT NULL;
DROP TABLE model_team_run;
ALTER TABLE model_team_run_v53 RENAME TO model_team_run;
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
INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, cost_usd, list_usd, seconds, turns)
  SELECT team_run_id, position, role_json, thread_id, estimate_json, CASE status WHEN 'interrupted' THEN 'error' ELSE status END, cost_usd, list_usd, seconds, turns FROM model_team_role_run_keep;
DROP TABLE model_team_role_run_keep;
ALTER TABLE model_team DROP COLUMN asks;
ALTER TABLE model_team DROP COLUMN quick;
ALTER TABLE model_team DROP COLUMN style;
`;

export const SCHEMA_V60: Migration = { version: 60, name: 'orchestra', up, down };
