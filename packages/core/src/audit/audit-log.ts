import type { DatabaseSync } from 'node:sqlite';
import { AUDIT_SUMMARY_MAX, type AuditEvent, type AuditKind } from '@majarra/shared';
import { patternRedactor, type Redactor } from '../secrets/redact.js';

export interface AuditLogOptions {
  db: DatabaseSync;
  /** Masks secrets in every summary. Default: token shapes only (patternRedactor). */
  redactor?: Redactor;
  now?: () => Date;
  /**
   * P4-F1: called with each entry once it is stored (redacted, as list() reads it), so main can
   * push it to the logbook. A listener that throws is ignored: the entry is already written.
   */
  onRecord?: (event: AuditEvent) => void;
}

/** P4-F1 filters: only these kinds, only entries naming this bot. Left out: all. */
export interface AuditListFilter {
  readonly kinds?: readonly AuditKind[] | undefined;
  readonly botId?: string | undefined;
}

export interface AuditRecord {
  readonly kind: AuditKind;
  /** Short text: a tool name and target, a label, a name. Redacted and cut before it is stored. */
  readonly summary: string;
  readonly threadId?: string | null;
  /** With a run and no thread, the run's thread and bot are filled in from the run row. */
  readonly runId?: string | null;
  readonly botId?: string | null;
  readonly roomId?: string | null;
}

export interface AuditPage {
  readonly events: AuditEvent[];
  readonly hasMore: boolean;
}

interface Row {
  id: number;
  at: string;
  kind: AuditKind;
  thread_id: string | null;
  run_id: string | null;
  bot_id: string | null;
  room_id: string | null;
  summary: string;
}

/**
 * Append-only audit log (P4-B3) over audit_event: tool calls, approval decisions, run stops,
 * secret saves and deletes, bot and room changes. The table's triggers refuse UPDATE and DELETE;
 * this class only inserts and reads. Summaries pass through the redactor before they are stored,
 * whitespace collapsed and cut to AUDIT_SUMMARY_MAX, so no secret value is ever written here.
 * Recording never throws: an audit write that fails must not take a run or a handler down.
 */
export class AuditLog {
  readonly #db: DatabaseSync;
  readonly #redactor: Redactor;
  readonly #now: () => Date;
  readonly #onRecord: ((event: AuditEvent) => void) | undefined;

  constructor(options: AuditLogOptions) {
    this.#db = options.db;
    this.#redactor = options.redactor ?? patternRedactor;
    this.#now = options.now ?? (() => new Date());
    this.#onRecord = options.onRecord;
  }

  /** Append one entry. False when nothing could be written (store closed or failing). */
  record(entry: AuditRecord): boolean {
    try {
      let threadId = entry.threadId ?? null;
      let botId = entry.botId ?? null;
      const runId = entry.runId ?? null;
      if (runId !== null && threadId === null) {
        const run = this.#db.prepare('SELECT thread_id, bot_id FROM run WHERE id = ?').get(runId) as
          | { thread_id: string; bot_id: string | null }
          | undefined;
        threadId = run?.thread_id ?? null;
        botId ??= run?.bot_id ?? null;
      }
      // Redact first, then cut: a cut before redaction could leave half a token unmatched.
      const summary = cut(this.#redactor.text(entry.summary).replace(/\s+/g, ' ').trim(), AUDIT_SUMMARY_MAX);
      const at = this.#now().toISOString();
      const roomId = entry.roomId ?? null;
      const result = this.#db
        .prepare(
          'INSERT INTO audit_event (at, kind, thread_id, run_id, bot_id, room_id, summary) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(at, entry.kind, threadId, runId, botId, roomId, summary);
      if (this.#onRecord) {
        try {
          this.#onRecord({ id: Number(result.lastInsertRowid), at, kind: entry.kind, threadId, runId, botId, roomId, summary });
        } catch {
          // The entry is stored; a failing listener only misses one live line.
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * One page, newest first: `limit` entries, or the `limit` just older than entry `before`; with
   * P4-F1 filters, only the kinds and the bot asked for (a page is still `limit` matching entries).
   */
  list(page: { limit: number; before?: number | undefined } & AuditListFilter): AuditPage {
    const { where, params } = conditions({ before: page.before, kinds: page.kinds, botId: page.botId });
    const rows = this.#db
      .prepare(`SELECT ${COLUMNS} FROM audit_event${where} ORDER BY id DESC LIMIT ?`)
      .all(...params, page.limit + 1) as unknown as Row[];
    return { events: rows.slice(0, page.limit).map(toEvent), hasMore: rows.length > page.limit };
  }

  /**
   * P4-F1 export: the entries from id `from` to `through` (both included) that pass the filters,
   * newest first, at most `max`. Reads only.
   */
  range(window: { from: number; through: number; max: number } & AuditListFilter): AuditEvent[] {
    const { where, params } = conditions({ from: window.from, through: window.through, kinds: window.kinds, botId: window.botId });
    const rows = this.#db
      .prepare(`SELECT ${COLUMNS} FROM audit_event${where} ORDER BY id DESC LIMIT ?`)
      .all(...params, window.max) as unknown as Row[];
    return rows.map(toEvent);
  }
}

const COLUMNS = 'id, at, kind, thread_id, run_id, bot_id, room_id, summary';

/** WHERE clause and its bound values; every value is a parameter, never spliced into the SQL. */
function conditions(c: {
  before?: number | undefined;
  from?: number | undefined;
  through?: number | undefined;
  kinds?: readonly AuditKind[] | undefined;
  botId?: string | undefined;
}): { where: string; params: (string | number)[] } {
  const parts: string[] = [];
  const params: (string | number)[] = [];
  if (c.before !== undefined) {
    parts.push('id < ?');
    params.push(c.before);
  }
  if (c.from !== undefined) {
    parts.push('id >= ?');
    params.push(c.from);
  }
  if (c.through !== undefined) {
    parts.push('id <= ?');
    params.push(c.through);
  }
  if (c.kinds !== undefined && c.kinds.length > 0) {
    parts.push(`kind IN (${c.kinds.map(() => '?').join(', ')})`);
    params.push(...c.kinds);
  }
  if (c.botId !== undefined) {
    parts.push('bot_id = ?');
    params.push(c.botId);
  }
  return { where: parts.length === 0 ? '' : ` WHERE ${parts.join(' AND ')}`, params };
}

function toEvent(r: Row): AuditEvent {
  return {
    id: r.id,
    at: r.at,
    kind: r.kind,
    threadId: r.thread_id,
    runId: r.run_id,
    botId: r.bot_id,
    roomId: r.room_id,
    summary: r.summary,
  };
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
