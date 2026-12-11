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
