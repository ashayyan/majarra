import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { toolTarget, type MessageRole, type ThreadMessage, type ThreadSummary, type ToolRunStatus, type ToolSummary } from '@majarra/shared';
import { threadTaintedIn } from '../policy/policy-engine.js';
import { patternRedactor, type Redactor } from '../secrets/redact.js';
import {
  ThreadForkError,
  ThreadNotFoundError,
  storedInput,
  toMessage,
  toSummary,
  type MessageRow,
  type ThreadRow,
} from './threads.js';

/** What a chat's log holds (schema-v47.ts says what writes each kind). */
export type RunEventKind =
  | 'message'
  | 'text'
  | 'message_bot'
  | 'run_start'
  | 'run_status'
  | 'tool_call'
  | 'tool_status'
  | 'approval_request'
  | 'usage';

/** One event of a chat's log, numbered from 1 within the chat. */
export interface RunEvent {
  readonly seq: number;
  readonly kind: RunEventKind;
  readonly runId: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
  /** Taken from the source chat by a fork: a record only, its runs and tools are not this chat's. */
  readonly copied: boolean;
}

/** A chat rebuilt from its log: the messages it shows (tools included) and each run's status. */
export interface ThreadReplay {
  readonly messages: ThreadMessage[];
  readonly runs: { readonly id: string; readonly status: string }[];
}

export interface RunEventLogOptions {
  now?: () => Date;
  newId?: () => string;
  /** Masks secrets in tool inputs on their way out, as ThreadStore does. Default: token shapes only. */
  redactor?: Redactor;
}

interface EventRow {
  seq: number;
  kind: RunEventKind;
  run_id: string | null;
  payload: string;
  copied: number;
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/**
 * P7-B1 event-sourced runs. The log is written by triggers (schema-v47.ts); this reads it back:
 * `replay` rebuilds a chat from its events alone, and `forkAt` starts a new chat holding events
 * 1..N of another. Nothing here logs; every query is parameterized.
 */
export class RunEventLog {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #redactor: Redactor;

  constructor(db: DatabaseSync, options: RunEventLogOptions = {}) {
    this.#db = db;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? (() => randomUUID());
    this.#redactor = options.redactor ?? patternRedactor;
  }

  /** The chat's events in order, up to and including `upTo` when given. */
  events(threadId: string, upTo?: number): RunEvent[] {
    const rows = this.#db
      .prepare('SELECT seq, kind, run_id, payload, copied FROM run_event WHERE thread_id = ? AND seq <= ? ORDER BY seq')
      .all(threadId, upTo ?? Number.MAX_SAFE_INTEGER) as unknown as EventRow[];
    return rows.map((r) => ({
      seq: r.seq,
      kind: r.kind,
      runId: r.run_id,
      payload: JSON.parse(r.payload) as Record<string, unknown>,
      copied: r.copied === 1,
    }));
  }

  /**
   * The chat as its events (1..upTo, or all) say it is, without reading the message, run or tool
   * tables: equal to ThreadStore.get's messages and to the run rows' statuses. Messages are ordered
   * as the store orders them (time, then the order they were written), and each run's tools go
   * under its last reply, with their inputs redacted on the way out like the store's.
   */
  replay(threadId: string, upTo?: number): ThreadReplay {
    const messages = new Map<string, { row: MessageRow; seq: number }>();
    const runs = new Map<string, { status: string }>();
    const tools = new Map<string, { runId: string; name: string; input: string | null; status: ToolRunStatus; createdAt: string; seq: number }>();
    for (const e of this.events(threadId, upTo)) {
      const p = e.payload;
      const id = str(p['id']);
      if (id === null) continue;
      switch (e.kind) {
        case 'message':
          messages.set(id, {
            seq: e.seq,
            row: {
              id,
              thread_id: threadId,
              run_id: e.runId,
              bot_id: str(p['botId']),
              role: p['role'] as MessageRole,
              text: str(p['text']) ?? '',
              created_at: str(p['createdAt']) ?? '',
            },
          });
          continue;
        case 'text': {
          const m = messages.get(id);
          if (!m) continue;
          const added = str(p['append']);
          m.row.text = added !== null ? m.row.text + added : (str(p['text']) ?? '');
          continue;
        }
        case 'message_bot': {
          const m = messages.get(id);
          if (m) m.row.bot_id = str(p['botId']);
          continue;
        }
        default:
          break;
      }
      // A fork keeps its source's run events as a record only.
      if (e.copied) continue;
      switch (e.kind) {
        case 'run_start':
          runs.set(id, { status: str(p['status']) ?? 'running' });
          break;
        case 'run_status': {
          const r = runs.get(id);
          if (r) r.status = str(p['status']) ?? r.status;
          break;
        }
        case 'tool_call':
          if (e.runId === null) break;
          tools.set(id, {
            runId: e.runId,
            name: str(p['tool']) ?? '',
            input: str(p['input']),
            status: p['status'] as ToolRunStatus,
            createdAt: str(p['createdAt']) ?? '',
            seq: e.seq,
          });
          break;
        case 'tool_status': {
          const t = tools.get(id);
          if (t) t.status = p['status'] as ToolRunStatus;
          break;
        }
        default:
          // approval_request (the risk) and usage (by id) change nothing the chat shows.
          break;
      }
    }

    const ordered = [...messages.values()].sort((a, b) =>
      a.row.created_at < b.row.created_at ? -1 : a.row.created_at > b.row.created_at ? 1 : a.seq - b.seq,
    );
    const lastReply = new Map<string, number>();
    ordered.forEach(({ row }, i) => {
      if (row.role === 'assistant' && row.run_id) lastReply.set(row.run_id, i);
    });
    const byRun = new Map<string, ToolSummary[]>();
    const toolList = [...tools.entries()].sort(([, a], [, b]) =>
      a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.seq - b.seq,
    );
    for (const [id, t] of toolList) {
      const input = storedInput(t.input);
      const list = byRun.get(t.runId) ?? [];
      list.push({ id, name: t.name, target: toolTarget(input === undefined ? undefined : this.#redactor.value(input)), status: t.status });
      byRun.set(t.runId, list);
    }
    return {
      messages: ordered.map(({ row }, i) => {
        const message = toMessage(row);
        const list = row.run_id && lastReply.get(row.run_id) === i ? byRun.get(row.run_id) : undefined;
        return list ? { ...message, tools: list } : message;
      }),
      runs: [...runs.entries()].map(([id, r]) => ({ id, status: r.status })),
    };
  }

  /**
   * A new chat whose log is events 1..`seq` of this one, in the same order and numbers. Messages
   * and their words are written again as the copy's own (new ids, so replaying the copy gives the
   * words its source had at event N); the source's run, tool and usage events are kept as copied
   * records: like "edit from here", the copy has no runs, tools or approvals of its own. The copy
   * keeps the chat's bot, mode and model, and the outside-content mark of a chat that read outside
   * content. The source is untouched. One transaction.
   * Throws ThreadNotFoundError, or ThreadForkError ROOM, BOT_GONE or EVENT_NOT_FOUND.
   */
  forkAt(input: { threadId: string; seq: number }): ThreadSummary {
    const source = this.#db
      .prepare('SELECT id, title, bot_id, room_id, mode, model, untrusted_at FROM thread WHERE id = ?')
      .get(input.threadId) as (ThreadRow & { untrusted_at: string | null }) | undefined;
    if (!source) throw new ThreadNotFoundError();
    if (source.room_id !== null) throw new ThreadForkError('ROOM');
    if (source.bot_id !== null && this.#db.prepare('SELECT 1 FROM bot WHERE id = ? AND archived_at IS NULL').get(source.bot_id) === undefined) {
      throw new ThreadForkError('BOT_GONE');
    }
    const last = this.#db.prepare('SELECT MAX(seq) AS n FROM run_event WHERE thread_id = ?').get(input.threadId) as { n: number | null };
    if (!Number.isInteger(input.seq) || input.seq < 1 || input.seq > (last.n ?? 0)) throw new ThreadForkError('EVENT_NOT_FOUND');
    const kept = this.events(input.threadId, input.seq);

    const at = this.#now().toISOString();
    const untrustedAt = source.untrusted_at ?? (threadTaintedIn(this.#db, input.threadId) ? at : null);
    const row: ThreadRow = {
      id: this.#newId(),
      title: source.title,
      bot_id: source.bot_id,
      room_id: null,
      mode: source.mode,
      model: source.model,
      created_at: at,
      updated_at: at,
    };
    const ids = new Map<string, string>();
    this.#db.exec('BEGIN IMMEDIATE;');
    try {
      this.#db
        .prepare(
          'INSERT INTO thread (id, title, bot_id, room_id, mode, model, created_at, updated_at, untrusted_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)',
        )
        .run(row.id, row.title, row.bot_id, row.mode, row.model, row.created_at, row.updated_at, untrustedAt);
      const insertMessage = this.#db.prepare('INSERT INTO message (id, thread_id, bot_id, role, text, created_at) VALUES (?, ?, ?, ?, ?, ?)');
      const appendText = this.#db.prepare('UPDATE message SET text = text || ? WHERE id = ?');
      const setText = this.#db.prepare('UPDATE message SET text = ? WHERE id = ?');
      const setBot = this.#db.prepare('UPDATE message SET bot_id = ? WHERE id = ?');
      const copy = this.#db.prepare('INSERT INTO run_event (thread_id, seq, kind, run_id, payload, copied, at) VALUES (?, ?, ?, ?, ?, 1, ?)');
      for (const e of kept) {
        const p = e.payload;
        const own = ids.get(str(p['id']) ?? '');
        // Each message event is written again through the message table, whose triggers log it
        // under the same number; anything else is copied as a record.
        if (e.kind === 'message') {
          const id = this.#newId();
          ids.set(str(p['id']) ?? '', id);
          insertMessage.run(id, row.id, str(p['botId']), str(p['role']), str(p['text']) ?? '', str(p['createdAt']) ?? at);
        } else if (e.kind === 'text' && own !== undefined) {
          const added = str(p['append']);
          if (added !== null) appendText.run(added, own);
          else setText.run(str(p['text']) ?? '', own);
        } else if (e.kind === 'message_bot' && own !== undefined) {
          setBot.run(str(p['botId']), own);
        } else {
          copy.run(row.id, e.seq, e.kind, e.runId, JSON.stringify(p), at);
        }
      }
      const written = this.#db.prepare('SELECT MAX(seq) AS n FROM run_event WHERE thread_id = ?').get(row.id) as { n: number | null };
      if (written.n !== input.seq) throw new Error('Fork log out of step');
      this.#db.exec('COMMIT;');
    } catch (error) {
      this.#db.exec('ROLLBACK;');
      throw error;
    }
    return toSummary(row);
  }
}
