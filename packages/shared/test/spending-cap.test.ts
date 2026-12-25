import { describe, expect, it } from 'vitest';
import {
  CAP_REACHED_CODES,
  CAP_SCOPES,
  ROOM_CAP_MAX_USD,
  ROOM_CAP_REACHED,
  RUN_STOP_REASONS,
  parseEngineEvent,
  parseIpcRequest,
  roomSchema,
  runStopSchema,
  spendingCapSchema,
} from '../src/index.js';

/** P2-B7: hard spending caps per room (and per routine, P5-B1), keyed by a cap scope. */
const ROOM_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const A = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';
const cap = { scope: 'room', scopeId: ROOM_ID, capUsd: 0.05, spentUsd: 0.06 } as const;
const ok = (channel: string, payload: unknown) => parseIpcRequest(channel, payload).ok;

describe('spending caps (P2-B7)', () => {
  it('names the scopes, the stop reasons and the refusal codes', () => {
    expect([...CAP_SCOPES]).toEqual(['room', 'routine']);
    expect([...RUN_STOP_REASONS]).toEqual(['budget', 'cap']);
    expect(ROOM_CAP_REACHED).toBe('ROOM_CAP_REACHED');
    expect(CAP_REACHED_CODES).toEqual({ room: 'ROOM_CAP_REACHED', routine: 'ROUTINE_CAP_REACHED' });
  });

  it('cap figures are strict: a known scope, its id, cap and spent, non-negative', () => {
    expect(spendingCapSchema.parse(cap)).toEqual(cap);
    expect(spendingCapSchema.parse({ ...cap, scope: 'routine', scopeId: 'routine-1' })).toMatchObject({ scope: 'routine' });
    expect(spendingCapSchema.safeParse({ ...cap, scope: 'bot' }).success).toBe(false);
    expect(spendingCapSchema.safeParse({ ...cap, scopeId: '' }).success).toBe(false);
    expect(spendingCapSchema.safeParse({ ...cap, capUsd: -1 }).success).toBe(false);
    expect(spendingCapSchema.safeParse({ ...cap, spentUsd: Number.POSITIVE_INFINITY }).success).toBe(false);
    expect(spendingCapSchema.safeParse({ ...cap, extra: 1 }).success).toBe(false);
  });

  it("a cap stop is reason 'cap' with the scope's figures; only on a cancelled result", () => {
    expect(runStopSchema.parse({ reason: 'cap', ...cap })).toEqual({ reason: 'cap', ...cap });
    expect(runStopSchema.safeParse({ reason: 'cap', botId: 'b', capUsd: 1, spentUsd: 1 }).success).toBe(false);
    const base = { type: 'result', runId: 'r', seq: 3 } as const;
    expect(parseEngineEvent({ ...base, status: 'cancelled', stop: { reason: 'cap', ...cap } }).ok).toBe(true);
    expect(parseEngineEvent({ ...base, status: 'completed', stop: { reason: 'cap', ...cap } }).ok).toBe(false);
  });

  it('room.create and room.update take capDaily: 0 to the max, or null', () => {
    expect(ROOM_CAP_MAX_USD).toBe(1000);
    expect(ok('room.create', { name: 'Team', memberIds: [A], capDaily: 2.5 })).toBe(true);
    expect(ok('room.create', { name: 'Team', memberIds: [A], capDaily: null })).toBe(true);
    expect(ok('room.create', { name: 'Team', memberIds: [A], capDaily: 0 })).toBe(true);
    expect(ok('room.create', { name: 'Team', memberIds: [A], capDaily: ROOM_CAP_MAX_USD })).toBe(true);
    expect(ok('room.create', { name: 'Team', memberIds: [A], capDaily: ROOM_CAP_MAX_USD + 0.01 })).toBe(false);
    expect(ok('room.create', { name: 'Team', memberIds: [A], capDaily: -0.01 })).toBe(false);
    expect(ok('room.create', { name: 'Team', memberIds: [A], capDaily: Number.NaN })).toBe(false);
    expect(ok('room.create', { name: 'Team', memberIds: [A], capDaily: '2' })).toBe(false);
    // capDaily alone is a change.
    expect(ok('room.update', { roomId: ROOM_ID, capDaily: 1 })).toBe(true);
    expect(ok('room.update', { roomId: ROOM_ID, capDaily: null })).toBe(true);
    expect(ok('room.update', { roomId: ROOM_ID, capDaily: 1001 })).toBe(false);
  });

  it('a room answers its cap (null: none)', () => {
    const room = {
      id: ROOM_ID,
      name: 'R',
      memberIds: [A],
      leadBotId: A,
      capDaily: 3,
      pick: 'lead',
      createdAt: 'x',
      updatedAt: 'x',
    };
    expect(roomSchema.safeParse(room).success).toBe(true);
    expect(roomSchema.safeParse({ ...room, capDaily: null }).success).toBe(true);
    expect(roomSchema.safeParse({ ...room, capDaily: -1 }).success).toBe(false);
    expect(roomSchema.safeParse({ ...room, capDaily: undefined }).success).toBe(false);
  });
});
