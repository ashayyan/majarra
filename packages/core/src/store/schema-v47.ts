import type { Migration } from './migrations.js';

/**
 * P7-B1 (event-sourced runs): `run_event`, an append-only log of everything a chat's runs write,
 * numbered 1, 2, 3… per chat (`seq`). Replaying it rebuilds the chat (store/run-events.ts).
 *
 * The events are appended by triggers on the tables the runs already write, in the same statement,
 * so the log can never disagree with them and no writer can forget it:
 * - `message`: a message row (the person's, a reply's first words, any other role);
 *   `text`: more words on a reply (`append`, or the whole `text` when it was replaced);
 *   `message_bot`: a reply lost its bot (a deleted bot).
 * - `run_start` and `run_status`: a run row and each change of its status (done, error, cancelled),
 *   with the error code only: an engine's error message may quote stderr and is never kept.
 * - `tool_call`, `tool_status`, `approval_request`: a tool row (its input exactly as stored,
 *   already redacted by the policy engine), each change of its status, and its risk when asked.
 * - `usage`: a usage row of the run, by id only; the counts stay in `usage_event`.
 * Message text is kept as the message table keeps it. `copied` = 1 marks events a fork took from its
 * source chat as a record (their runs and tools are not the copy's). The log cannot be edited, nor
 * pruned while its chat lives; deleting the chat deletes its log (cascade), like its messages.
 * Chats written before this migration are backfilled from their rows, in time order.
 * Self-contained so it can be renumbered at merge. `down` drops all of it.
 */

/** The next number in the chat's log. */
const nextSeq = (thread: string): string => `(SELECT COALESCE(MAX(seq), 0) + 1 FROM run_event WHERE thread_id = ${thread})`;
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const append = (thread: string, kind: string, runId: string, payload: string): string =>
  `INSERT INTO run_event (thread_id, seq, kind, run_id, payload, at) VALUES (${thread}, ${nextSeq(thread)}, '${kind}', ${runId}, ${payload}, ${NOW});`;
const RUN_THREAD = '(SELECT thread_id FROM run WHERE id = new.run_id)';

const MESSAGE = (r: string): string =>
  `json_object('id', ${r}.id, 'role', ${r}.role, 'botId', ${r}.bot_id, 'text', ${r}.text, 'createdAt', ${r}.created_at)`;
const RUN_START = (r: string): string =>
  `json_object('id', ${r}.id, 'botId', ${r}.bot_id, 'engine', ${r}.engine, 'model', ${r}.model, 'status', ${r}.status, 'startedAt', ${r}.started_at)`;
const TOOL_CALL = (r: string): string =>
  `json_object('id', ${r}.id, 'tool', ${r}.tool, 'input', ${r}.input_json, 'risk', ${r}.risk_class, 'status', ${r}.status, 'createdAt', ${r}.created_at)`;

const up = `
CREATE TABLE run_event (
  id INTEGER PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('message', 'text', 'message_bot', 'run_start', 'run_status', 'tool_call', 'tool_status', 'approval_request', 'usage')),
  run_id TEXT,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  copied INTEGER NOT NULL DEFAULT 0 CHECK (copied IN (0, 1)),
  at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX run_event_seq ON run_event(thread_id, seq);

INSERT INTO run_event (thread_id, seq, kind, run_id, payload, at)
SELECT thread_id, ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY at, k, r), kind, run_id, payload, at FROM (
  SELECT thread_id, 'run_start' AS kind, id AS run_id, ${RUN_START('run')} AS payload, started_at AS at, 0 AS k, rowid AS r FROM run
  UNION ALL
  SELECT thread_id, 'message', run_id, ${MESSAGE('message')}, created_at, 1, rowid FROM message
  UNION ALL
  SELECT run.thread_id, 'tool_call', tool_run.run_id, ${TOOL_CALL('tool_run')}, tool_run.created_at, 2, tool_run.rowid
  FROM tool_run JOIN run ON run.id = tool_run.run_id
);

CREATE TRIGGER run_event_no_update BEFORE UPDATE ON run_event BEGIN
  SELECT RAISE(ABORT, 'run_event is append-only');
END;
CREATE TRIGGER run_event_no_delete BEFORE DELETE ON run_event
WHEN EXISTS (SELECT 1 FROM thread WHERE id = old.thread_id) BEGIN
  SELECT RAISE(ABORT, 'run_event is append-only');
END;

CREATE TRIGGER run_event_message AFTER INSERT ON message BEGIN
  ${append('new.thread_id', 'message', 'new.run_id', MESSAGE('new'))}
END;
CREATE TRIGGER run_event_text AFTER UPDATE OF text ON message WHEN new.text IS NOT old.text BEGIN
  ${append(
    'new.thread_id',
    'text',
    'new.run_id',
    `CASE WHEN substr(new.text, 1, length(old.text)) = old.text
       THEN json_object('id', new.id, 'append', substr(new.text, length(old.text) + 1))
       ELSE json_object('id', new.id, 'text', new.text) END`,
  )}
END;
CREATE TRIGGER run_event_message_bot AFTER UPDATE OF bot_id ON message WHEN new.bot_id IS NOT old.bot_id BEGIN
  ${append('new.thread_id', 'message_bot', 'new.run_id', "json_object('id', new.id, 'botId', new.bot_id)")}
END;
CREATE TRIGGER run_event_run_start AFTER INSERT ON run BEGIN
  ${append('new.thread_id', 'run_start', 'new.id', RUN_START('new'))}
END;
CREATE TRIGGER run_event_run_status AFTER UPDATE OF status ON run WHEN new.status IS NOT old.status BEGIN
  ${append('new.thread_id', 'run_status', 'new.id', "json_object('id', new.id, 'status', new.status, 'errorCode', new.error_code)")}
END;
CREATE TRIGGER run_event_tool_call AFTER INSERT ON tool_run BEGIN
  ${append(RUN_THREAD, 'tool_call', 'new.run_id', TOOL_CALL('new'))}
END;
CREATE TRIGGER run_event_tool_status AFTER UPDATE OF status ON tool_run WHEN new.status IS NOT old.status BEGIN
  ${append(RUN_THREAD, 'tool_status', 'new.run_id', "json_object('id', new.id, 'status', new.status)")}
END;
CREATE TRIGGER run_event_approval AFTER UPDATE OF risk_class ON tool_run WHEN new.risk_class IS NOT old.risk_class BEGIN
  ${append(RUN_THREAD, 'approval_request', 'new.run_id', "json_object('id', new.id, 'risk', new.risk_class)")}
END;
CREATE TRIGGER run_event_usage AFTER INSERT ON usage_event
WHEN new.run_id IS NOT NULL AND EXISTS (SELECT 1 FROM run WHERE id = new.run_id) BEGIN
  ${append(RUN_THREAD, 'usage', 'new.run_id', "json_object('id', new.id)")}
END;
`;

const down = `
DROP TRIGGER run_event_usage;
DROP TRIGGER run_event_approval;
DROP TRIGGER run_event_tool_status;
DROP TRIGGER run_event_tool_call;
DROP TRIGGER run_event_run_status;
DROP TRIGGER run_event_run_start;
DROP TRIGGER run_event_message_bot;
DROP TRIGGER run_event_text;
DROP TRIGGER run_event_message;
DROP TRIGGER run_event_no_delete;
DROP TRIGGER run_event_no_update;
DROP TABLE run_event;
`;

export const SCHEMA_V47: Migration = { version: 47, name: 'run-event-log', up, down };
