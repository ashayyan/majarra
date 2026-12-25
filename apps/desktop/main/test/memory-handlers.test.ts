import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { MemoryStore, openDatabase, runMigrations, type MemoryFact } from '@majarra/core';
import { createDefaultHandlers, NotFoundError, NotImplementedError } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

/** P2-B3: memory.* over IPC, backed by the core MemoryStore. */
const at = '2026-12-11T09:00:00.000Z';

let db: DatabaseSync;
let memory: MemoryStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  db.prepare("INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('bot-a', 'A', 'a', 'claude', ?, ?)").run(
    at,
    at,
  );
  memory = new MemoryStore(db);
});
afterEach(() => db.close());

describe('memory.* handlers (P2-B3)', () => {
  it('are not implemented without a memory store', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['memory.list']({ scope: 'user' })).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['memory.add']({ scope: 'user', text: 'x' })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('a fact that holds a key is kept only when the person says to save it as it is, and that yes is not stored', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', memory }));
    const add = vi.spyOn(memory, 'add');
    const text = `The key is ${['gh', 'p_'].join('')}${'a1B2'.repeat(9)}`;
    await expect(dispatch('memory.add', { scope: 'user', text })).resolves.toMatchObject({ ok: false, error: { code: 'SECRET_IN_TEXT' } });
    expect(memory.list({ scope: 'user' })).toEqual([]);

    await expect(dispatch('memory.add', { scope: 'user', text, secretOk: true })).resolves.toMatchObject({ ok: true });
    expect(add).toHaveBeenCalledExactlyOnceWith({ scope: 'user', text, pinned: 'if_room' });
    const [fact] = memory.list({ scope: 'user' });
    const changed = { id: fact?.id ?? '', text: `${text} now` };
    await expect(dispatch('memory.update', changed)).resolves.toMatchObject({ ok: false, error: { code: 'SECRET_IN_TEXT' } });
    await expect(dispatch('memory.update', { ...changed, secretOk: true })).resolves.toMatchObject({ ok: true });
  });

  it('add, list, update (supersede) and forget', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory });
    const { fact } = await handlers['memory.add']({ scope: 'user', text: 'Lives in Riyadh' });
    expect(fact).toMatchObject({ scope: 'user', botId: null, text: 'Lives in Riyadh', source: 'user', supersededBy: null });
    await handlers['memory.add']({ scope: 'bot', botId: 'bot-a', text: 'Uses pnpm' });

    const { fact: edited } = await handlers['memory.update']({ id: fact.id, text: 'Lives in Jeddah' });
    expect((await handlers['memory.list']({ scope: 'user' })).facts.map((f) => f.text)).toEqual(['Lives in Jeddah']);
    const audit = await handlers['memory.list']({ scope: 'user', includeSuperseded: true });
    expect(audit.facts.map((f) => [f.text, f.supersededBy])).toEqual([
      ['Lives in Jeddah', null],
      ['Lives in Riyadh', edited.id],
    ]);
    expect((await handlers['memory.list']({ scope: 'bot', botId: 'bot-a' })).facts.map((f) => f.text)).toEqual([
      'Uses pnpm',
    ]);

    await expect(handlers['memory.forget']({ id: edited.id })).resolves.toEqual({ forgotten: true });
    await expect(handlers['memory.forget']({ id: edited.id })).resolves.toEqual({ forgotten: false });
    expect((await handlers['memory.list']({ scope: 'user', includeSuperseded: true })).facts).toEqual([]);
  });

  it('answers NOT_FOUND for an unknown fact or bot', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory });
    await expect(
      handlers['memory.update']({ id: '00000000-0000-4000-8000-000000000000', text: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(handlers['memory.add']({ scope: 'bot', botId: 'nope', text: 'x' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('memory.add', { scope: 'bot', botId: 'nope', text: 'x' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('sends only schema fields and drops a malformed fact', async () => {
    const good: MemoryFact = {
      id: '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60',
      scope: 'user',
      botId: null,
      text: 'ok',
      source: 'user',
      runId: null,
      createdAt: at,
      supersededBy: null,
      pinned: false,
      outside: false,
    };
    const fake = {
      list: vi.fn(() => [{ ...good, searchText: 'leak' } as MemoryFact, { ...good, id: 'not-a-uuid' }]),
      add: vi.fn(),
      supersede: vi.fn(),
      forget: vi.fn(),
      pinnedUsage: vi.fn(() => ({ used: 0, max: 1500 })),
      setPinned: vi.fn(),
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory: fake });
    await expect(handlers['memory.list']({ scope: 'user' })).resolves.toEqual({ facts: [good], pinned: { used: 0, max: 1500 } });
  });

  it('the dispatcher rejects bad payloads before the store sees them', async () => {
    const fake = { list: vi.fn(() => []), add: vi.fn(), supersede: vi.fn(), forget: vi.fn(() => false), pinnedUsage: vi.fn(), setPinned: vi.fn() };
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', memory: fake }));
    for (const [channel, payload] of [
      ['memory.list', { scope: 'bot' }],
      ['memory.list', { scope: 'user', botId: 'bot-a' }],
      ['memory.add', { scope: 'user', text: 'x'.repeat(501) }],
      ['memory.add', { scope: 'user', text: 'x', source: 'extracted', runId: 'r1' }],
      ['memory.update', { id: 'x', text: 'y' }],
      ['memory.forget', { id: '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60', cascade: true }],
      ['memory.pin', { id: '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60' }],
    ] as const) {
      await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(fake.list).not.toHaveBeenCalled();
    expect(fake.add).not.toHaveBeenCalled();
    expect(fake.supersede).not.toHaveBeenCalled();
    expect(fake.forget).not.toHaveBeenCalled();
    expect(fake.setPinned).not.toHaveBeenCalled();
  });
});

describe('memory split (P8-B1)', () => {
  it('a fact the person adds is always read while it fits, then goes to the archive', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory });
    for (const ch of ['a', 'b', 'c']) await handlers['memory.add']({ scope: 'user', text: ch.repeat(500) });
    const { fact } = await handlers['memory.add']({ scope: 'user', text: 'Has two cats' });
    expect(fact.pinned).toBe(false);
    const listed = await handlers['memory.list']({ scope: 'user' });
    expect(listed.pinned).toEqual({ used: 1500, max: 1500 });
    expect(listed.facts.filter((f) => f.pinned)).toHaveLength(3);
  });

  it('memory.pin moves a fact in and out, and says full instead of passing the cap', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory });
    const { fact: big } = await handlers['memory.add']({ scope: 'bot', botId: 'bot-a', text: 'x'.repeat(500) });
    for (const ch of ['a', 'b', 'c', 'd']) await handlers['memory.add']({ scope: 'bot', botId: 'bot-a', text: ch.repeat(500) });
    const { fact: small } = await handlers['memory.add']({ scope: 'bot', botId: 'bot-a', text: 'Uses pnpm' });
    expect(small.pinned).toBe(false);
    await expect(handlers['memory.pin']({ id: small.id, pinned: true })).resolves.toEqual({ fact: null, full: true });
    await expect(handlers['memory.pin']({ id: big.id, pinned: false })).resolves.toMatchObject({ fact: { pinned: false }, full: false });
    await expect(handlers['memory.pin']({ id: small.id, pinned: true })).resolves.toMatchObject({ fact: { pinned: true }, full: false });
    await expect(handlers['memory.pin']({ id: '00000000-0000-4000-8000-000000000000', pinned: true })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('imported facts go to the archive, not the always-read memory', async () => {
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      memory,
      pickMemoryExport: async () => ({ name: 'facts.txt', text: 'Lives in Riyadh\nPlays oud' }),
    });
    const { preview } = await handlers['memory.importPick']({});
    await handlers['memory.importApply']({ scope: 'user', previewId: preview?.id ?? '', picks: [0, 1] });
    expect(memory.pinned({ scope: 'user' })).toEqual([]);
    expect(memory.list({ scope: 'user' })).toHaveLength(2);
  });
});

describe('memory.importPick / importApply (P12-M2)', () => {
  const recorded: { kind: string; summary?: string; botId?: string }[] = [];
  const auditSink = {
    record: (e: { kind: string; summary?: string; botId?: string }) => {
      recorded.push({ ...e });
      return true;
    },
    list: () => ({ entries: [], nextBefore: null }) as never,
    range: () => [] as never,
  };
  const exportText = ['Lives in Riyadh', 'Always answer in English', 'Plays oud', 'My card is 4242 4242 4242 4242', 'Has two cats'].join('\n');
  const withPicker = (file: { name: string; text: string; tooLarge?: true } | null) =>
    createDefaultHandlers({ appVersion: '0.0.0', memory, audit: auditSink as never, pickMemoryExport: async () => file });

  beforeEach(() => {
    recorded.length = 0;
  });

  it('are not implemented without a picker, and apply needs a preview', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory });
    await expect(handlers['memory.importPick']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(
      handlers['memory.importApply']({ scope: 'user', previewId: '00000000-0000-4000-8000-000000000000', picks: [0] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('a closed dialog gives no preview', async () => {
    await expect(withPicker(null)['memory.importPick']({})).resolves.toEqual({ preview: null });
  });

  it('shows what was found, keeps only the picked facts, and logs only the count', async () => {
    const handlers = withPicker({ name: 'chatgpt-memories.txt', text: exportText });
    const { preview } = await handlers['memory.importPick']({});
    expect(preview).toMatchObject({ origin: 'chatgpt', items: ['Lives in Riyadh', 'Plays oud', 'Has two cats'], instructions: 1, secrets: 1 });
    expect(JSON.stringify(preview)).not.toContain('4242');
    if (!preview) throw new Error('no preview');
    await expect(handlers['memory.importApply']({ scope: 'user', previewId: preview.id, picks: [0, 2, 2, 9] })).resolves.toEqual({
      added: 2,
    });
    const facts = (await handlers['memory.list']({ scope: 'user' })).facts;
    expect(facts.map((f) => f.text).sort()).toEqual(['Has two cats', 'Lives in Riyadh']);
    expect(facts.every((f) => f.source === 'user')).toBe(true);
    expect(recorded).toEqual([{ kind: 'bot_change', summary: 'memory: imported 2 facts' }]);
    expect(JSON.stringify(recorded)).not.toContain('Riyadh');
    // A preview is used once.
    await expect(handlers['memory.importApply']({ scope: 'user', previewId: preview.id, picks: [1] })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('keeps facts for one bot, and an unknown bot is NOT_FOUND', async () => {
    const handlers = withPicker({ name: 'facts.txt', text: exportText });
    const first = (await handlers['memory.importPick']({})).preview;
    if (!first) throw new Error('no preview');
    await handlers['memory.importApply']({ scope: 'bot', botId: 'bot-a', previewId: first.id, picks: [1] });
    expect((await handlers['memory.list']({ scope: 'bot', botId: 'bot-a' })).facts.map((f) => f.text)).toEqual(['Plays oud']);
    const second = (await handlers['memory.importPick']({})).preview;
    if (!second) throw new Error('no preview');
    await expect(
      handlers['memory.importApply']({ scope: 'bot', botId: 'nope', previewId: second.id, picks: [0] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('keeps only the newest three previews and flags a file too large to read', async () => {
    const handlers = withPicker({ name: 'facts.txt', text: exportText });
    const ids: string[] = [];
    for (let i = 0; i < 4; i += 1) ids.push((await handlers['memory.importPick']({})).preview?.id ?? '');
    await expect(handlers['memory.importApply']({ scope: 'user', previewId: ids[0] ?? '', picks: [0] })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(handlers['memory.importApply']({ scope: 'user', previewId: ids[3] ?? '', picks: [0] })).resolves.toEqual({ added: 1 });
    const big = await withPicker({ name: 'conversations.json', text: '', tooLarge: true })['memory.importPick']({});
    expect(big.preview).toMatchObject({ items: [], tooLarge: true });
  });

  it('the dispatcher refuses picks out of range', async () => {
    const dispatch = createIpcDispatcher(withPicker({ name: 'facts.txt', text: exportText }));
    await expect(
      dispatch('memory.importApply', { scope: 'user', previewId: '00000000-0000-4000-8000-000000000000', picks: [300] }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      dispatch('memory.importApply', { scope: 'user', previewId: '00000000-0000-4000-8000-000000000000', picks: [] }),
    ).resolves.toMatchObject({ ok: false });
  });
});
