import { describe, expect, it } from 'vitest';
import { THREAD_UPDATED_CHANNEL } from '../src/channels.js';
import { parseThreadUpdatedPayload } from '../src/thread-updated.js';

/** P1.5-B6: main tells the renderer a thread's row changed (a generated title). */
const THREAD_ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

describe('thread.updated payload', () => {
  it('is pushed on thread.updated', () => {
    expect(THREAD_UPDATED_CHANNEL).toBe('thread.updated');
  });

  it('accepts a thread id and its new title', () => {
    expect(parseThreadUpdatedPayload({ threadId: THREAD_ID, title: 'خطة الإطلاق' })).toEqual({
      ok: true,
      payload: { threadId: THREAD_ID, title: 'خطة الإطلاق' },
    });
  });

  it.each([
    { threadId: 'not-a-uuid', title: 'x' },
    { threadId: THREAD_ID, title: '' },
    { threadId: THREAD_ID, title: 'x'.repeat(201) },
    { threadId: THREAD_ID, title: 'x', extra: true },
    { threadId: THREAD_ID },
  ])('rejects %j with issue codes only, never the values', (value) => {
    const r = parseThreadUpdatedPayload(value);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('not-a-uuid');
  });
});
