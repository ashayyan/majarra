import type { Migration } from './migrations.js';

/**
 * God mode (2026-12-24): a session is a row that outlives the app, sealed so a changed row is seen,
 * and each thing it did, chose or parked is an entry of its report. A goal's steps say which
 * earlier steps they wait for, and keep what a parked one needs and what the person answered.
 * `machine_id` has no foreign key: a report must outlive a removed machine.
 */
const up = `
CREATE TABLE god_session (
  id TEXT PRIMARY KEY,
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('chat', 'bot')),
  thread_id TEXT REFERENCES thread(id) ON DELETE CASCADE,
  bot_id TEXT REFERENCES bot(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES goal_job(id) ON DELETE SET NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('pc', 'machine')),
  machine_id TEXT,
  started_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  left_ms INTEGER CHECK (left_ms IS NULL OR left_ms >= 0),
  until_job_end INTEGER NOT NULL CHECK (until_job_end IN (0, 1)),
  cap REAL NOT NULL CHECK (cap >= 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  spent REAL NOT NULL DEFAULT 0 CHECK (spent >= 0),
  status TEXT NOT NULL CHECK (status IN ('on', 'paused', 'ended')),
  ended TEXT CHECK (ended IS NULL OR ended IN ('done', 'window', 'person', 'kill_switch', 'app_closed', 'broken_seal')),
  ended_at TEXT,
  heartbeat_at TEXT NOT NULL,
  boot_id TEXT NOT NULL CHECK (length(boot_id) <= 100),
  app_version TEXT NOT NULL CHECK (length(app_version) <= 40),
  seal TEXT NOT NULL CHECK (length(seal) = 64),
  CHECK ((scope_kind = 'chat') = (thread_id IS NOT NULL)),
  CHECK ((scope_kind = 'bot') = (bot_id IS NOT NULL)),
  CHECK ((target_kind = 'machine') = (machine_id IS NOT NULL)),
  CHECK ((status = 'ended') = (ended IS NOT NULL))
) STRICT;
CREATE INDEX god_session_open ON god_session(status) WHERE status <> 'ended';
CREATE INDEX god_session_started ON god_session(started_at DESC);
CREATE INDEX god_session_thread ON god_session(thread_id) WHERE thread_id IS NOT NULL;
CREATE INDEX god_session_bot ON god_session(bot_id) WHERE bot_id IS NOT NULL;
CREATE INDEX god_session_job ON god_session(job_id) WHERE job_id IS NOT NULL;
CREATE TABLE god_entry (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES god_session(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('done', 'chose', 'parked', 'refused', 'sent_back', 'snapshot', 'changed', 'keeps_running', 'bought', 'sent')),
  thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  item_position INTEGER CHECK (item_position IS NULL OR item_position >= 0),
  text TEXT NOT NULL CHECK (length(text) <= 300),
  why TEXT CHECK (why IS NULL OR length(why) <= 300),
  parked TEXT CHECK (parked IS NULL OR parked IN ('login', 'captcha', 'payment', 'secret', 'connect', 'decision', 'stuck', 'step')),
  about TEXT CHECK (about IS NULL OR length(about) <= 200),
  page_url TEXT CHECK (page_url IS NULL OR length(page_url) <= 2048),
  fingerprint TEXT CHECK (fingerprint IS NULL OR length(fingerprint) = 64),
  answer TEXT CHECK (answer IS NULL OR answer IN ('allow', 'done', 'skip', 'text')),
  answer_text TEXT CHECK (answer_text IS NULL OR length(answer_text) <= 2000),
  snapshot_json TEXT CHECK (snapshot_json IS NULL OR (json_valid(snapshot_json) AND length(snapshot_json) <= 4000)),
  CHECK ((kind = 'parked') = (parked IS NOT NULL))
) STRICT;
CREATE INDEX god_entry_session ON god_entry(session_id, at);
CREATE INDEX god_entry_thread ON god_entry(thread_id) WHERE thread_id IS NOT NULL;
ALTER TABLE goal_item ADD COLUMN after_json TEXT NOT NULL DEFAULT '[]' CHECK (length(after_json) <= 1000);
ALTER TABLE goal_item ADD COLUMN parked_json TEXT CHECK (parked_json IS NULL OR length(parked_json) <= 1000);
ALTER TABLE goal_item ADD COLUMN answer TEXT CHECK (answer IS NULL OR length(answer) <= 2000);
`;

const down = `
ALTER TABLE goal_item DROP COLUMN answer;
ALTER TABLE goal_item DROP COLUMN parked_json;
ALTER TABLE goal_item DROP COLUMN after_json;
DROP TABLE god_entry;
DROP TABLE god_session;
`;

export const SCHEMA_V59: Migration = { version: 59, name: 'god-mode-sessions', up, down };
