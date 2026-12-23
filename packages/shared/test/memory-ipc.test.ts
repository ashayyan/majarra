import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';
import { MEMORY_CHANNELS, MEMORY_IMPORT_MAX, MEMORY_TEXT_MAX, memoryFactSchema, memoryResponseSchemas } from '../src/memory.js';

/** P2-B3: memory over IPC. Requests are strict; scope and botId must agree. */
const ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

const fact = {
  id: ID,
  scope: 'bot',
  botId: 'bot-a',
  text: 'Deploys go out on Sundays',
  source: 'extracted',
  runId: 'run-1',
  createdAt: '2026-12-11T09:00:00.000Z',
  supersededBy: null,
  pinned: true,
  outside: false,
};

const ok = (channel: string, payload: unknown) => parseIpcRequest(channel, payload).ok;

describe('memory.* channels (P2-B3)', () => {
  it('are allowlisted', () => {
    expect([...MEMORY_CHANNELS].sort()).toEqual([
      'memory.add',
      'memory.forget',
      'memory.importApply',
      'memory.importPick',
      'memory.list',
      'memory.pin',
      'memory.update',
    ]);
    for (const c of MEMORY_CHANNELS) expect(IPC_CHANNEL_NAMES).toContain(c);
  });

  it('memory.list takes a scope, a botId for bot scope only, and includeSuperseded', () => {
    expect(parseIpcRequest('memory.list', { scope: 'user' })).toEqual({
      ok: true,
      channel: 'memory.list',
      payload: { scope: 'user' },
    });
    expect(ok('memory.list', { scope: 'bot', botId: 'bot-a', includeSuperseded: true })).toBe(true);
    expect(ok('memory.list', { scope: 'bot' })).toBe(false);
    expect(ok('memory.list', { scope: 'user', botId: 'bot-a' })).toBe(false);
    expect(ok('memory.list', { scope: 'team' })).toBe(false);
    expect(ok('memory.list', { scope: 'user', includeSuperseded: 'yes' })).toBe(false);
    expect(ok('memory.list', { scope: 'user', extra: 1 })).toBe(false);
    expect(ok('memory.list', { scope: 'bot', botId: '' })).toBe(false);
    expect(ok('memory.list', { scope: 'bot', botId: 'x'.repeat(129) })).toBe(false);
    expect(ok('memory.list', null)).toBe(false);
  });

  it('memory.add takes text of 1..500 characters, trimmed', () => {
    expect(parseIpcRequest('memory.add', { scope: 'user', text: '  Lives in Riyadh ' })).toEqual({
      ok: true,
      channel: 'memory.add',
      payload: { scope: 'user', text: 'Lives in Riyadh' },
    });
    expect(ok('memory.add', { scope: 'bot', botId: 'bot-a', text: 'x' })).toBe(true);
    expect(ok('memory.add', { scope: 'user', text: 'x'.repeat(MEMORY_TEXT_MAX) })).toBe(true);
    expect(ok('memory.add', { scope: 'user', text: 'x'.repeat(MEMORY_TEXT_MAX + 1) })).toBe(false);
    expect(ok('memory.add', { scope: 'user', text: '   ' })).toBe(false);
    expect(ok('memory.add', { scope: 'user', text: 'x', botId: 'bot-a' })).toBe(false);
    expect(ok('memory.add', { scope: 'bot', text: 'x' })).toBe(false);
    // The renderer cannot claim a fact was extracted from a run.
    expect(ok('memory.add', { scope: 'user', text: 'x', source: 'extracted' })).toBe(false);
    expect(ok('memory.add', { scope: 'user', text: 'x', runId: 'run-1' })).toBe(false);
  });

  it('memory.update takes a fact id and the new text', () => {
    expect(ok('memory.update', { id: ID, text: 'new' })).toBe(true);
    expect(ok('memory.update', { id: 'nope', text: 'new' })).toBe(false);
    expect(ok('memory.update', { id: ID, text: '' })).toBe(false);
    expect(ok('memory.update', { id: ID, text: 'x'.repeat(MEMORY_TEXT_MAX + 1) })).toBe(false);
    expect(ok('memory.update', { id: ID, text: 'x', scope: 'user' })).toBe(false);
  });

  it('memory.forget takes a fact id only', () => {
    expect(ok('memory.forget', { id: ID })).toBe(true);
    expect(ok('memory.forget', { id: ID, all: true })).toBe(false);
    expect(ok('memory.forget', {})).toBe(false);
  });

  it('responses are strict', () => {
    expect(memoryFactSchema.safeParse(fact).success).toBe(true);
    expect(memoryFactSchema.safeParse({ ...fact, searchText: 'x' }).success).toBe(false);
    expect(memoryFactSchema.safeParse({ ...fact, text: 'x'.repeat(MEMORY_TEXT_MAX + 1) }).success).toBe(false);
    const pinned = { used: 120, max: 1500 };
    expect(memoryResponseSchemas['memory.list'].safeParse({ facts: [fact], pinned }).success).toBe(true);
    expect(memoryResponseSchemas['memory.list'].safeParse({ facts: [fact] }).success).toBe(false);
    expect(memoryFactSchema.safeParse({ ...fact, pinned: 1 }).success).toBe(false);
    expect(memoryResponseSchemas['memory.add'].safeParse({ fact }).success).toBe(true);
    expect(memoryResponseSchemas['memory.update'].safeParse({ fact }).success).toBe(true);
    expect(memoryResponseSchemas['memory.forget'].safeParse({ forgotten: true }).success).toBe(true);
    expect(memoryResponseSchemas['memory.forget'].safeParse({ forgotten: 1 }).success).toBe(false);
  });
});

describe('memory.pin (P8-B1)', () => {
  it('takes a fact id and whether it is always read', () => {
    expect(ok('memory.pin', { id: ID, pinned: true })).toBe(true);
    expect(ok('memory.pin', { id: ID, pinned: false })).toBe(true);
    expect(ok('memory.pin', { id: ID })).toBe(false);
    expect(ok('memory.pin', { id: ID, pinned: 'yes' })).toBe(false);
    expect(ok('memory.pin', { id: 'nope', pinned: true })).toBe(false);
  });

  it('answers the fact, or full with no fact', () => {
    expect(memoryResponseSchemas['memory.pin'].safeParse({ fact, full: false }).success).toBe(true);
    expect(memoryResponseSchemas['memory.pin'].safeParse({ fact: null, full: true }).success).toBe(true);
    expect(memoryResponseSchemas['memory.pin'].safeParse({ fact }).success).toBe(false);
  });
});

describe('memory import over IPC (P12-M2)', () => {
  const preview = { id: ID, origin: 'chatgpt', items: ['Likes tea'], instructions: 1, tooLong: 0, secrets: 0, more: 0 };
  it('memory.importPick takes nothing: the renderer never names a path', () => {
    expect(ok('memory.importPick', {})).toBe(true);
    expect(ok('memory.importPick', { path: 'C:/x.json' })).toBe(false);
  });

  it('memory.importApply names a preview and which facts, never their text', () => {
    expect(ok('memory.importApply', { scope: 'user', previewId: ID, picks: [0, 2] })).toBe(true);
    expect(ok('memory.importApply', { scope: 'bot', botId: 'bot-a', previewId: ID, picks: [0] })).toBe(true);
    expect(ok('memory.importApply', { scope: 'bot', previewId: ID, picks: [0] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', botId: 'bot-a', previewId: ID, picks: [0] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', previewId: ID, picks: [] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', previewId: ID, picks: [MEMORY_IMPORT_MAX] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', previewId: ID, picks: [1.5] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', previewId: ID, picks: [0], texts: ['x'] })).toBe(false);
    expect(ok('memory.importApply', { scope: 'user', previewId: 'nope', picks: [0] })).toBe(false);
  });

  it('import responses are strict', () => {
    expect(memoryResponseSchemas['memory.importPick'].safeParse({ preview }).success).toBe(true);
    expect(memoryResponseSchemas['memory.importPick'].safeParse({ preview: null }).success).toBe(true);
    expect(memoryResponseSchemas['memory.importPick'].safeParse({ preview: { ...preview, tooLarge: true } }).success).toBe(true);
    expect(memoryResponseSchemas['memory.importPick'].safeParse({ preview: { ...preview, path: '/x' } }).success).toBe(false);
    expect(memoryResponseSchemas['memory.importApply'].safeParse({ added: 2 }).success).toBe(true);
    expect(memoryResponseSchemas['memory.importApply'].safeParse({ added: -1 }).success).toBe(false);
  });
});
