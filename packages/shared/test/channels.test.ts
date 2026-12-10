import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES, isIpcChannelName } from '../src/channels.js';
import { IPC_CHANNELS } from '../src/ipc.js';

describe('zod-free channel list', () => {
  it('matches the validated allowlist exactly', () => {
    expect([...IPC_CHANNEL_NAMES].sort()).toEqual([...IPC_CHANNELS].sort());
  });

  it('is frozen', () => {
    expect(Object.isFrozen(IPC_CHANNEL_NAMES)).toBe(true);
  });

  it('recognises only listed names', () => {
    expect(isIpcChannelName('app.ping')).toBe(true);
    for (const v of ['shell.exec', '__proto__', 'constructor', '', 1, null]) {
      expect(isIpcChannelName(v)).toBe(false);
    }
  });
});
