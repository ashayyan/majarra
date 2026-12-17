import type { Migration } from './migrations.js';

/**
 * Accounts and handover (owner, 2026-12-17).
 *
 * - `account`: each AI account the person connected: its kind and engine, the person's own name
 *   for it and plan name, its limit (50-100%, default 90), optional monthly caps (USD, tokens)
 *   for accounts whose tool reports no usage, whether it runs with its own config folder, and
 *   whether its last run was refused sign-in. Never an e-mail, a key or a token.
 * - `account_order`: a bot's own order (scope = bot id); the global order is `account.position`.
 * - `account_reading`: what a profile's tool last said about its plan window (as engine_plan_state).
 * - `thread_account`: the account a chat runs on, a handover waiting for its next turn, and a
 *   switch waiting for the person's yes (ask before switching), and a "not now" that holds until
 *   the account is full.
 * - `account_switch`: each switch, for the chat's notice; the handover file's path stays here.
 * - `run.account_id`: the account a run ran on (NULL for runs before accounts, or with none).
 *
 * Self-contained so it can be renumbered at merge. `down` drops it all.
 */
const up = `
CREATE TABLE account (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('claude_plan', 'codex_plan', 'copilot', 'devin', 'api_key', 'local')),
  engine TEXT NOT NULL CHECK (length(engine) BETWEEN 1 AND 64),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 40),
  plan_name TEXT CHECK (plan_name IS NULL OR length(plan_name) BETWEEN 1 AND 40),
  limit_percent INTEGER NOT NULL DEFAULT 90 CHECK (limit_percent BETWEEN 50 AND 100),
  cap_usd REAL CHECK (cap_usd IS NULL OR (cap_usd >= 0 AND cap_usd <= 100000)),
  cap_tokens INTEGER CHECK (cap_tokens IS NULL OR cap_tokens >= 0),
  own_profile INTEGER NOT NULL DEFAULT 0 CHECK (own_profile IN (0, 1)),
  needs_sign_in INTEGER NOT NULL DEFAULT 0 CHECK (needs_sign_in IN (0, 1)),
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE TABLE account_order (
  scope TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (scope, account_id)
) STRICT;
CREATE TABLE account_reading (
  account_id TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE,
  used_percent REAL,
  resets_at INTEGER,
  limited INTEGER NOT NULL DEFAULT 0 CHECK (limited IN (0, 1)),
  reported_at INTEGER NOT NULL
) STRICT;
CREATE TABLE thread_account (
  thread_id TEXT PRIMARY KEY REFERENCES thread(id) ON DELETE CASCADE,
  account_id TEXT,
  pending_handover TEXT CHECK (pending_handover IS NULL OR length(pending_handover) <= 40000),
  ask_from TEXT,
  ask_to TEXT,
  ask_percent INTEGER,
  ask_declined INTEGER NOT NULL DEFAULT 0 CHECK (ask_declined IN (0, 1)),
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE account_switch (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  from_account TEXT,
  to_account TEXT,
  from_label TEXT NOT NULL,
  to_label TEXT NOT NULL,
  percent INTEGER NOT NULL CHECK (percent BETWEEN 0 AND 100),
  handover_path TEXT,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX account_switch_thread ON account_switch(thread_id, created_at);
ALTER TABLE run ADD COLUMN account_id TEXT;
CREATE INDEX run_account ON run(account_id) WHERE account_id IS NOT NULL;
`;

const down = `
DROP INDEX run_account;
ALTER TABLE run DROP COLUMN account_id;
DROP TABLE account_switch;
DROP TABLE thread_account;
DROP TABLE account_reading;
DROP TABLE account_order;
DROP TABLE account;
`;

export const SCHEMA_V51: Migration = { version: 51, name: 'accounts-handover', up, down };
