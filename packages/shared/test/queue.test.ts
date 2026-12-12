import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES, QUEUE_CHANNELS, QUEUE_MAX_PER_THREAD, QUEUE_TEXT_MAX, ipcRequestSchemas, queueResponseSchemas } from '../src/index.js';

describe('thread queue IPC (P7-B1)', () => {
  it('every queue channel is a known IPC channel', () => {
    for (const c of QUEUE_CHANNELS) expect(IPC_CHANNEL_NAMES).toContain(c);
  });

  it('refuses an empty or whitespace message and a message over the limit', () => {
    const add = ipcRequestSchemas['thread.queue.add'];
    expect(add.safeParse({ threadId: 't', text: 'next, run the tests' }).success).toBe(true);
    expect(add.safeParse({ threadId: 't', text: '   \n' }).success).toBe(false);
    expect(add.safeParse({ threadId: 't', text: 'x'.repeat(QUEUE_TEXT_MAX + 1) }).success).toBe(false);
    expect(add.safeParse({ threadId: 't', text: 'x', extra: 1 }).success).toBe(false);
  });

  it('answers carry at most the per-thread limit', () => {
    const item = { id: 'q', text: 'x', createdAt: '2026-12-12T00:00:00.000Z' };
    const list = queueResponseSchemas['thread.queue.list'];
    expect(list.safeParse({ queued: Array.from({ length: QUEUE_MAX_PER_THREAD }, () => item) }).success).toBe(true);
    expect(list.safeParse({ queued: Array.from({ length: QUEUE_MAX_PER_THREAD + 1 }, () => item) }).success).toBe(false);
    expect(queueResponseSchemas['thread.queue.add'].safeParse({ queued: [], runId: null, problem: 'full' }).success).toBe(true);
  });
});
