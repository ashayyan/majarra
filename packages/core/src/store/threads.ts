import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  ENGINE_ERROR_CODES,
  toolInputText,
  toolTarget,
  type ChatMode,
  type EngineErrorCode,
  type MessageRole,
  type TeamEffort,
  type ThreadDetail,
  type ThreadMessage,
  type ThreadSummary,
  type ToolDetail,
  type ToolRunStatus,
  type ToolSummary,
} from '@majarra/shared';
import { threadTaintedIn } from '../policy/policy-engine.js';
import { patternRedactor, type Redactor } from '../secrets/redact.js';
import { BotStoreError } from './bots.js';
import { RoomStoreError } from './rooms.js';

export class ThreadNotFoundError extends Error {
  constructor() {
    super('Thread not found');
    this.name = 'ThreadNotFoundError';
  }
}

/**
 * P7-B1 "edit from here": a fork was refused. MESSAGE_NOT_FOUND: the message is not the person's
 * own message in that thread. ROOM: a room thread is not forked (its members' turns follow who saw
 * what). BOT_GONE: the thread's bot was archived or deleted. EVENT_NOT_FOUND (fork from event N):
 * the chat's log has no event N.
 */
export class ThreadForkError extends Error {
  constructor(readonly code: 'MESSAGE_NOT_FOUND' | 'ROOM' | 'BOT_GONE' | 'EVENT_NOT_FOUND') {
    super(`Thread fork refused: ${code}`);
    this.name = 'ThreadForkError';
  }
}

export interface ThreadStoreOptions {
  now?: () => Date;
  newId?: () => string;
  /**
   * Masks secrets in stored tool inputs on their way out (tool.get, tool row targets; P4-B3).
   * Rows are already redacted when written; this adds the SecretStore's values to rows written
   * before P4-B3 (the migration could only mask token shapes). Default: token shapes only.
   */
  redactor?: Redactor;
}

/** A chat's own picks (P11-F6 mode, P8-F2 model, a model team role's engine and effort). */
export interface ThreadChoice {
  readonly mode?: ChatMode;
  readonly model?: string;
  readonly engine?: string;
  readonly effort?: TeamEffort;
}

export interface ThreadRow {
  id: string;
  title: string;
  bot_id: string | null;
  room_id: string | null;
  mode: ChatMode | null;
  model: string | null;
  created_at: string;
  updated_at: string;
  /** The chat that handed this one its part (P8-B5), read by list(). */
  parent_thread_id?: string | null;
}

export interface MessageRow {
  id: string;
  thread_id: string;
  run_id?: string | null;
  bot_id?: string | null;
  role: MessageRole;
  text: string;
  created_at: string;
}

interface ToolRunRow {
  id: string;
  run_id: string;
  tool: string;
  input_json: string | null;
  status: ToolRunStatus;
}

/** One page of history (P1.5-F2): the newest `limit` messages, or those just before `before`. */
export interface ThreadPage {
  limit: number;
  before?: string | undefined;
}

/** The stored input as the engine sent it; text that is not JSON is shown as is. */
export function storedInput(json: string | null): unknown {
  if (json === null) return undefined;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return json;
  }
}

export const toSummary = (r: ThreadRow): ThreadSummary => ({
  id: r.id,
  title: r.title,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  ...(r.bot_id !== null && { botId: r.bot_id }),
  ...(r.room_id !== null && { roomId: r.room_id }),
  ...(r.mode !== null && { mode: r.mode }),
  ...(r.model !== null && { model: r.model }),
  ...(typeof r.parent_thread_id === 'string' && { parentThreadId: r.parent_thread_id }),
});

export const toMessage = (r: MessageRow): ThreadMessage => ({
  id: r.id,
  threadId: r.thread_id,
  role: r.role,
  text: r.text,
  createdAt: r.created_at,
  ...(r.role === 'assistant' && typeof r.bot_id === 'string' && { botId: r.bot_id }),
  // P7-B1 steering: the person's words handed to a run while it worked carry that run's id.
  ...(r.role === 'user' && typeof r.run_id === 'string' && { steering: true as const }),
});

/**
 * Threads and their messages in the local database. Input is assumed validated by the
 * IPC schemas; every query is parameterized.
 */
export class ThreadStore {
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly redactor: Redactor;

  constructor(
    private readonly db: DatabaseSync,
    options: ThreadStoreOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? (() => randomUUID());
    this.redactor = options.redactor ?? patternRedactor;
  }

  /** A stored tool input, parsed and redacted. */
  private redactedInput(json: string | null): unknown {
    const input = storedInput(json);
    return input === undefined ? undefined : this.redactor.value(input);
  }

  /**
   * A thread, optionally belonging to a live bot (P2-B1): its turns then carry that bot's role
   * prompt and model. Or to a live room (P2-B2): each message goes to the members it @mentions,
   * else to the lead. An unknown or archived bot throws BotStoreError BOT_NOT_FOUND, an unknown or
   * archived room RoomStoreError ROOM_NOT_FOUND, both at once ROOM_INVALID; nothing is written.
   */
  create(input: {
    title: string;
    botId?: string | undefined;
    roomId?: string | undefined;
    mode?: ChatMode | undefined;
    model?: string | undefined;
    /** Model teams: a role's own engine and effort for this chat; absent keeps the bot's engine. */
    engine?: string | undefined;
    effort?: TeamEffort | undefined;
  }): ThreadSummary {
    const botId = input.botId ?? null;
    const roomId = input.roomId ?? null;
    if (botId !== null && roomId !== null) throw new RoomStoreError('ROOM_INVALID');
    // A room's members keep their own levels and models; a chat's own pick is for a chat.
    if (roomId !== null && (input.mode !== undefined || input.model !== undefined || input.engine !== undefined || input.effort !== undefined)) throw new RoomStoreError('ROOM_INVALID');
    if (botId !== null && this.db.prepare('SELECT 1 FROM bot WHERE id = ? AND archived_at IS NULL').get(botId) === undefined) {
      throw new BotStoreError('BOT_NOT_FOUND');
    }
    if (roomId !== null && this.db.prepare('SELECT 1 FROM room WHERE id = ? AND archived_at IS NULL').get(roomId) === undefined) {
      throw new RoomStoreError('ROOM_NOT_FOUND');
    }
    const at = this.now().toISOString();
    const row: ThreadRow = {
      id: this.newId(),
      title: input.title,
      bot_id: botId,
      room_id: roomId,
      mode: input.mode ?? null,
      model: input.model ?? null,
      created_at: at,
      updated_at: at,
    };
    this.db
      .prepare('INSERT INTO thread (id, title, bot_id, room_id, mode, model, engine, effort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(row.id, row.title, row.bot_id, row.room_id, row.mode, row.model, input.engine ?? null, input.effort ?? null, row.created_at, row.updated_at);
    return toSummary(row);
  }

  /**
   * True for a plain chat: no bot (live or archived) and no room. Such a chat runs with Majarra's
   * plain-chat instructions (orchestrator/plain-chat.ts). An unknown thread is false.
   */
  isPlain(id: string): boolean {
    const row = this.db.prepare('SELECT bot_id, room_id FROM thread WHERE id = ?').get(id) as Pick<ThreadRow, 'bot_id' | 'room_id'> | undefined;
    return row !== undefined && row.bot_id === null && row.room_id === null;
  }

  /** The chat's own mode, model, engine and effort, picked when it started; absent ones keep the bot's or the default. */
  choice(id: string): ThreadChoice | undefined {
    const row = this.db.prepare('SELECT mode, model, engine, effort FROM thread WHERE id = ?').get(id) as
      | (Pick<ThreadRow, 'mode' | 'model'> & { engine: string | null; effort: TeamEffort | null })
      | undefined;
    if (!row) return undefined;
    return {
      ...(row.mode !== null && { mode: row.mode }),
      ...(row.model !== null && { model: row.model }),
      ...(row.engine !== null && { engine: row.engine }),
      ...(row.effort !== null && { effort: row.effort }),
    };
  }

  /**
   * P8-F2 `/model`: a plain chat's model for its later messages; null goes back to the default.
   * A bot's chat keeps the model its bot editor sets and a room's members keep their own, so both
   * throw RoomStoreError ROOM_INVALID and nothing is written. An unknown thread is null.
   */
  setModel(id: string, model: string | null): ThreadSummary | null {
    const found = this.db.prepare('SELECT bot_id, room_id FROM thread WHERE id = ?').get(id) as Pick<ThreadRow, 'bot_id' | 'room_id'> | undefined;
    if (!found) return null;
    if (found.bot_id !== null || found.room_id !== null) throw new RoomStoreError('ROOM_INVALID');
    this.db.prepare('UPDATE thread SET model = ? WHERE id = ?').run(model, id);
    const row = this.db
      .prepare('SELECT id, title, bot_id, room_id, mode, model, created_at, updated_at FROM thread WHERE id = ?')
      .get(id) as unknown as ThreadRow;
    return toSummary(row);
  }

  /**
   * A chat's mode for its later runs, changed after it started. Null: a bot's chat goes back to its
   * bot's level, a plain chat to Ask for risky steps. A room's members keep their own levels, so a
   * room's chat throws RoomStoreError ROOM_INVALID and nothing is written. An unknown thread is null.
   */
  setMode(id: string, mode: ChatMode | null): ThreadSummary | null {
    const found = this.db.prepare('SELECT room_id FROM thread WHERE id = ?').get(id) as Pick<ThreadRow, 'room_id'> | undefined;
    if (!found) return null;
    if (found.room_id !== null) throw new RoomStoreError('ROOM_INVALID');
    this.db.prepare('UPDATE thread SET mode = ? WHERE id = ?').run(mode, id);
    const row = this.db
      .prepare('SELECT id, title, bot_id, room_id, mode, model, created_at, updated_at FROM thread WHERE id = ?')
      .get(id) as unknown as ThreadRow;
    return toSummary(row);
  }

  list(): ThreadSummary[] {
    const rows = this.db
      .prepare(
        `SELECT t.id, t.title, t.bot_id, t.room_id, t.mode, t.model, t.created_at, t.updated_at,
           COALESCE(d.parent_thread_id, (SELECT r.thread_id FROM model_team_role_run m JOIN model_team_run r ON r.id = m.team_run_id
             WHERE m.thread_id = t.id AND r.thread_id IS NOT NULL LIMIT 1)) AS parent_thread_id
         FROM thread t LEFT JOIN delegate_task d ON d.child_thread_id = t.id
         ORDER BY t.updated_at DESC, t.rowid DESC`,
      )
      .all() as unknown as ThreadRow[];
    return rows.map(toSummary);
  }

  /**
   * A thread with its messages, oldest first. With a page (P1.5-F2), only the newest `limit`
   * messages before the `before` message (a cursor from another thread gives an empty page), and
   * hasMore says whether older ones exist. Replies list their tool calls without the input.
   */
  get(id: string, page?: ThreadPage): ThreadDetail | null {
    const row = this.db
      .prepare('SELECT id, title, bot_id, room_id, mode, model, created_at, updated_at FROM thread WHERE id = ?')
      .get(id) as unknown as ThreadRow | undefined;
    if (!row) return null;
    let rows: MessageRow[];
    let hasMore = false;
    if (!page) {
      rows = this.db
        .prepare(
          'SELECT id, thread_id, run_id, bot_id, role, text, created_at FROM message WHERE thread_id = ? ORDER BY created_at, rowid',
        )
        .all(id) as unknown as MessageRow[];
    } else {
      const cursor =
        page.before === undefined
          ? null
          : (this.db
              .prepare('SELECT created_at, rowid AS r FROM message WHERE id = ? AND thread_id = ?')
              .get(page.before, id) as { created_at: string; r: number } | undefined);
      if (cursor === undefined) return { ...toSummary(row), messages: [], hasMore: false };
      const newest = (
        cursor === null
          ? this.db
              .prepare(
                'SELECT id, thread_id, run_id, bot_id, role, text, created_at FROM message WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
              )
              .all(id, page.limit + 1)
          : this.db
              .prepare(
                `SELECT id, thread_id, run_id, bot_id, role, text, created_at FROM message
                 WHERE thread_id = ? AND (created_at < ? OR (created_at = ? AND rowid < ?))
                 ORDER BY created_at DESC, rowid DESC LIMIT ?`,
              )
              .all(id, cursor.created_at, cursor.created_at, cursor.r, page.limit + 1)
      ) as unknown as MessageRow[];
      hasMore = newest.length > page.limit;
      rows = newest.slice(0, page.limit).reverse();
    }
    // The newest page says whether the chat's last run failed; an older page has nothing to add.
    const failed = page?.before === undefined ? this.lastRunError(id) : null;
    return { ...toSummary(row), messages: this.withTools(rows), hasMore, ...(failed && { lastRunError: failed }) };
  }

  /**
   * The thread's newest run, when it ended in an error: the stored code (one the app does not know
   * reads as UNKNOWN) and whether it wrote any reply before it stopped. Null otherwise.
   */
  private lastRunError(threadId: string): { code: EngineErrorCode; kept: boolean } | null {
    const last = this.db
      .prepare('SELECT id, status, error_code FROM run WHERE thread_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1')
      .get(threadId) as { id: string; status: string; error_code: string | null } | undefined;
    if (last?.status !== 'error') return null;
    const known = (ENGINE_ERROR_CODES as readonly string[]).includes(last.error_code ?? '');
    // Indexed either way: message_thread, or message_run (migration 49).
    const kept =
      this.db
        .prepare("SELECT 1 AS k FROM message WHERE thread_id = ? AND run_id = ? AND role = 'assistant' AND text != '' LIMIT 1")
        .get(threadId, last.id) !== undefined;
    return { code: known ? (last.error_code as EngineErrorCode) : 'UNKNOWN', kept };
  }

  /** P12-I1: a run's last reply, as written, or null when it wrote none (or the run is unknown). */
  lastReply(runId: string): string | null {
    const row = this.db
      .prepare(
        `SELECT text FROM message WHERE run_id = ? AND role = 'assistant' ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(runId) as unknown as { text: string } | undefined;
    return row && typeof row.text === 'string' ? row.text : null;
  }

  /**
   * P8-B6: what was answered to one of the person's messages: each run's last reply written after
   * it, in the order the runs first wrote, with the bot that wrote it (a room's member) or null.
   * Empty for an unknown message or thread.
   */
  repliesAfter(threadId: string, messageId: string): { botId: string | null; text: string }[] {
    const rows = this.db
      .prepare(
        `SELECT m.run_id, m.bot_id, m.text FROM message m
          WHERE m.thread_id = ? AND m.role = 'assistant'
            AND m.rowid > (SELECT rowid FROM message WHERE id = ? AND thread_id = ?)
          ORDER BY m.rowid`,
      )
      .all(threadId, messageId, threadId) as unknown as { run_id: string | null; bot_id: string | null; text: string }[];
    const byRun = new Map<string, { botId: string | null; text: string }>();
    rows.forEach((r, i) => byRun.set(r.run_id ?? `#${i}`, { botId: r.bot_id, text: r.text }));
    return [...byRun.values()];
  }

  /** An opened tool row's full input (tool.get, P1.5-F2), redacted (P4-B3), or null for an unknown id. */
  toolDetail(toolRunId: string): ToolDetail | null {
    const row = this.db
      .prepare('SELECT id, run_id, tool, input_json, status FROM tool_run WHERE id = ?')
      .get(toolRunId) as unknown as ToolRunRow | undefined;
    if (!row) return null;
    return { id: row.id, name: row.tool, status: row.status, input: toolInputText(this.redactedInput(row.input_json)) };
  }

  /** Each run's tool calls go under the last reply of that run on the page. */
  private withTools(rows: MessageRow[]): ThreadMessage[] {
    const lastReply = new Map<string, number>();
    rows.forEach((r, i) => {
      if (r.role === 'assistant' && r.run_id) lastReply.set(r.run_id, i);
    });
    const tools = new Map<string, ToolSummary[]>();
    const runIds = [...lastReply.keys()];
    // Bounded by the page size; chunked to stay under SQLite's parameter limit for whole threads.
    for (let i = 0; i < runIds.length; i += 500) {
      const chunk = runIds.slice(i, i + 500);
      const found = this.db
        .prepare(
          `SELECT id, run_id, tool, input_json, status FROM tool_run WHERE run_id IN (${chunk.map(() => '?').join(', ')})
           ORDER BY created_at, rowid`,
        )
        .all(...chunk) as unknown as ToolRunRow[];
      for (const t of found) {
        const list = tools.get(t.run_id) ?? [];
        list.push({ id: t.id, name: t.tool, target: toolTarget(this.redactedInput(t.input_json)), status: t.status });
        tools.set(t.run_id, list);
      }
    }
    return rows.map((r, i) => {
      const message = toMessage(r);
      const list = r.run_id && lastReply.get(r.run_id) === i ? tools.get(r.run_id) : undefined;
      return list ? { ...message, tools: list } : message;
    });
  }

  /**
   * P7-B1 "edit from here": a new chat holding the messages written before `beforeMessageId` (one
   * of the person's own messages in this thread), so the person can say that message again
   * differently. The original thread stays as it was. The copy keeps the chat's bot, mode and model,
   * and a thread that ever read outside content (a marked message, or an earlier run that used a web
   * or connector tool) gives its copy the mark, so its runs start tainted too: the copied replies may
   * carry what that content said. Only the words are copied: no runs, tools or approvals. One transaction.
   */
  fork(input: { threadId: string; beforeMessageId: string }): ThreadSummary {
    const source = this.db
      .prepare('SELECT id, title, bot_id, room_id, mode, model, untrusted_at FROM thread WHERE id = ?')
      .get(input.threadId) as (ThreadRow & { untrusted_at: string | null }) | undefined;
    if (!source) throw new ThreadNotFoundError();
    if (source.room_id !== null) throw new ThreadForkError('ROOM');
    const target = this.db
      .prepare("SELECT created_at, rowid AS r FROM message WHERE id = ? AND thread_id = ? AND role = 'user'")
      .get(input.beforeMessageId, input.threadId) as { created_at: string; r: number } | undefined;
    if (!target) throw new ThreadForkError('MESSAGE_NOT_FOUND');
    if (source.bot_id !== null && this.db.prepare('SELECT 1 FROM bot WHERE id = ? AND archived_at IS NULL').get(source.bot_id) === undefined) {
      throw new ThreadForkError('BOT_GONE');
    }
    const earlier = this.db
      .prepare(
        `SELECT bot_id, role, text, created_at FROM message
         WHERE thread_id = ? AND role IN ('user', 'assistant') AND (created_at < ? OR (created_at = ? AND rowid < ?))
         ORDER BY created_at, rowid`,
      )
      .all(input.threadId, target.created_at, target.created_at, target.r) as unknown as Pick<
      MessageRow,
      'bot_id' | 'role' | 'text' | 'created_at'
    >[];
    const at = this.now().toISOString();
    const untrustedAt = source.untrusted_at ?? (threadTaintedIn(this.db, input.threadId) ? at : null);
    const row: ThreadRow = {
      id: this.newId(),
      title: source.title,
      bot_id: source.bot_id,
      room_id: null,
      mode: source.mode,
      model: source.model,
      created_at: at,
      updated_at: at,
    };
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db
        .prepare(
          'INSERT INTO thread (id, title, bot_id, room_id, mode, model, created_at, updated_at, untrusted_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)',
        )
        .run(row.id, row.title, row.bot_id, row.mode, row.model, row.created_at, row.updated_at, untrustedAt);
      const insert = this.db.prepare('INSERT INTO message (id, thread_id, bot_id, role, text, created_at) VALUES (?, ?, ?, ?, ?, ?)');
      for (const m of earlier) insert.run(this.newId(), row.id, m.bot_id ?? null, m.role, m.text, m.created_at);
      this.db.exec('COMMIT;');
    } catch (error) {
      this.db.exec('ROLLBACK;');
      throw error;
    }
    return toSummary(row);
  }

  /**
   * P7-B1: take back a fork whose first message was refused (a cap), so no empty copy is left.
   * Only a thread with no runs goes; anything else is kept. True when it went.
   */
  dropUnused(threadId: string): boolean {
    const r = this.db
      .prepare('DELETE FROM thread WHERE id = ? AND NOT EXISTS (SELECT 1 FROM run WHERE run.thread_id = thread.id)')
      .run(threadId);
    return Number(r.changes) > 0;
  }

  /**
   * P12-B5: mark a thread untrusted without a message, for a job whose goal carries outside text:
   * every run on it then starts tainted. Idempotent; an unknown thread throws ThreadNotFoundError.
   */
  markUntrusted(threadId: string): void {
    const at = this.now().toISOString();
    const r = this.db.prepare('UPDATE thread SET untrusted_at = COALESCE(untrusted_at, ?) WHERE id = ?').run(at, threadId);
    if (Number(r.changes) === 0) throw new ThreadNotFoundError();
  }

  /**
   * Append a user message and mark the thread active. Unknown thread: nothing is written.
   * `untrusted` (P12-B4): the message carries outside text, so the thread is marked untrusted
   * from now on, in the same write.
   */
  /**
   * P7-B1 steering: store a note the person handed to a live run as their message on that run
   * (`run_id` set, which marks it as a steering note), so the chat shows it and the run event log
   * records it under the run. The caller has already given it to the engine. Throws
   * ThreadNotFoundError for an unknown thread.
   */
  steer(input: { threadId: string; runId: string; text: string }): ThreadMessage {
    const row: MessageRow = {
      id: this.newId(),
      thread_id: input.threadId,
      run_id: input.runId,
      role: 'user',
      text: input.text,
      created_at: this.now().toISOString(),
    };
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const touched = this.db.prepare('UPDATE thread SET updated_at = ? WHERE id = ?').run(row.created_at, row.thread_id);
      if (Number(touched.changes) === 0) throw new ThreadNotFoundError();
      this.db
        .prepare('INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(row.id, row.thread_id, input.runId, row.role, row.text, row.created_at);
      this.db.exec('COMMIT;');
    } catch (error) {
      this.db.exec('ROLLBACK;');
      throw error;
    }
    return toMessage(row);
  }

  send(input: { threadId: string; text: string; untrusted?: boolean }): ThreadMessage {
    const row: MessageRow = {
      id: this.newId(),
      thread_id: input.threadId,
      role: 'user',
      text: input.text,
      created_at: this.now().toISOString(),
    };
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const touched = input.untrusted === true
        ? this.db
            .prepare('UPDATE thread SET updated_at = ?, untrusted_at = COALESCE(untrusted_at, ?) WHERE id = ?')
            .run(row.created_at, row.created_at, row.thread_id)
        : this.db.prepare('UPDATE thread SET updated_at = ? WHERE id = ?').run(row.created_at, row.thread_id);
      if (Number(touched.changes) === 0) throw new ThreadNotFoundError();
      this.db
        .prepare('INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(row.id, row.thread_id, row.role, row.text, row.created_at);
      this.db.exec('COMMIT;');
    } catch (error) {
      this.db.exec('ROLLBACK;');
      throw error;
    }
    return toMessage(row);
  }
}
