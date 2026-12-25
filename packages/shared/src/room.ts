import { z } from 'zod';
import { MAX_BOTS } from './bot.js';
import { ROOM_CAP_MAX_USD } from './budget.js';

/**
 * Rooms (P2-B2, PLAN §3): a named group of bots with one lead. A message in a room thread goes to
 * every member it @mentions, in mention order; a message with no mention goes to the lead.
 */

export const ROOM_NAME_MAX = 60;
export const ROOM_PICKS = ['lead', 'best'] as const;
/** Every live bot may sit in one room. */
export const MAX_ROOM_MEMBERS = MAX_BOTS;

/** C0/C1 controls and the bidi embedding, override and isolate marks, as for bot names. */
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

export const roomNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(ROOM_NAME_MAX)
  .refine((n) => !UNSAFE_NAME_CHARS.test(n), { message: 'Name has control characters' });

const roomId = z.uuid();
const botId = z.uuid();
const threadId = z.string().min(1).max(128);

/** How many of a room chat's newest owner changes room.owner returns (P12-H3). */
export const ROOM_OWNER_LOG_MAX = 20;

/** One owner change: who had the work (null: nobody yet), who got it, and when. */
export const roomOwnerChangeSchema = z.strictObject({
  fromBotId: z.string().min(1).max(128).nullable(),
  toBotId: z.string().min(1).max(128),
  at: z.string().max(64),
});

/**
 * P12-H3: a room chat's owner, the member its untagged messages go to and who answers for the
 * work. It starts as the room's lead; null only when the room has no members left.
 */
export const roomOwnerSchema = z.strictObject({
  threadId,
  ownerBotId: z.string().min(1).max(128).nullable(),
  /** Newest first, at most ROOM_OWNER_LOG_MAX. */
  log: z.array(roomOwnerChangeSchema).max(ROOM_OWNER_LOG_MAX),
});

/** Members in order (the order the room view lists them); no bot twice. */
const memberIds = z
  .array(botId)
  .min(1)
  .max(MAX_ROOM_MEMBERS)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'A bot is listed twice' });

const leadIsMember = (r: { memberIds?: readonly string[] | undefined; leadBotId?: string | undefined }): boolean =>
  r.memberIds === undefined || r.leadBotId === undefined || r.memberIds.includes(r.leadBotId);

/**
 * P2-B7: the room's daily spending cap in USD (null: none). Every foreground run in the room's
 * threads counts, whichever member ran it; reset at local midnight, the ledger's day boundary.
 */
const capDaily = z.number().finite().min(0).max(ROOM_CAP_MAX_USD).nullable();

/** A new room: name and members; the lead defaults to the first member; no cap unless given. */
export const roomCreateSchema = z
  .strictObject({ name: roomNameSchema, memberIds, leadBotId: botId.optional(), capDaily: capDaily.optional() })
  .refine(leadIsMember, { message: 'The lead must be a member', path: ['leadBotId'] });

const patchFields = {
  name: roomNameSchema.optional(),
  memberIds: memberIds.optional(),
  leadBotId: botId.optional(),
  capDaily: capDaily.optional(),
  pick: z.enum(ROOM_PICKS).optional(),
};

/**
 * The fields room.update changes; at least one. `capDaily` null removes the cap. `memberIds` replaces the whole member list (add,
 * remove, reorder); a lead that is no longer a member hands over to the first member.
 */
export const roomPatchSchema = z
  .strictObject(patchFields)
  .refine((p) => Object.keys(p).length > 0, { message: 'Nothing to update' })
  .refine(leadIsMember, { message: 'The lead must be a member', path: ['leadBotId'] });

export const roomRequestSchemas = {
  // Live rooms, oldest first. No arguments.
  'room.list': z.strictObject({}),
  'room.get': z.strictObject({ roomId }),
  'room.create': roomCreateSchema,
  'room.update': z
    .strictObject({ roomId, ...patchFields })
    .refine((p) => Object.keys(p).some((k) => k !== 'roomId'), { message: 'Nothing to update' })
    .refine(leadIsMember, { message: 'The lead must be a member', path: ['leadBotId'] }),
  // A room with threads is archived (its threads keep working), one without is removed.
  'room.delete': z.strictObject({ roomId }),
  // P12-H3: who owns a room chat's work, and the changes so far.
  'room.owner': z.strictObject({ threadId }),
  // Hand a room chat's work to another member. Logged.
  'room.setOwner': z.strictObject({ threadId, botId }),
} as const;

export const roomSchema = z.strictObject({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(ROOM_NAME_MAX),
  /** Live members in order. Empty only once every member was deleted. */
  memberIds: z.array(z.string().min(1).max(128)).max(MAX_ROOM_MEMBERS),
  /** The member an untagged message goes to; null only for a room with no members left. */
  leadBotId: z.string().min(1).max(128).nullable(),
  /** The daily spending cap in USD (P2-B7); null: none. */
  capDaily,
  /** best: with nobody named, the member whose job fits the words; lead: the room's owner. */
  pick: z.enum(ROOM_PICKS),
  createdAt: z.string().max(64),
  updatedAt: z.string().max(64),
});

export const roomResponseSchemas = {
  'room.list': z.strictObject({ rooms: z.array(roomSchema).max(1000) }),
  'room.get': roomSchema.nullable(),
  'room.create': roomSchema,
  'room.update': roomSchema,
  'room.delete': z.strictObject({ deleted: z.literal(true), archived: z.boolean() }),
  'room.owner': roomOwnerSchema,
  'room.setOwner': roomOwnerSchema,
} as const;

export type RoomChannel = keyof typeof roomRequestSchemas;
export const ROOM_CHANNELS: readonly RoomChannel[] = Object.freeze(Object.keys(roomRequestSchemas) as RoomChannel[]);

export type Room = z.output<typeof roomSchema>;
export type RoomCreateInput = z.output<typeof roomCreateSchema>;
export type RoomPatch = z.output<typeof roomPatchSchema>;
export type RoomListResponse = z.output<(typeof roomResponseSchemas)['room.list']>;
export type RoomDeleteResponse = z.output<(typeof roomResponseSchemas)['room.delete']>;
export type RoomOwner = z.output<typeof roomOwnerSchema>;
export type RoomOwnerChange = z.output<typeof roomOwnerChangeSchema>;

/**
 * Error codes of room.* and of thread.send in a room, besides the shared ones (NOT_FOUND for an
 * unknown room or member bot, INVALID_PAYLOAD). ROOM_LEAD_NOT_MEMBER: room.update named a lead
 * outside the member list (room.setOwner: named a bot outside the room). ROOM_EMPTY: a message to a
 * room with no members left.
 */
export const ROOM_ERROR_CODES = Object.freeze(['ROOM_LEAD_NOT_MEMBER', 'ROOM_EMPTY'] as const);
export type RoomErrorCode = (typeof ROOM_ERROR_CODES)[number];
