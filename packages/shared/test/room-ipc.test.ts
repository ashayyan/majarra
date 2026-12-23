import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';
import { runEventPayloadSchema } from '../src/run-event.js';
import { MAX_ROOM_MEMBERS, ROOM_CHANNELS, ROOM_NAME_MAX, roomResponseSchemas, roomSchema } from '../src/room.js';

/** P2-B2: rooms over IPC. Requests and responses are strict; nothing extra crosses. */
const ROOM_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const A = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';
const B = '7f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f61';
const uuid = (i: number): string => `${String(i).padStart(8, '0')}-8b3d-4c5e-9f7a-1b2c3d4e5f60`;

const ok = (channel: string, payload: unknown) => parseIpcRequest(channel, payload).ok;

const room = {
  id: ROOM_ID,
  name: 'Starter team',
  memberIds: [A, B],
  leadBotId: A,
  capDaily: null,
  pick: 'lead',
  createdAt: '2026-12-11T08:00:00.000Z',
  updatedAt: '2026-12-11T08:00:00.000Z',
};

describe('room.* channels (P2-B2)', () => {
  it('are allowlisted', () => {
    expect([...ROOM_CHANNELS].sort()).toEqual([
      'room.create',
      'room.delete',
      'room.get',
      'room.list',
      'room.owner',
      'room.setOwner',
      'room.update',
    ]);
    for (const c of ROOM_CHANNELS) expect(IPC_CHANNEL_NAMES).toContain(c);
    expect(MAX_ROOM_MEMBERS).toBe(8);
  });

  it('room.owner takes a chat id; room.setOwner a chat id and a bot id (P12-H3)', () => {
    const bot = '00000000-0000-4000-8000-000000000001';
    expect(ok('room.owner', { threadId: 't1' })).toBe(true);
    expect(ok('room.owner', {})).toBe(false);
    expect(ok('room.owner', { threadId: 't1', botId: bot })).toBe(false);
    expect(ok('room.setOwner', { threadId: 't1', botId: bot })).toBe(true);
    expect(ok('room.setOwner', { threadId: 't1', botId: 'not-a-uuid' })).toBe(false);
    expect(ok('room.setOwner', { threadId: 't1' })).toBe(false);
  });

  it('room.list takes no arguments; room.get and room.delete a room id only', () => {
    expect(ok('room.list', {})).toBe(true);
    expect(ok('room.list', { all: true })).toBe(false);
    for (const c of ['room.get', 'room.delete']) {
      expect(ok(c, { roomId: ROOM_ID })).toBe(true);
      expect(ok(c, { roomId: 'room-1' })).toBe(false);
      expect(ok(c, { roomId: ROOM_ID, hard: true })).toBe(false);
    }
  });

  it('room.create needs a name and 1 to 8 distinct members; the lead must be one of them', () => {
    expect(ok('room.create', { name: 'Team', memberIds: [A] })).toBe(true);
    expect(ok('room.create', { name: '  Team  ', memberIds: [A, B], leadBotId: B })).toBe(true);
    expect(ok('room.create', { name: 'Team', memberIds: [A], leadBotId: B })).toBe(false);
    expect(ok('room.create', { name: 'Team', memberIds: [] })).toBe(false);
    expect(ok('room.create', { name: 'Team', memberIds: [A, A] })).toBe(false);
    expect(ok('room.create', { name: 'Team', memberIds: Array.from({ length: 9 }, (_, i) => uuid(i)) })).toBe(false);
    expect(ok('room.create', { name: '', memberIds: [A] })).toBe(false);
    expect(ok('room.create', { name: 'x'.repeat(ROOM_NAME_MAX + 1), memberIds: [A] })).toBe(false);
    expect(ok('room.create', { name: 'a‮b', memberIds: [A] })).toBe(false);
    expect(ok('room.create', { name: 'Team', memberIds: ['bot-general'] })).toBe(false);
    expect(ok('room.create', { name: 'Team', memberIds: [A], extra: 1 })).toBe(false);
  });

  it('room.update changes at least one of name, members, lead, who answers', () => {
    expect(ok('room.update', { roomId: ROOM_ID, name: 'New' })).toBe(true);
    expect(ok('room.update', { roomId: ROOM_ID, leadBotId: B })).toBe(true);
    expect(ok('room.update', { roomId: ROOM_ID, memberIds: [B], leadBotId: B })).toBe(true);
    expect(ok('room.update', { roomId: ROOM_ID, memberIds: [B], leadBotId: A })).toBe(false);
    expect(ok('room.update', { roomId: ROOM_ID, pick: 'best' })).toBe(true);
    expect(ok('room.update', { roomId: ROOM_ID, pick: 'worst' })).toBe(false);
    expect(ok('room.update', { roomId: ROOM_ID })).toBe(false);
    expect(ok('room.update', { roomId: ROOM_ID, archived: true })).toBe(false);
  });

  it('thread.create takes a bot or a room, never both', () => {
    expect(ok('thread.create', { title: 't', roomId: ROOM_ID })).toBe(true);
    expect(ok('thread.create', { title: 't', botId: A })).toBe(true);
    expect(ok('thread.create', { title: 't', botId: A, roomId: ROOM_ID })).toBe(false);
    expect(ok('thread.create', { title: 't', roomId: 'room-1' })).toBe(false);
  });

  it('responses are strict', () => {
    expect(roomSchema.safeParse(room).success).toBe(true);
    expect(roomSchema.safeParse({ ...room, leadBotId: null, memberIds: [] }).success).toBe(true);
    expect(roomSchema.safeParse({ ...room, secret: 1 }).success).toBe(false);
    expect(roomResponseSchemas['room.list'].safeParse({ rooms: [room] }).success).toBe(true);
    expect(roomResponseSchemas['room.delete'].safeParse({ deleted: true, archived: false }).success).toBe(true);
  });

  it('a run event may name the room member whose run it is', () => {
    const event = { type: 'result', runId: 'r1', seq: 0, status: 'completed' };
    expect(runEventPayloadSchema.safeParse({ threadId: ROOM_ID, event, botId: A }).success).toBe(true);
    expect(runEventPayloadSchema.safeParse({ threadId: ROOM_ID, event }).success).toBe(true);
    expect(runEventPayloadSchema.safeParse({ threadId: ROOM_ID, event, botId: '' }).success).toBe(false);
  });
});
