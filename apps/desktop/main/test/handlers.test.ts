import { describe, expect, it } from 'vitest';
import { IPC_CHANNELS } from '@majarra/shared';
import { createDefaultHandlers, NotImplementedError } from '../src/handlers.js';

describe('createDefaultHandlers', () => {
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
