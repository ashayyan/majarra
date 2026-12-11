import type { DatabaseSync } from 'node:sqlite';
import { AUDIT_SUMMARY_MAX, type AuditEvent, type AuditKind } from '@majarra/shared';
import { patternRedactor, type Redactor } from '../secrets/redact.js';

export interface AuditLogOptions {
  db: DatabaseSync;
  /** Masks secrets in every summary. Default: token shapes only (patternRedactor). */
  redactor?: Redactor;
  now?: () => Date;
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

  constructor(options: AuditLogOptions) {
    this.#db = options.db;
    this.#redactor = options.redactor ?? patternRedactor;
    this.#now = options.now ?? (() => new Date());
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
      this.#db
        .prepare(
          'INSERT INTO audit_event (at, kind, thread_id, run_id, bot_id, room_id, summary) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(this.#now().toISOString(), entry.kind, threadId, runId, botId, entry.roomId ?? null, summary);
      return true;
    } catch {
      return false;
    }
  }

  /** One page, newest first: `limit` entries, or the `limit` just older than entry `before`. */
  list(page: { limit: number; before?: number | undefined }): AuditPage {
    const rows = (
      page.before === undefined
        ? this.#db
            .prepare('SELECT id, at, kind, thread_id, run_id, bot_id, room_id, summary FROM audit_event ORDER BY id DESC LIMIT ?')
            .all(page.limit + 1)
        : this.#db
            .prepare(
              'SELECT id, at, kind, thread_id, run_id, bot_id, room_id, summary FROM audit_event WHERE id < ? ORDER BY id DESC LIMIT ?',
            )
            .all(page.before, page.limit + 1)
    ) as unknown as Row[];
    return {
      events: rows.slice(0, page.limit).map((r) => ({
        id: r.id,
        at: r.at,
        kind: r.kind,
        threadId: r.thread_id,
        runId: r.run_id,
        botId: r.bot_id,
        roomId: r.room_id,
        summary: r.summary,
      })),
      hasMore: rows.length > page.limit,
    };
  }
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
