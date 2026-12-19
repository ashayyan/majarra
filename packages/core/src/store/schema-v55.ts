import type { Migration } from './migrations.js';

/**
 * Subscriptions (owner, 2026-12-19): three more account kinds for the person's own plans signed in
 * with the vendor's CLI: `google_plan` (Google Antigravity), `grok_plan` (Grok Build) and
 * `cursor_plan` (Cursor). A CHECK cannot be altered in place, so `account` is rebuilt with every
 * row and id kept. Its children (`account_order`, `account_reading`) reference it with ON DELETE
 * CASCADE and foreign keys are on, so dropping the old table empties them: their rows are kept
 * aside first and put back once the new table has the old name.
 * Self-contained so it can be renumbered at merge. `down` drops the accounts of the new kinds.
 */
const accountTable = (name: string, kinds: string): string => `
CREATE TABLE ${name} (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN (${kinds})),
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
) STRICT;`;

const OLD_KINDS = `'claude_plan', 'codex_plan', 'copilot', 'devin', 'api_key', 'local'`;
const NEW_KINDS = `${OLD_KINDS}, 'google_plan', 'grok_plan', 'cursor_plan'`;
const COLUMNS = 'id, kind, engine, label, plan_name, limit_percent, cap_usd, cap_tokens, own_profile, needs_sign_in, position, created_at';

const rebuild = (name: string, kinds: string, where: string): string => `
${accountTable(name, kinds)}
INSERT INTO ${name} (${COLUMNS}) SELECT ${COLUMNS} FROM account ${where};
CREATE TABLE account_order_keep AS SELECT scope, account_id, position FROM account_order
  WHERE account_id IN (SELECT id FROM ${name});
CREATE TABLE account_reading_keep AS SELECT account_id, used_percent, resets_at, limited, reported_at FROM account_reading
  WHERE account_id IN (SELECT id FROM ${name});
DROP TABLE account;
ALTER TABLE ${name} RENAME TO account;
INSERT INTO account_order (scope, account_id, position) SELECT scope, account_id, position FROM account_order_keep;
INSERT INTO account_reading (account_id, used_percent, resets_at, limited, reported_at)
  SELECT account_id, used_percent, resets_at, limited, reported_at FROM account_reading_keep;
DROP TABLE account_order_keep;
DROP TABLE account_reading_keep;
`;

const up = rebuild('account_v55', NEW_KINDS, '');
const down = rebuild('account_v54', OLD_KINDS, `WHERE kind IN (${OLD_KINDS})`);

export const SCHEMA_V55: Migration = { version: 55, name: 'subscription-accounts', up, down };
