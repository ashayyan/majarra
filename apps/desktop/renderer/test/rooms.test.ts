import { describe, expect, it } from 'vitest';
import { BRIDGE_CHANNELS, MAX_ROOM_MEMBERS, listRooms, readRoom, type MajarraBridge } from '../src/bridge';
import { SAMPLE_BOTS, SAMPLE_ROOMS, createMockBridge } from '../src/mockBridge';
import { readRoomOwner } from '../src/rooms/api';

/** P2-B2: room.* on the bridge mirror and the mock. */
const answerOf = async (bridge: MajarraBridge, channel: Parameters<MajarraBridge['invoke']>[0], payload: unknown) =>
  (await bridge.invoke(channel, payload as never)) as { ok: boolean; data?: unknown; error?: { code: string } };

const [general, researcher, operator] = SAMPLE_BOTS.map((b) => b.id) as [string, string, string];

describe('room channels on the bridge', () => {
  it('are mirrored', () => {
    for (const c of ['room.list', 'room.get', 'room.create', 'room.update', 'room.delete']) {
      expect(BRIDGE_CHANNELS).toContain(c);
    }
    expect(MAX_ROOM_MEMBERS).toBe(8);
  });

  it('readRoom keeps a well-formed room and drops anything else', () => {
    const [room] = SAMPLE_ROOMS;
    expect(readRoom(room)).toEqual(room);
    expect(readRoom({ ...room, leadBotId: 'not-a-member' })).toBeNull();
    expect(readRoom({ ...room, name: '' })).toBeNull();
    expect(readRoom({ ...room, memberIds: 'x' })).toBeNull();
    expect(readRoom(null)).toBeNull();
  });

  it('listRooms answers the rooms, or a code; never throws', async () => {
    await expect(listRooms(createMockBridge())).resolves.toEqual({ ok: true, rooms: [...SAMPLE_ROOMS] });
    await expect(listRooms(createMockBridge({ fail: { 'room.list': 'NOT_IMPLEMENTED' } }))).resolves.toEqual({
      ok: false,
      code: 'NOT_IMPLEMENTED',
    });
    const throwing: MajarraBridge = { channels: BRIDGE_CHANNELS, invoke: () => Promise.reject(new Error('x')) };
    await expect(listRooms(throwing)).resolves.toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('mock room.* (P2-B2)', () => {
  it('the starter room holds the sample bots with General as lead', () => {
    expect(SAMPLE_ROOMS[0]).toMatchObject({ memberIds: [general, researcher, operator], leadBotId: general });
  });

  it('create, update (members, lead), delete, with the same rules as main', async () => {
    const bridge = createMockBridge();
    const created = await answerOf(bridge, 'room.create', { name: ' Pair ', memberIds: [researcher, operator] });
    expect(created).toMatchObject({ ok: true, data: { name: 'Pair', leadBotId: researcher } });
    const id = (created.data as { id: string }).id;
    expect(await answerOf(bridge, 'room.update', { roomId: id, leadBotId: general })).toMatchObject({
      ok: false,
      error: { code: 'ROOM_LEAD_NOT_MEMBER' },
    });
    expect(await answerOf(bridge, 'room.update', { roomId: id, memberIds: [operator] })).toMatchObject({
      ok: true,
      data: { memberIds: [operator], leadBotId: operator },
    });
    expect(await answerOf(bridge, 'room.create', { name: 'x', memberIds: [] })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
    const thread = await answerOf(bridge, 'thread.create', { title: 't', roomId: id });
    expect(thread).toMatchObject({ ok: true, data: { roomId: id } });
    expect(await answerOf(bridge, 'room.delete', { roomId: id })).toEqual({ ok: true, data: { deleted: true, archived: true } });
    expect(await answerOf(bridge, 'room.get', { roomId: id })).toEqual({ ok: true, data: null });
  });
});

describe('readRoomOwner (P12-H3)', () => {
  it('reads main’s answer field by field', () => {
    const ok = { threadId: 't', ownerBotId: 'b', log: [{ fromBotId: null, toBotId: 'b', at: '2026-12-12T00:00:00.000Z' }] };
    expect(readRoomOwner(ok)).toEqual(ok);
    expect(readRoomOwner({ ...ok, ownerBotId: null, log: [] })).toEqual({ threadId: 't', ownerBotId: null, log: [] });
    expect(readRoomOwner({ ...ok, extra: 1 })).toBeNull();
    expect(readRoomOwner({ ...ok, ownerBotId: 7 })).toBeNull();
    expect(readRoomOwner({ ...ok, log: [{ fromBotId: null, toBotId: '', at: 'x' }] })).toBeNull();
    expect(readRoomOwner({ ...ok, log: Array.from({ length: 21 }, () => ok.log[0]) })).toBeNull();
  });
});
