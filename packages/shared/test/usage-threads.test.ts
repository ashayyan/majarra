import { describe, expect, it } from 'vitest';
import {
  IPC_CHANNEL_NAMES,
  parseIpcRequest,
  tokenSavingsSchema,
  usageResponseSchemas,
  usageThreadSchema,
  USAGE_THREADS_MAX,
} from '../src/index.js';

/** P9-F1: cache share per thread (usage.threads) and the token-saving switches. */
const THREAD = {
  threadId: '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60',
  title: 'Weekly report',
  runs: 3,
  tokens: 1500,
  inputTokens: 200,
  cacheReadTokens: 900,
  cacheWriteTokens: 100,
  cacheShare: 0.75,
};

describe('usage.threads (P9-F1)', () => {
  it('is allowlisted and takes a day count of 1 to 90 and nothing else', () => {
    expect(IPC_CHANNEL_NAMES).toContain('usage.threads');
    expect(parseIpcRequest('usage.threads', { days: 30 })).toEqual({ ok: true, channel: 'usage.threads', payload: { days: 30 } });
    expect(parseIpcRequest('usage.threads', { days: 0 }).ok).toBe(false);
    expect(parseIpcRequest('usage.threads', { days: 91 }).ok).toBe(false);
    expect(parseIpcRequest('usage.threads', {}).ok).toBe(false);
    expect(parseIpcRequest('usage.threads', { days: 7, threadId: THREAD.threadId }).ok).toBe(false);
  });

  it('carries whole counts, a share from 0 to 1 or null, and nothing more', () => {
    expect(usageThreadSchema.safeParse(THREAD).success).toBe(true);
    expect(usageThreadSchema.safeParse({ ...THREAD, cacheShare: null }).success).toBe(true);
    expect(usageThreadSchema.safeParse({ ...THREAD, cacheShare: 1.01 }).success).toBe(false);
    expect(usageThreadSchema.safeParse({ ...THREAD, runs: 1.5 }).success).toBe(false);
    expect(usageThreadSchema.safeParse({ ...THREAD, threadId: '' }).success).toBe(false);
    expect(usageThreadSchema.safeParse({ ...THREAD, title: 'x'.repeat(201) }).success).toBe(false);
    expect(usageThreadSchema.safeParse({ ...THREAD, text: 'hello' }).success).toBe(false);
  });

  it('lists at most USAGE_THREADS_MAX threads', () => {
    const many = Array.from({ length: USAGE_THREADS_MAX + 1 }, () => THREAD);
    expect(usageResponseSchemas['usage.threads'].safeParse({ threads: many }).success).toBe(false);
    expect(usageResponseSchemas['usage.threads'].safeParse({ threads: [THREAD] }).success).toBe(true);
  });
});

describe('token-saving switches (P9-F1)', () => {
  it('settings.getTokenSavings takes an empty object only', () => {
    expect(IPC_CHANNEL_NAMES).toContain('settings.getTokenSavings');
    expect(parseIpcRequest('settings.getTokenSavings', {}).ok).toBe(true);
    for (const payload of [undefined, null, { toolOutputStore: true }]) {
      expect(parseIpcRequest('settings.getTokenSavings', payload).ok).toBe(false);
    }
  });

  it('settings.setTokenSavings takes exactly { toolOutputStore, outputTrim }', () => {
    expect(IPC_CHANNEL_NAMES).toContain('settings.setTokenSavings');
    for (const toolOutputStore of [true, false]) {
      for (const outputTrim of [true, false]) {
        expect(parseIpcRequest('settings.setTokenSavings', { toolOutputStore, outputTrim })).toEqual({
          ok: true,
          channel: 'settings.setTokenSavings',
          payload: { toolOutputStore, outputTrim },
        });
      }
    }
    // Switches that are not built yet are not taken, and both built ones are needed.
    for (const payload of [
      {},
      { toolOutputStore: true },
      { outputTrim: true },
      { toolOutputStore: 'yes', outputTrim: false },
      { toolOutputStore: true, outputTrim: true, repoMap: true },
    ]) {
      expect(parseIpcRequest('settings.setTokenSavings', payload).ok).toBe(false);
    }
    expect(tokenSavingsSchema.safeParse({ toolOutputStore: false, outputTrim: false }).success).toBe(true);
  });
});
