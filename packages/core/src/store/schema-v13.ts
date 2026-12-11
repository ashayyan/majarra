import type { DatabaseSync } from 'node:sqlite';
import { redactSecrets, redactValue } from '../secrets/redact.js';
import type { Migration } from './migrations.js';

/**
 * P4-B3: the audit log, and secrets redacted from what was stored before redaction existed.
 *
 * - `audit_event`: append-only record of tool calls, approval decisions, run stops, secret saves
 *   and deletes, and bot and room changes. `summary` is redacted text (tool name and a redacted
 *   target, a secret's label, a bot's name), never a raw value. No foreign keys on purpose: rows
 *   outlive the threads, runs, bots and rooms they name, and a cascading delete or SET NULL would
 *   hit the no-delete / no-update triggers and fail the parent's delete. There is no retention
 *   purge: the log is kept for good (a purge would need its own migration that drops the
 *   delete trigger for one statement).
 * - Data step: every stored tool_run.input_json, and thread_summary's summary and index (P2-B4),
 *   pass through the token-shape redactor once. Known SecretStore values cannot be masked here
 *   (the vault needs Electron safeStorage, which migrations do not have); new rows are written
 *   through the full redactor, and tool.get redacts with known values on the way out.
 *
 * Self-contained (one table of its own, plus a rewrite of existing rows) so it can be renumbered
 * at merge. `down` drops the audit log; the redaction is not undone.
 */
const up = `
CREATE TABLE audit_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN (
    'tool_call', 'approval_decision', 'run_stop', 'secret_put', 'secret_delete', 'bot_change', 'room_change'
  )),
  thread_id TEXT,
  run_id TEXT,
  bot_id TEXT,
  room_id TEXT,
  summary TEXT NOT NULL CHECK (length(summary) <= 500)
) STRICT;
CREATE INDEX audit_event_thread ON audit_event(thread_id) WHERE thread_id IS NOT NULL;
CREATE TRIGGER audit_event_no_update BEFORE UPDATE ON audit_event BEGIN
  SELECT RAISE(ABORT, 'audit_event is append-only');
END;
CREATE TRIGGER audit_event_no_delete BEFORE DELETE ON audit_event BEGIN
  SELECT RAISE(ABORT, 'audit_event is append-only');
END;
`;

const down = `
DROP TABLE audit_event;
`;

/** Stored JSON redacted structurally (stays valid JSON); text that is not JSON redacted as text. */
function redactStored(text: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return redactSecrets(text);
  }
  return JSON.stringify(redactValue(parsed));
}

function redactExisting(db: DatabaseSync): void {
  const tools = db.prepare('SELECT id, input_json FROM tool_run WHERE input_json IS NOT NULL').all() as {
    id: string;
    input_json: string;
  }[];
  const updateTool = db.prepare('UPDATE tool_run SET input_json = ? WHERE id = ?');
  for (const row of tools) {
    const redacted = redactStored(row.input_json);
    if (redacted !== row.input_json) updateTool.run(redacted, row.id);
  }

  const summaries = db.prepare('SELECT thread_id, scope_key, summary, index_json FROM thread_summary').all() as {
    thread_id: string;
    scope_key: string;
    summary: string;
    index_json: string;
  }[];
  const updateSummary = db.prepare(
    'UPDATE thread_summary SET summary = ?, index_json = ? WHERE thread_id = ? AND scope_key = ?',
  );
  for (const row of summaries) {
    const summary = redactSecrets(row.summary);
    const index = redactStored(row.index_json);
    if (summary !== row.summary || index !== row.index_json) updateSummary.run(summary, index, row.thread_id, row.scope_key);
  }
}

export const SCHEMA_V13: Migration = { version: 13, name: 'audit-log', up, down, data: redactExisting };
