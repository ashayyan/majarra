import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { IPC_CHANNELS } from '@majarra/shared';
import { ThreadStore, openDatabase, runMigrations } from '@majarra/core';
import { createDefaultHandlers, NotFoundError, NotImplementedError } from '../src/handlers.js';

describe('createDefaultHandlers without a store', () => {
  const handlers = createDefaultHandlers({ appVersion: '0.0.0' });

  it('covers every allowlisted channel', () => {
    expect(Object.keys(handlers).sort()).toEqual([...IPC_CHANNELS].sort());
  });

  it('answers app.ping with the nonce and version', async () => {
    await expect(handlers['app.ping']({ nonce: 'abc' })).resolves.toEqual({
      pong: true,
      nonce: 'abc',
      version: '0.0.0',
    });
  });

  it('marks thread handlers as not implemented yet', async () => {
    await expect(handlers['thread.list']({})).rejects.toBeInstanceOf(NotImplementedError);
  });
});

describe('createDefaultHandlers with a thread store', () => {
  let db: DatabaseSync;
  let handlers: ReturnType<typeof createDefaultHandlers>;

  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    handlers = createDefaultHandlers({ appVersion: '0.0.0', threads: new ThreadStore(db) });
  });
  afterEach(() => db.close());

  it('creates, lists, sends to and reads back a thread', async () => {
    const created = await handlers['thread.create']({ title: 'أول محادثة' });
    await expect(handlers['thread.list']({})).resolves.toEqual([created]);

    const message = await handlers['thread.send']({ threadId: created.id, text: 'مرحبا' });
    expect(message).toMatchObject({ threadId: created.id, role: 'user', text: 'مرحبا' });

    await expect(handlers['thread.get']({ threadId: created.id })).resolves.toMatchObject({
      id: created.id,
      title: 'أول محادثة',
      messages: [message],
    });
  });

  it('returns null for an unknown thread', async () => {
    await expect(handlers['thread.get']({ threadId: '0f8fad5b-d9cb-469f-a165-70867728950e' })).resolves.toBeNull();
  });

  it('reports a send to an unknown thread as not found', async () => {
    await expect(
      handlers['thread.send']({ threadId: '0f8fad5b-d9cb-469f-a165-70867728950e', text: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
