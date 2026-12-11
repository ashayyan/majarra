import { describe, expect, it, vi } from 'vitest';
import { THREAD_UPDATED_CHANNEL } from '@majarra/shared';
import type { PushTarget } from '../src/run-events.js';
import { createThreadUpdatedSender } from '../src/run-events.js';

/** P1.5-B6: a generated title reaches every window on thread.updated. */
const THREAD_ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

function target(destroyed = false) {
  const send = vi.fn<(channel: string, payload: unknown) => void>();
  const t: PushTarget = { isDestroyed: () => destroyed, send };
  return { ...t, send };
}

describe('createThreadUpdatedSender', () => {
  it('sends a valid update on thread.updated to every live window', () => {
    const a = target();
    const gone = target(true);
    createThreadUpdatedSender(() => [a, gone])({ threadId: THREAD_ID, title: 'خطة الإطلاق' });
    expect(a.send.mock.calls).toEqual([[THREAD_UPDATED_CHANNEL, { threadId: THREAD_ID, title: 'خطة الإطلاق' }]]);
    expect(gone.send).not.toHaveBeenCalled();
  });

  it('drops an invalid update and reports only issue codes', () => {
    const a = target();
    const onDrop = vi.fn();
    createThreadUpdatedSender(() => [a], { onDrop })({ threadId: 'nope', title: 'secret title' });
    expect(a.send).not.toHaveBeenCalled();
    expect(JSON.stringify(onDrop.mock.calls)).not.toContain('secret');
    expect(onDrop).toHaveBeenCalledTimes(1);
  });

  it('a window that throws does not stop the others', () => {
    const bad: PushTarget = {
      isDestroyed: () => false,
      send: () => {
        throw new Error('closed');
      },
    };
    const good = target();
    createThreadUpdatedSender(() => [bad, good])({ threadId: THREAD_ID, title: 'x' });
    expect(good.send).toHaveBeenCalledTimes(1);
  });
});
