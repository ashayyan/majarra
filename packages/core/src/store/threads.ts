import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  ENGINE_ERROR_CODES,
  botFallbacksSchema,
  engineEffort,
  replyWhySchema,
  toolInputText,
  toolTarget,
  type BotFallback,
  type ChatMode,
  type EngineErrorCode,
  type MessageRole,
  type ReplyWhy,
  type TeamEffort,
  type ThreadDetail,
  type ThreadMessage,
  type ThreadSummary,
  type ToolDetail,
  type ToolRunStatus,
  type ToolSummary,
} from '@majarra/shared';
import { checkEngineUse, type EngineUseRefusal } from '../engines/engine-policy.js';
import { neverStopOf, threadTaintedIn } from '../policy/policy-engine.js';
import { patternRedactor, type Redactor } from '../secrets/redact.js';
import { ChatFamily } from '../team/family.js';
import { BotStoreError, inSavepoint, readFallbacks } from './bots.js';
import { eraseChat } from './chat-erase.js';
import { RoomStoreError } from './rooms.js';

export class ThreadNotFoundError extends Error {
  constructor() {
    super('Thread not found');
    this.name = 'ThreadNotFoundError';
  }
}

/**
 * A chat's own engine, model, thinking level or backup was refused, and nothing was written.
 * CHAT_NOT_ALLOWED: a room's members, a team's roles and helpers keep what they were given. The
 * others say what the engine's terms do not allow.
 */
export class ThreadChoiceError extends Error {
  constructor(readonly code: 'CHAT_NOT_ALLOWED' | EngineUseRefusal) {
    super(`Thread choice refused: ${code}`);
    this.name = 'ThreadChoiceError';
  }
}

/**
 * A fork was refused. MESSAGE_NOT_FOUND: "edit from here" needs one of the person's own messages in
 * that thread, a copy up to a message one that is in it. ROOM: a room thread is not forked (its
 * members' turns follow who saw what). BOT_GONE: the thread's bot was archived or deleted.
 * EVENT_NOT_FOUND (fork from event N): the chat's log has no event N.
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

/** A chat's own picks (P11-F6 mode, P8-F2 model, a model team role's engine, effort and backups). */
export interface ThreadChoice {
  readonly mode?: ChatMode;
  readonly model?: string;
  readonly engine?: string;
  readonly effort?: TeamEffort;
  /** Backups in place of the bot's, in order; empty means none, absent keeps the bot's. */
  readonly fallbacks?: readonly BotFallback[];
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
  engine?: string | null;
  effort?: TeamEffort | null;
  pinned_at?: string | null;
  archived_at?: string | null;
  plan_mode?: number;
  team_id?: string | null;
  forked_from_thread_id?: string | null;
  forked_from_message_id?: string | null;
  /** The chat this one works for, as its helper or its team's role; read by list(). */
  parent_thread_id?: string | null;
}

/** What a summary shows of a chat. */
const SUMMARY_COLUMNS = [
  'id', 'title', 'bot_id', 'room_id', 'mode', 'model', 'created_at', 'updated_at', 'engine', 'effort', 'pinned_at', 'archived_at',
  'plan_mode', 'team_id', 'forked_from_thread_id', 'forked_from_message_id',
];

/** What a chat with no bot and no pick of its own runs on (the engine router's default). */
const DEFAULT_ENGINE = 'claude';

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

/** One page of history (P1.5-F2): the newest `limit` messages, those just before `before`, or those `around` one. */
export interface ThreadPage {
  limit: number;
  before?: string | undefined;
  around?: string | undefined;
}

/** What goes with a chat when it is deleted. */
export interface ThreadDeleteInfo {
  /** The chats of its helpers and team roles, all levels. A chat the task was handed to stays. */
  readonly helpers: string[];
  /** Facts the bots learned in these chats that still hold. */
  readonly facts: number;
  /** The routine that writes in this chat; it starts a new one next time. */
  readonly routine: string | null;
}

/** A chat's backups as its row holds them; null with none. Throws when an engine's terms refuse one. */
function storedFallbacks(list: readonly BotFallback[] | null | undefined): string | null {
  for (const f of list ?? []) {
    const refused = checkEngineUse(f.engine, { model: f.model });
    if (refused !== null) throw new ThreadChoiceError(refused);
  }
  return list?.length ? JSON.stringify(botFallbacksSchema.parse(list)) : null;
}

/** Why a run's reply was not simply its chat's own model; undefined when it was. */
function readWhy(raw: string | null): ReplyWhy | undefined {
  if (raw === null) return undefined;
  try {
    return replyWhySchema.safeParse(JSON.parse(raw)).data;
  } catch {
    return undefined;
  }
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
  ...(typeof r.engine === 'string' && { engine: r.engine }),
  ...(typeof r.effort === 'string' && { effort: r.effort }),
  ...(typeof r.pinned_at === 'string' && { pinnedAt: r.pinned_at }),
  ...(typeof r.archived_at === 'string' && { archivedAt: r.archived_at }),
  ...(r.plan_mode === 1 && { planMode: true as const }),
  ...(typeof r.team_id === 'string' && { teamId: r.team_id }),
  ...(typeof r.forked_from_thread_id === 'string' &&
    typeof r.forked_from_message_id === 'string' && { forkedFrom: { threadId: r.forked_from_thread_id, messageId: r.forked_from_message_id } }),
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
  /** The orchestrator says which steps of a run are at work: the engine's id by our own, or null for a run that is not live. */
  stepsAtWork: (runId: string) => ReadonlyMap<string, string> | null = () => null;

  constructor(
    private readonly db: DatabaseSync,
    options: ThreadStoreOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? (() => randomUUID());
    this.redactor = options.redactor ?? patternRedactor;
  }

  /** A chat's summary, or null when it is unknown or deleted. */
  summary(id: string): ThreadSummary | null {
    const row = this.db.prepare(`SELECT ${SUMMARY_COLUMNS.join(', ')} FROM thread WHERE id = ? AND deleted_at IS NULL`).get(id) as ThreadRow | undefined;
    return row === undefined ? null : toSummary(row);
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
    /** The role's backups; one its engine's terms refuse throws ThreadChoiceError. */
    fallbacks?: readonly BotFallback[] | undefined;
  }): ThreadSummary {
    const botId = input.botId ?? null;
    const roomId = input.roomId ?? null;
    if (botId !== null && roomId !== null) throw new RoomStoreError('ROOM_INVALID');
    // A room's members keep their own levels and models; a chat's own pick is for a chat.
    if (roomId !== null && (input.mode !== undefined || input.model !== undefined || input.engine !== undefined || input.effort !== undefined || input.fallbacks !== undefined)) throw new RoomStoreError('ROOM_INVALID');
    if (botId !== null && this.db.prepare('SELECT 1 FROM bot WHERE id = ? AND archived_at IS NULL').get(botId) === undefined) {
      throw new BotStoreError('BOT_NOT_FOUND');
    }
    if (roomId !== null && this.db.prepare('SELECT 1 FROM room WHERE id = ? AND archived_at IS NULL').get(roomId) === undefined) {
      throw new RoomStoreError('ROOM_NOT_FOUND');
    }
    const fallbacks = storedFallbacks(input.fallbacks);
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
      engine: input.engine ?? null,
      effort: input.effort ?? null,
    };
    this.db
      .prepare('INSERT INTO thread (id, title, bot_id, room_id, mode, model, engine, effort, fallbacks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(row.id, row.title, row.bot_id, row.room_id, row.mode, row.model, input.engine ?? null, input.effort ?? null, fallbacks, row.created_at, row.updated_at);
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

  /** The chat's own mode, model, engine, effort and backups, picked when it started; absent ones keep the bot's or the default. */
  choice(id: string): ThreadChoice | undefined {
    const row = this.db.prepare('SELECT mode, model, engine, effort, fallbacks_json FROM thread WHERE id = ? AND deleted_at IS NULL').get(id) as
      | (Pick<ThreadRow, 'mode' | 'model'> & { engine: string | null; effort: TeamEffort | null; fallbacks_json: string | null })
      | undefined;
    if (!row) return undefined;
    return {
      ...(row.mode !== null && { mode: row.mode }),
      ...(row.model !== null && { model: row.model }),
      ...(row.engine !== null && { engine: row.engine }),
      ...(row.effort !== null && { effort: row.effort }),
      ...(row.fallbacks_json !== null && { fallbacks: readFallbacks(row.fallbacks_json) }),
    };
  }

  /**
   * A chat's mode for its later runs, changed after it started. Null: a bot's chat goes back to its
   * bot's level, a plain chat to Ask for risky steps. A room's members keep their own levels, so a
   * room's chat throws RoomStoreError ROOM_INVALID and nothing is written. An unknown thread is null.
   */
  setMode(id: string, mode: ChatMode | null): ThreadSummary | null {
    const found = this.db.prepare('SELECT room_id FROM thread WHERE id = ? AND deleted_at IS NULL').get(id) as Pick<ThreadRow, 'room_id'> | undefined;
    if (!found) return null;
    if (found.room_id !== null) throw new RoomStoreError('ROOM_INVALID');
    this.db.prepare('UPDATE thread SET mode = ? WHERE id = ?').run(mode, id);
    return this.summary(id);
  }

  /**
   * A chat's own engine, model, thinking level and backups for its next messages: the one writer
   * of them all. What is left out stays as it is; null goes back to the bot's. A level the engine
   * does not have is not kept. Throws ThreadChoiceError; an unknown thread is null.
   */
  setChoice(
    id: string,
    choice: { model: string | null; engine?: string | null; effort?: TeamEffort | null; fallbacks?: readonly BotFallback[] | null },
  ): ThreadSummary | null {
    const row = this.db
      .prepare(
        `SELECT t.room_id, t.engine, t.effort, t.fallbacks_json, b.engine AS bot_engine FROM thread t LEFT JOIN bot b ON b.id = t.bot_id
         WHERE t.id = ? AND t.deleted_at IS NULL`,
      )
      .get(id) as { room_id: string | null; engine: string | null; effort: TeamEffort | null; fallbacks_json: string | null; bot_engine: string | null } | undefined;
    if (!row) return null;
    const family = new ChatFamily(this.db);
    if (row.room_id !== null || !family.isTop(id) || family.isRole(id)) throw new ThreadChoiceError('CHAT_NOT_ALLOWED');
    const own = choice.engine === undefined ? row.engine : choice.engine;
    const engine = own ?? row.bot_engine ?? DEFAULT_ENGINE;
    const refused = checkEngineUse(engine, { model: choice.model });
    if (refused !== null) throw new ThreadChoiceError(refused);
    const effort = choice.effort === undefined ? row.effort : choice.effort;
    const fallbacks = choice.fallbacks === undefined ? row.fallbacks_json : storedFallbacks(choice.fallbacks);
    this.db
      .prepare('UPDATE thread SET model = ?, engine = ?, effort = ?, fallbacks_json = ? WHERE id = ?')
      .run(choice.model, own, engineEffort(engine, effort) === null ? null : effort, fallbacks, id);
    return this.summary(id);
  }

  /**
   * The team a chat works with from its next message; null turns it off. An unknown chat or team is
   * null and changes nothing. A room, a team's role and a helper have none (ThreadChoiceError).
   */
  setTeam(id: string, teamId: string | null): ThreadSummary | null {
    const row = this.db.prepare('SELECT room_id FROM thread WHERE id = ? AND deleted_at IS NULL').get(id) as Pick<ThreadRow, 'room_id'> | undefined;
    if (!row) return null;
    const family = new ChatFamily(this.db);
    if (row.room_id !== null || !family.isTop(id) || family.isRole(id)) throw new ThreadChoiceError('CHAT_NOT_ALLOWED');
    if (teamId !== null && this.db.prepare('SELECT 1 FROM model_team WHERE id = ?').get(teamId) === undefined) return null;
    this.db.prepare('UPDATE thread SET team_id = ? WHERE id = ?').run(teamId, id);
    return this.summary(id);
  }

  /**
   * What a team's role works with for its next message, set by the team's runner alone. Everything
   * is the role's: with no backups it has none, and its bot's never take over. False, with nothing
   * written, for a chat that is no role's or is gone. Throws ThreadChoiceError.
   */
  setRoleChoice(id: string, choice: { mode: ChatMode | null; engine: string; model: string | null; effort: TeamEffort | null; fallbacks: readonly BotFallback[] }): boolean {
    if (!this.isLive(id) || !new ChatFamily(this.db).isRole(id)) return false;
    const refused = checkEngineUse(choice.engine, { model: choice.model });
    if (refused !== null) throw new ThreadChoiceError(refused);
    this.db
      .prepare('UPDATE thread SET mode = ?, engine = ?, model = ?, effort = ?, fallbacks_json = ? WHERE id = ?')
      .run(choice.mode, choice.engine, choice.model, engineEffort(choice.engine, choice.effort) === null ? null : choice.effort, storedFallbacks(choice.fallbacks) ?? '[]', id);
    return true;
  }

  /**
   * The chats the person sees: pinned first (the newest pin on top), then the newest. With `archived`
   * the archived ones instead, the last one put away on top. Deleted ones never.
   */
  list(options: { readonly archived?: boolean } = {}): ThreadSummary[] {
    const rows = this.db
      .prepare(
        `SELECT ${SUMMARY_COLUMNS.map((c) => `t.${c}`).join(', ')},
           COALESCE(d.parent_thread_id, (SELECT r.thread_id FROM model_team_role_run m JOIN model_team_run r ON r.id = m.team_run_id
             WHERE m.thread_id = t.id AND r.thread_id IS NOT NULL LIMIT 1)) AS parent_thread_id
         FROM thread t LEFT JOIN delegate_task d ON d.child_thread_id = t.id
         WHERE t.deleted_at IS NULL AND t.archived_at IS ${options.archived === true ? 'NOT NULL' : 'NULL'}
         ORDER BY ${options.archived === true ? 't.archived_at' : 't.pinned_at'} DESC, t.updated_at DESC, t.rowid DESC`,
      )
      .all() as unknown as ThreadRow[];
    return rows.map(toSummary);
  }

  /** True for a chat that is there and not deleted. */
  isLive(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM thread WHERE id = ? AND deleted_at IS NULL').get(id) !== undefined;
  }

  /** The person's own name for a chat; no title is made up for it any more. An unknown thread is null. */
  rename(id: string, title: string): ThreadSummary | null {
    this.db.prepare('UPDATE thread SET title = ?, titled_by_person = 1 WHERE id = ?').run(title, id);
    return this.summary(id);
  }

  /** Keeps a chat on top of the list, or lets it go. A chat that is pinned already keeps its place. */
  pin(id: string, on: boolean): ThreadSummary | null {
    this.db.prepare('UPDATE thread SET pinned_at = CASE WHEN ? THEN COALESCE(pinned_at, ?) END WHERE id = ?').run(on ? 1 : 0, this.now().toISOString(), id);
    return this.summary(id);
  }

  /** Takes a chat out of the list, or puts it back. A new message puts it back too. */
  archive(id: string, on: boolean): ThreadSummary | null {
    this.db.prepare('UPDATE thread SET archived_at = CASE WHEN ? THEN COALESCE(archived_at, ?) END WHERE id = ?').run(on ? 1 : 0, this.now().toISOString(), id);
    return this.summary(id);
  }

  /** What a delete would take along; null for an unknown thread. */
  deleteInfo(id: string): ThreadDeleteInfo | null {
    if (!this.isLive(id)) return null;
    const helpers = this.workingFor(id).filter((h) => this.isLive(h));
    const { n } = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM memory m JOIN run r ON r.id = m.source_run_id
         WHERE m.superseded_by IS NULL AND r.thread_id IN (SELECT value FROM json_each(?))`,
      )
      .get(JSON.stringify([id, ...helpers])) as { n: number };
    const routine = this.db.prepare("SELECT name FROM routine WHERE thread_id = ? AND thread_mode = 'same' ORDER BY created_at LIMIT 1").get(id) as
      | { name: string }
      | undefined;
    return { helpers, facts: n, routine: routine?.name ?? null };
  }

  /**
   * Deletes a chat with the chats of its helpers and team roles: gone for every reader at once,
   * erased later. `forgetFacts` is kept with them, so the choice holds after a restart. Returns the
   * chats that went, none for a chat that is unknown or already deleted.
   */
  markDeleted(id: string, options: { readonly forgetFacts: boolean }): string[] {
    return inSavepoint(this.db, () => {
      if (!this.isLive(id)) return [];
      const at = this.now().toISOString();
      const mark = this.db.prepare('UPDATE thread SET deleted_at = ?, delete_facts = ? WHERE id = ? AND deleted_at IS NULL');
      return [id, ...this.workingFor(id)].filter((chat) => Number(mark.run(at, options.forgetFacts ? 1 : 0, chat).changes) > 0);
    });
  }

  /** Undoes a delete: the chat and what went with it, not what was deleted before. Returns the chats that are back. */
  restore(id: string): string[] {
    return inSavepoint(this.db, () => {
      const row = this.db.prepare('SELECT deleted_at AS at FROM thread WHERE id = ?').get(id) as { at: string | null } | undefined;
      if (!row?.at) return [];
      const back = this.db.prepare('UPDATE thread SET deleted_at = NULL, delete_facts = 0 WHERE id = ? AND deleted_at = ?');
      const { at } = row;
      return [id, ...this.workingFor(id)].filter((chat) => Number(back.run(chat, at).changes) > 0);
    });
  }

  /** The deleted chats that wait to be erased, oldest first: those deleted by `at`, or all with null. */
  deletedBefore(at: Date | null): string[] {
    const rows = this.db
      .prepare('SELECT id FROM thread WHERE deleted_at IS NOT NULL AND (? IS NULL OR deleted_at <= ?) ORDER BY deleted_at, rowid')
      .all(at?.toISOString() ?? null, at?.toISOString() ?? null) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** Erases a deleted chat for good (chat-erase.ts). A chat that is not deleted, or not there, is left alone. */
  erase(id: string, options: { readonly keepRow?: true } = {}): void {
    eraseChat(this.db, id, options);
  }

  /** The chats of a chat's helpers and team roles, all levels. */
  private workingFor(id: string): string[] {
    return new ChatFamily(this.db).descendants(id, { handoffs: false }).map((m) => m.threadId);
  }

  /**
   * A thread with its messages, oldest first. With a page (P1.5-F2), only the newest `limit`
   * messages before the `before` message (a cursor from another thread gives an empty page), and
   * hasMore says whether older ones exist. With `around`, the page holds that message with about
   * as many before it as after it, and `newer` says that newer ones exist; a message that is not in
   * this thread throws ThreadNotFoundError. Replies list their tool calls without the input.
   */
  get(id: string, page?: ThreadPage): ThreadDetail | null {
    const summary = this.summary(id);
    if (!summary) return null;
    let rows: MessageRow[];
    let hasMore = false;
    let newer = false;
    if (!page) {
      rows = this.db
        .prepare(
          'SELECT id, thread_id, run_id, bot_id, role, text, created_at FROM message WHERE thread_id = ? ORDER BY created_at, rowid',
        )
        .all(id) as unknown as MessageRow[];
    } else if (page.around !== undefined) {
      ({ rows, hasMore, newer } = this.pageAround(id, page.around, page.limit));
    } else {
      const cursor =
        page.before === undefined
          ? null
          : (this.db
              .prepare('SELECT created_at, rowid AS r FROM message WHERE id = ? AND thread_id = ?')
              .get(page.before, id) as { created_at: string; r: number } | undefined);
      if (cursor === undefined) return { ...summary, messages: [], hasMore: false };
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
    const failed = page?.before === undefined && !newer ? this.lastRunError(id) : null;
    const given = this.givenTask(id);
    const messages = this.withTools(rows).map((m) => (m.id === given ? { ...m, fromBot: true as const } : m));
    return { ...summary, messages, hasMore, ...(newer && { newer: true as const }), ...(failed && { lastRunError: failed }) };
  }

  /** In a helper's chat, the first message: the task another bot gave it. */
  private givenTask(id: string): string | null {
    const row = this.db
      .prepare(
        `SELECT id FROM message WHERE thread_id = ? AND role = 'user'
           AND EXISTS (SELECT 1 FROM delegate_task WHERE child_thread_id = message.thread_id)
         ORDER BY created_at, rowid LIMIT 1`,
      )
      .get(id) as { id: string } | undefined;
    return row?.id ?? null;
  }

  /** The page that holds one message, in its middle where the chat is long enough on both sides. */
  private pageAround(threadId: string, messageId: string, limit: number): { rows: MessageRow[]; hasMore: boolean; newer: boolean } {
    const at = this.db.prepare('SELECT created_at, rowid AS r FROM message WHERE id = ? AND thread_id = ?').get(messageId, threadId) as
      | { created_at: string; r: number }
      | undefined;
    if (!at) throw new ThreadNotFoundError();
    const side = (where: string, order: string): MessageRow[] =>
      this.db
        .prepare(
          `SELECT id, thread_id, run_id, bot_id, role, text, created_at FROM message
           WHERE thread_id = ? AND (created_at, rowid) ${where} (?, ?) ORDER BY created_at ${order}, rowid ${order} LIMIT ?`,
        )
        .all(threadId, at.created_at, at.r, limit + 1) as unknown as MessageRow[];
    const upTo = side('<=', 'DESC');
    const after = side('>', 'ASC');
    const half = limit - Math.floor(limit / 2);
    const newerCount = Math.min(after.length, limit - Math.min(upTo.length, half));
    const olderCount = Math.min(upTo.length, limit - newerCount);
    return {
      rows: [...upTo.slice(0, olderCount).reverse(), ...after.slice(0, newerCount)],
      hasMore: upTo.length > olderCount,
      newer: after.length > newerCount,
    };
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

  /** What stopped the denied steps among these, when it was not a no: a Never rule, or no answer. Approvals are looked through once, and only when a step was denied. */
  private refusals(rows: readonly ToolRunRow[]): Map<string, Pick<ToolSummary, 'never' | 'unanswered'>> {
    const stops = new Map<string, Pick<ToolSummary, 'never' | 'unanswered'>>();
    const denied = rows.flatMap((r) => (r.status === 'denied' ? [r.id] : []));
    if (denied.length === 0) return stops;
    for (const { id, by } of this.db
      .prepare("SELECT tool_run_id AS id, decided_by AS by FROM approval WHERE tool_run_id IN (SELECT value FROM json_each(?)) AND (decided_by LIKE 'never%' OR decided_by IN ('timeout', 'run_ended'))")
      .all(JSON.stringify(denied)) as unknown as { id: string; by: string }[]) {
      const never = neverStopOf(by);
      if (never) stops.set(id, { never });
      else if (!by.startsWith('never')) stops.set(id, { unanswered: true });
    }
    return stops;
  }

  /** Each run's tool calls go under the last reply of that run on the page. */
  private withTools(rows: MessageRow[]): ThreadMessage[] {
    const lastReply = new Map<string, number>();
    rows.forEach((r, i) => {
      if (r.role === 'assistant' && r.run_id) lastReply.set(r.run_id, i);
    });
    const tools = new Map<string, ToolSummary[]>();
    const whys = new Map<string, ReplyWhy>();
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
      const stopped = this.refusals(found);
      for (const t of found) {
        const list = tools.get(t.run_id) ?? [];
        const toolCallId = t.status === 'pending' || t.status === 'approved' ? this.stepsAtWork(t.run_id)?.get(t.id) : undefined;
        list.push({
          id: t.id,
          name: t.tool,
          target: toolTarget(this.redactedInput(t.input_json)),
          status: t.status,
          ...stopped.get(t.id),
          ...(toolCallId !== undefined && { live: { runId: t.run_id, toolCallId } }),
        });
        tools.set(t.run_id, list);
      }
      for (const r of this.db
        .prepare(`SELECT id, why_json FROM run WHERE id IN (${chunk.map(() => '?').join(', ')}) AND why_json IS NOT NULL`)
        .all(...chunk) as unknown as { id: string; why_json: string }[]) {
        const why = readWhy(r.why_json);
        if (why) whys.set(r.id, why);
      }
    }
    return rows.map((r, i) => {
      const message = toMessage(r);
      if (!r.run_id || lastReply.get(r.run_id) !== i) return message;
      const list = tools.get(r.run_id);
      const why = whys.get(r.run_id);
      return { ...message, ...(list && { tools: list }), ...(why && { why }) };
    });
  }

  /**
   * A new chat holding the messages written before `beforeMessageId` (one of the person's own
   * messages in this thread, "edit from here"), so the person can say that message again
   * differently, or those up to and including `throughMessageId`, to go on from there. The original
   * thread stays as it was. The copy keeps the chat's bot, mode, engine, model, level, backups, team
   * and machine, not its plan mode, and says where it came from. A thread that ever read outside
   * content (a marked message, or an earlier run that used a web or connector tool) gives its copy
   * the mark, so its runs start tainted too: the copied replies may carry what that content said.
   * Only the words are copied: no runs, tools or approvals. One transaction.
   */
  fork(input: { threadId: string } & ({ beforeMessageId: string } | { throughMessageId: string })): ThreadSummary {
    const source = this.db
      .prepare('SELECT bot_id, room_id, untrusted_at FROM thread WHERE id = ? AND deleted_at IS NULL')
      .get(input.threadId) as { bot_id: string | null; room_id: string | null; untrusted_at: string | null } | undefined;
    if (!source) throw new ThreadNotFoundError();
    if (source.room_id !== null) throw new ThreadForkError('ROOM');
    const through = 'throughMessageId' in input;
    const messageId = through ? input.throughMessageId : input.beforeMessageId;
    const target = this.db
      .prepare(`SELECT created_at, rowid AS r FROM message WHERE id = ? AND thread_id = ? AND role IN (${through ? "'user', 'assistant'" : "'user'"})`)
      .get(messageId, input.threadId) as { created_at: string; r: number } | undefined;
    if (!target) throw new ThreadForkError('MESSAGE_NOT_FOUND');
    if (source.bot_id !== null && this.db.prepare('SELECT 1 FROM bot WHERE id = ? AND archived_at IS NULL').get(source.bot_id) === undefined) {
      throw new ThreadForkError('BOT_GONE');
    }
    const earlier = this.db
      .prepare(
        `SELECT bot_id, role, text, created_at FROM message
         WHERE thread_id = ? AND role IN ('user', 'assistant') AND (created_at, rowid) ${through ? '<=' : '<'} (?, ?)
         ORDER BY created_at, rowid`,
      )
      .all(input.threadId, target.created_at, target.r) as unknown as Pick<MessageRow, 'bot_id' | 'role' | 'text' | 'created_at'>[];
    const at = this.now().toISOString();
    const untrustedAt = source.untrusted_at ?? (threadTaintedIn(this.db, input.threadId) ? at : null);
    const id = this.newId();
    return inSavepoint(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO thread (id, title, bot_id, mode, model, engine, effort, fallbacks_json, team_id, titled_by_person, created_at, updated_at,
             untrusted_at, forked_from_thread_id, forked_from_message_id)
           SELECT ?, title, bot_id, mode, model, engine, effort, fallbacks_json, team_id, titled_by_person, ?, ?, ?, id, ? FROM thread WHERE id = ?`,
        )
        .run(id, at, at, untrustedAt, messageId, input.threadId);
      this.db
        .prepare('INSERT INTO thread_machine (thread_id, machine_id, updated_at) SELECT ?, machine_id, ? FROM thread_machine WHERE thread_id = ?')
        .run(id, at, input.threadId);
      const insert = this.db.prepare('INSERT INTO message (id, thread_id, bot_id, role, text, created_at) VALUES (?, ?, ?, ?, ?, ?)');
      for (const m of earlier) insert.run(this.newId(), id, m.bot_id ?? null, m.role, m.text, m.created_at);
      return this.summary(id) as ThreadSummary;
    });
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

  /** A new thread for a first message: when `use` throws (a cap, a busy engine), no empty one is left. */
  createFor<T>(input: Parameters<ThreadStore['create']>[0], use: (threadId: string) => T): T {
    const { id } = this.create(input);
    try {
      return use(id);
    } catch (error) {
      this.dropUnused(id);
      throw error;
    }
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

  /** Writes the answer the person kept of a team's as the chat's own reply, from its bot, with no run of its own. */
  addReply(threadId: string, text: string): void {
    const at = this.now().toISOString();
    this.db
      .prepare("INSERT INTO message (id, thread_id, bot_id, role, text, created_at) SELECT ?, id, bot_id, 'assistant', ?, ? FROM thread WHERE id = ?")
      .run(this.newId(), text, at, threadId);
    this.db.prepare('UPDATE thread SET updated_at = ? WHERE id = ?').run(at, threadId);
  }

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
      const touched = this.db.prepare('UPDATE thread SET updated_at = ?, archived_at = NULL WHERE id = ? AND deleted_at IS NULL').run(row.created_at, row.thread_id);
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

  /**
   * Append a user message and mark the thread active. An archived chat
   * is back in the list. Unknown or deleted thread: nothing is written.
   * `untrusted` (P12-B4): the message carries outside text, so the thread is marked untrusted
   * from now on, in the same write.
   */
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
            .prepare('UPDATE thread SET updated_at = ?, archived_at = NULL, untrusted_at = COALESCE(untrusted_at, ?) WHERE id = ? AND deleted_at IS NULL')
            .run(row.created_at, row.created_at, row.thread_id)
        : this.db.prepare('UPDATE thread SET updated_at = ?, archived_at = NULL WHERE id = ? AND deleted_at IS NULL').run(row.created_at, row.thread_id);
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
