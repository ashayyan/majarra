/**
 * Rooms over the bridge (P2-F2, backend P2-B2). Checked and never throws, like bots/api.ts. Codes
 * are main's (ROOM_LEAD_NOT_MEMBER, NOT_FOUND, INVALID_PAYLOAD, ...) or UNAVAILABLE / BAD_RESPONSE.
 */
import { readRoom, type BridgeChannel, type BridgeRequests, type MajarraBridge, type RoomSummary } from '../bridge';

export type RoomResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

async function call<C extends BridgeChannel, T>(
  bridge: MajarraBridge,
  channel: C,
  payload: BridgeRequests[C],
  read: (data: unknown) => T | null,
): Promise<RoomResult<T>> {
  let answer: unknown;
  try {
    answer = await bridge.invoke(channel, payload);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const createRoom = (bridge: MajarraBridge, input: BridgeRequests['room.create']) =>
  call(bridge, 'room.create', input, readRoom);

export const updateRoom = (bridge: MajarraBridge, patch: BridgeRequests['room.update']) =>
  call(bridge, 'room.update', patch, readRoom);

/** archived: the room had chats, so they stay and keep working; the room leaves the rail. */
export const deleteRoom = (bridge: MajarraBridge, roomId: string) =>
  call(bridge, 'room.delete', { roomId }, (data) =>
    isRecord(data) && data.deleted === true && typeof data.archived === 'boolean' ? { archived: data.archived } : null,
  );

export type { RoomSummary };

/** P12-H3: a room chat's owner and its newest changes, newest first. */
export interface RoomOwnerView {
  threadId: string;
  ownerBotId: string | null;
  log: { fromBotId: string | null; toBotId: string; at: string }[];
}

const ROOM_OWNER_LOG_MAX = 20;
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128;

/** One room.owner / room.setOwner answer, field by field. */
export function readRoomOwner(raw: unknown): RoomOwnerView | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 3) return null;
  const { threadId, ownerBotId, log } = raw;
  if (!isId(threadId) || (ownerBotId !== null && !isId(ownerBotId))) return null;
  if (!Array.isArray(log) || log.length > ROOM_OWNER_LOG_MAX) return null;
  const changes: RoomOwnerView['log'] = [];
  for (const entry of log) {
    if (!isRecord(entry) || Object.keys(entry).length !== 3) return null;
    const { fromBotId, toBotId, at } = entry;
    if ((fromBotId !== null && !isId(fromBotId)) || !isId(toBotId) || typeof at !== 'string' || at.length > 64) return null;
    changes.push({ fromBotId, toBotId, at });
  }
  return { threadId, ownerBotId, log: changes };
}

export const getRoomOwner = (bridge: MajarraBridge, threadId: string) => {
  if (!bridge.channels.includes('room.owner')) return Promise.resolve<RoomResult<RoomOwnerView>>({ ok: false, code: 'NOT_IMPLEMENTED' });
  return call(bridge, 'room.owner', { threadId }, readRoomOwner);
};

export const setRoomOwner = (bridge: MajarraBridge, threadId: string, botId: string) =>
  call(bridge, 'room.setOwner', { threadId, botId }, readRoomOwner);
