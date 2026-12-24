import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  ROOM_OWNER_LOG_MAX,
  roomCreateSchema,
  roomPatchSchema,
  type ApprovalLevel,
  type Room,
  type RoomCreateInput,
  type RoomOwner,
  type RoomPatch,
} from '@majarra/shared';
import { botInstructions, inSavepoint, readFallbacks, type ThreadBotConfig } from './bots.js';

export type RoomStoreErrorCode = 'ROOM_INVALID' | 'ROOM_NOT_FOUND' | 'ROOM_LEAD_NOT_MEMBER' | 'BOT_NOT_FOUND' | 'THREAD_NOT_IN_ROOM';

/** Carries a code only: never the name that was refused. */
export class RoomStoreError extends Error {
  override readonly name = 'RoomStoreError';
  constructor(readonly code: RoomStoreErrorCode) {
    super(`Room store refused the request: ${code}`);
  }
}

export interface RoomStoreOptions {
  now?: () => Date;
  newId?: () => string;
}

/** One room member as a turn runs it: the bot's config plus its name, for @mentions and labels, and what it does, to pick by. */
export interface RoomMemberConfig extends ThreadBotConfig {
  readonly name: string;
  readonly description?: string;
  readonly rolePrompt?: string;
}

/** What the orchestrator routes a room thread's message with (P2-B2). */
export interface RoomRouting {
  readonly roomId: string;
  /** Live members in room order. */
  readonly members: readonly RoomMemberConfig[];
  /**
   * The member an untagged message goes to: the chat's owner (P12-H3) if still a member, else the
   * room's lead if still a member, else the first; null when empty.
   */
  readonly leadBotId: string | null;
  /** `best`: a message that mentions nobody goes to the member that fits it; absent: to the lead. */
  readonly pick?: Room['pick'];
}

interface RoomRow {
  id: string;
  name: string;
  lead_bot_id: string | null;
  cap_daily: number | null;
  pick: Room['pick'];
  created_at: string;
  updated_at: string | null;
}

/**
 * Rooms in the local database (P2-B2): a name, live member bots in order, and one lead. Every
 * input is checked again with the shared zod schemas. Members must be live bots; a bot that is
 * deleted or archived leaves its rooms (BotStore), and a lead that is not a member any more hands
 * over to the first member. A deleted room with threads is archived (hidden from list and get)
 * so its threads keep their members; one without threads is removed.
 */
export class RoomStore {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly db: DatabaseSync,
    options: RoomStoreOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? (() => randomUUID());
  }

  /** Live rooms, oldest first. */
  list(): Room[] {
    const rows = this.db
      .prepare(
        'SELECT id, name, lead_bot_id, cap_daily, pick, created_at, updated_at FROM room WHERE archived_at IS NULL ORDER BY created_at, rowid',
      )
      .all() as unknown as RoomRow[];
    return rows.map((r) => this.#toRoom(r));
  }

  /** A live room, or null (unknown or archived). */
  get(id: string): Room | null {
    const row = this.db
      .prepare('SELECT id, name, lead_bot_id, cap_daily, pick, created_at, updated_at FROM room WHERE id = ? AND archived_at IS NULL')
      .get(id) as unknown as RoomRow | undefined;
    return row ? this.#toRoom(row) : null;
  }

  /** Throws RoomStoreError: ROOM_INVALID, or BOT_NOT_FOUND for a member that is not a live bot. */
  create(input: RoomCreateInput): Room {
    const parsed = roomCreateSchema.safeParse(input);
    if (!parsed.success) throw new RoomStoreError('ROOM_INVALID');
    const v = parsed.data;
    const id = this.newId();
    const at = this.now().toISOString();
    return inSavepoint(this.db, () => {
      this.#assertLive(v.memberIds);
      this.db
        .prepare('INSERT INTO room (id, name, lead_bot_id, cap_daily, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, v.name, v.leadBotId ?? v.memberIds[0] ?? null, v.capDaily ?? null, at, at);
      this.#writeMembers(id, v.memberIds);
      return this.get(id) as Room;
    });
  }

  /**
   * Change the given fields. `capDaily` null removes the cap (P2-B7). `memberIds` replaces the member list; a lead left outside it moves
   * to the first member. Throws RoomStoreError: ROOM_INVALID, ROOM_NOT_FOUND, BOT_NOT_FOUND, or
   * ROOM_LEAD_NOT_MEMBER for a lead that is not among the (new) members.
   */
  update(id: string, patch: RoomPatch): Room {
    const parsed = roomPatchSchema.safeParse(patch);
    if (!parsed.success) throw new RoomStoreError('ROOM_INVALID');
    const p = parsed.data;
    return inSavepoint(this.db, () => {
      const current = this.get(id);
      if (!current) throw new RoomStoreError('ROOM_NOT_FOUND');
      const members = p.memberIds ?? current.memberIds;
      if (p.memberIds !== undefined) this.#assertLive(p.memberIds);
      let lead = p.leadBotId ?? current.leadBotId;
      if (p.leadBotId !== undefined && !members.includes(p.leadBotId)) throw new RoomStoreError('ROOM_LEAD_NOT_MEMBER');
      if (lead === null || !members.includes(lead)) lead = members[0] ?? null;
      this.db
        .prepare('UPDATE room SET name = ?, lead_bot_id = ?, cap_daily = ?, pick = ?, updated_at = ? WHERE id = ?')
        .run(p.name ?? current.name, lead, p.capDaily === undefined ? current.capDaily : p.capDaily, p.pick ?? current.pick, this.now().toISOString(), id);
      if (p.memberIds !== undefined) this.#writeMembers(id, p.memberIds);
      return this.get(id) as Room;
    });
  }

  /** Add a live bot at the end (no-op when it is a member already). */
  addMember(roomId: string, botId: string): Room {
    const room = this.#mustGet(roomId);
    if (room.memberIds.includes(botId)) return room;
    return this.update(roomId, { memberIds: [...room.memberIds, botId] });
  }

  /** Remove a member; the lead moves to the first member if it was the lead. The last member stays (ROOM_INVALID). */
  removeMember(roomId: string, botId: string): Room {
    const room = this.#mustGet(roomId);
    if (!room.memberIds.includes(botId)) return room;
    return this.update(roomId, { memberIds: room.memberIds.filter((m) => m !== botId) });
  }

  setLead(roomId: string, botId: string): Room {
    return this.update(roomId, { leadBotId: botId });
  }

  /** Remove a room without threads, archive one with threads. Throws ROOM_NOT_FOUND. */
  delete(id: string): { archived: boolean } {
    return inSavepoint(this.db, () => {
      if (!this.get(id)) throw new RoomStoreError('ROOM_NOT_FOUND');
      if (this.db.prepare('SELECT 1 FROM thread WHERE room_id = ? LIMIT 1').get(id) === undefined) {
        this.db.prepare('DELETE FROM room WHERE id = ?').run(id);
        return { archived: false };
      }
      const at = this.now().toISOString();
      this.db.prepare('UPDATE room SET archived_at = ?, updated_at = ? WHERE id = ?').run(at, at, id);
      return { archived: true };
    });
  }

  /**
   * How a room thread's messages are routed: the room's live members (name, role prompt, model)
   * in order and its lead. Undefined for a thread that is not in a room. An archived room still
   * routes, so its threads keep working.
   */
  routing(threadId: string): RoomRouting | undefined {
    const room = this.#roomOf(threadId);
    if (!room) return undefined;
    const rows = this.db
      .prepare(
        `SELECT b.id AS id, b.name AS name, b.role_prompt AS role_prompt, b.description AS description, b.model AS model, b.engine AS engine,
           b.fallbacks AS fallbacks, b.light_model AS light_model, b.skip_full_plan AS skip_full_plan, b.approval_level AS approval_level
         FROM room_member m JOIN bot b ON b.id = m.bot_id
         WHERE m.room_id = ? AND b.archived_at IS NULL ORDER BY m.position, m.rowid`,
      )
      .all(room.id) as {
      id: string;
      name: string;
      role_prompt: string;
      description: string;
      model: string | null;
      engine: string;
      fallbacks: string;
      light_model: string | null;
      skip_full_plan: number;
      approval_level: string;
    }[];
    const members: RoomMemberConfig[] = rows.map((r) => {
      const instructions = botInstructions(r.role_prompt, r.description);
      // P3-B7: a member keeps its backups and light model in a room, as in its own chat.
      const fallbacks = readFallbacks(r.fallbacks);
      return {
        botId: r.id,
        name: r.name,
        description: r.description,
        rolePrompt: r.role_prompt,
        ...(instructions !== undefined && { instructions }),
        ...(r.model !== null && { model: r.model }),
        engine: r.engine,
        ...(fallbacks.length > 0 && { fallbacks }),
        ...(r.light_model !== null && { lightModel: r.light_model }),
        ...(r.skip_full_plan === 1 && { skipFullPlan: true as const }),
        approvalLevel: r.approval_level as ApprovalLevel,
      };
    });
    return { roomId: room.id, members, leadBotId: this.#effectiveOwner(room, members.map((m) => m.botId)), pick: room.pick };
  }

  /**
   * P12-H3: who owns a room chat's work, and its newest owner changes, newest first. Throws
   * THREAD_NOT_IN_ROOM for a thread outside a room (or none).
   */
  owner(threadId: string): RoomOwner {
    const room = this.#roomOf(threadId);
    if (!room) throw new RoomStoreError('THREAD_NOT_IN_ROOM');
    const rows = this.db
      .prepare('SELECT from_bot_id, to_bot_id, at FROM room_owner_change WHERE thread_id = ? ORDER BY id DESC LIMIT ?')
      .all(threadId, ROOM_OWNER_LOG_MAX) as { from_bot_id: string | null; to_bot_id: string; at: string }[];
    return {
      threadId,
      ownerBotId: this.#effectiveOwner(room, this.#liveMemberIds(room.id)),
      log: rows.map((r) => ({ fromBotId: r.from_bot_id, toBotId: r.to_bot_id, at: r.at })),
    };
  }

  /**
   * Hand a room chat's work to another member (P12-H3), and log who had it. The same owner again
   * changes and logs nothing. Throws THREAD_NOT_IN_ROOM, or ROOM_LEAD_NOT_MEMBER for a bot that is
   * not a live member of the chat's room.
   */
  setOwner(threadId: string, botId: string): RoomOwner {
    return inSavepoint(this.db, () => {
      const room = this.#roomOf(threadId);
      if (!room) throw new RoomStoreError('THREAD_NOT_IN_ROOM');
      const members = this.#liveMemberIds(room.id);
      if (!members.includes(botId)) throw new RoomStoreError('ROOM_LEAD_NOT_MEMBER');
      const from = this.#effectiveOwner(room, members);
      if (from !== botId) {
        this.db.prepare('UPDATE thread SET owner_bot_id = ? WHERE id = ?').run(botId, threadId);
        this.db
          .prepare('INSERT INTO room_owner_change (thread_id, from_bot_id, to_bot_id, at) VALUES (?, ?, ?, ?)')
          .run(threadId, from, botId, this.now().toISOString());
      }
      return this.owner(threadId);
    });
  }

  #roomOf(threadId: string): { id: string; lead_bot_id: string | null; owner_bot_id: string | null; pick: Room['pick'] } | undefined {
    return this.db
      .prepare(
        'SELECT r.id AS id, r.lead_bot_id AS lead_bot_id, t.owner_bot_id AS owner_bot_id, r.pick AS pick FROM thread t JOIN room r ON r.id = t.room_id WHERE t.id = ?',
      )
      .get(threadId) as { id: string; lead_bot_id: string | null; owner_bot_id: string | null; pick: Room['pick'] } | undefined;
  }

  #liveMemberIds(roomId: string): string[] {
    return (
      this.db
        .prepare(
          'SELECT m.bot_id AS id FROM room_member m JOIN bot b ON b.id = m.bot_id WHERE m.room_id = ? AND b.archived_at IS NULL ORDER BY m.position, m.rowid',
        )
        .all(roomId) as { id: string }[]
    ).map((r) => r.id);
  }

  /** The chat's owner if still a member, else the room's lead if still one, else the first member. */
  #effectiveOwner(room: { lead_bot_id: string | null; owner_bot_id: string | null }, members: readonly string[]): string | null {
    if (room.owner_bot_id !== null && members.includes(room.owner_bot_id)) return room.owner_bot_id;
    if (room.lead_bot_id !== null && members.includes(room.lead_bot_id)) return room.lead_bot_id;
    return members[0] ?? null;
  }

  #mustGet(id: string): Room {
    const room = this.get(id);
    if (!room) throw new RoomStoreError('ROOM_NOT_FOUND');
    return room;
  }

  #assertLive(botIds: readonly string[]): void {
    const live = this.db.prepare('SELECT 1 FROM bot WHERE id = ? AND archived_at IS NULL');
    for (const botId of botIds) {
      if (live.get(botId) === undefined) throw new RoomStoreError('BOT_NOT_FOUND');
    }
  }

  #writeMembers(roomId: string, botIds: readonly string[]): void {
    this.db.prepare('DELETE FROM room_member WHERE room_id = ?').run(roomId);
    const insert = this.db.prepare('INSERT INTO room_member (room_id, bot_id, position) VALUES (?, ?, ?)');
    botIds.forEach((botId, i) => insert.run(roomId, botId, i));
  }

  #toRoom(r: RoomRow): Room {
    const memberIds = (
      this.db
        .prepare(
          `SELECT m.bot_id AS id FROM room_member m JOIN bot b ON b.id = m.bot_id
           WHERE m.room_id = ? AND b.archived_at IS NULL ORDER BY m.position, m.rowid`,
        )
        .all(r.id) as { id: string }[]
    ).map((m) => m.id);
    const lead = r.lead_bot_id !== null && memberIds.includes(r.lead_bot_id) ? r.lead_bot_id : (memberIds[0] ?? null);
    return {
      id: r.id,
      name: r.name,
      memberIds,
      leadBotId: lead,
      capDaily: r.cap_daily,
      pick: r.pick,
      createdAt: r.created_at,
      updatedAt: r.updated_at ?? r.created_at,
    };
  }
}
