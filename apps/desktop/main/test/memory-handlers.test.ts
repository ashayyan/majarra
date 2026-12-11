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
    };
    const fake = {
      list: vi.fn(() => [{ ...good, searchText: 'leak' } as MemoryFact, { ...good, id: 'not-a-uuid' }]),
      add: vi.fn(),
      supersede: vi.fn(),
      forget: vi.fn(),
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory: fake });
    await expect(handlers['memory.list']({ scope: 'user' })).resolves.toEqual({ facts: [good] });
  });

  it('the dispatcher rejects bad payloads before the store sees them', async () => {
    const fake = { list: vi.fn(() => []), add: vi.fn(), supersede: vi.fn(), forget: vi.fn(() => false) };
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', memory: fake }));
    for (const [channel, payload] of [
      ['memory.list', { scope: 'bot' }],
      ['memory.list', { scope: 'user', botId: 'bot-a' }],
      ['memory.add', { scope: 'user', text: 'x'.repeat(501) }],
      ['memory.add', { scope: 'user', text: 'x', source: 'extracted', runId: 'r1' }],
      ['memory.update', { id: 'x', text: 'y' }],
      ['memory.forget', { id: '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60', cascade: true }],
    ] as const) {
      await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(fake.list).not.toHaveBeenCalled();
    expect(fake.add).not.toHaveBeenCalled();
    expect(fake.supersede).not.toHaveBeenCalled();
    expect(fake.forget).not.toHaveBeenCalled();
  });
});
