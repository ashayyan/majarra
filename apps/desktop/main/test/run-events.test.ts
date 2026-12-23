import { describe, expect, it, vi } from 'vitest';
import { RUN_EVENT_CHANNEL, type RunEventPayload } from '@majarra/shared';
import { createRunEventSender, type PushTarget } from '../src/run-events.js';

const THREAD_ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';
const payload = (seq: number): RunEventPayload => ({
  threadId: THREAD_ID,
  event: { type: 'text_delta', runId: 'r1', seq, text: 'text' },
});

function target(destroyed = false) {
  const send = vi.fn<(channel: string, payload: unknown) => void>();
  const t: PushTarget = { isDestroyed: () => destroyed, send };
  return { ...t, send };
}

describe('createRunEventSender', () => {
  it('sends valid payloads on run.event to every live target, in call order', () => {
    const a = target();
    const b = target();
    const send = createRunEventSender(() => [a, b]);
    send(payload(0));
    send(payload(1));
    expect(a.send.mock.calls).toEqual([
      [RUN_EVENT_CHANNEL, payload(0)],
      [RUN_EVENT_CHANNEL, payload(1)],
    ]);
    expect(b.send).toHaveBeenCalledTimes(2);
  });

  it('skips destroyed targets', () => {
    const gone = target(true);
    createRunEventSender(() => [gone])(payload(0));
    expect(gone.send).not.toHaveBeenCalled();
  });

  it('drops a payload that fails the schema and reports only issue codes', () => {
    const live = target();
    const onDrop = vi.fn();
    const send = createRunEventSender(() => [live], { onDrop });
    send({ ...payload(0), extra: 'C:\\secret' } as unknown as RunEventPayload);
    expect(live.send).not.toHaveBeenCalled();
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(onDrop.mock.calls)).not.toContain('secret');
  });

  it('keeps sending to other targets when one throws', () => {
    const bad = { isDestroyed: () => false, send: vi.fn(() => { throw new Error('closed'); }) };
    const good = target();
    createRunEventSender(() => [bad, good])(payload(0));
    expect(good.send).toHaveBeenCalledTimes(1);
  });
});
