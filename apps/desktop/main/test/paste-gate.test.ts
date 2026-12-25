/** Contract section 6: every channel that carries the person's words to a model holds a pasted key back. */
import { describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS, ipcRequestSchemas, type IpcChannel } from '@majarra/shared';
import { createIpcDispatcher, type IpcHandlers } from '../src/ipc-router.js';
import { guardWords } from '../src/paste-gate.js';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const KEY = `sk-${'aB3dE5fG7hJ9'.repeat(3)}`;
const WORDS = `Deploy it with ${KEY}`;

/** One request for each channel, with the key in the person's words. */
const HELD: Readonly<Record<string, object>> = {
  'thread.send': { threadId: ID, text: WORDS },
  'thread.fork': { threadId: ID, messageId: ID, text: WORDS },
  'thread.queue.add': { threadId: ID, text: WORDS },
  'thread.queue.steer': { threadId: ID, text: WORDS },
  'thread.queue.edit': { threadId: ID, id: ID, text: WORDS },
  'job.start': { threadId: ID, goal: WORDS },
  'job.answer': { jobId: ID, text: WORDS },
  'team.run': { teamId: ID, goal: WORDS },
  'pipeline.start': { title: 'Post', goal: WORDS, botIds: [ID, ID] },
  'side.ask': { threadId: ID, sideId: null, text: WORDS },
  'plan.approve': { threadId: ID, planId: ID, text: WORDS },
  'attach.text': { name: 'Pasted text', text: WORDS },
  'askBar.ask': { text: WORDS },
  'godMode.answer': { entryId: ID, answer: 'text', text: WORDS },
};

function app() {
  const handler = vi.fn<(payload: unknown) => Promise<unknown>>(() => Promise.resolve('sent'));
  const onError = vi.fn();
  const onHeld = vi.fn();
  const handlers = Object.fromEntries(IPC_CHANNELS.map((c) => [c, handler])) as unknown as IpcHandlers;
  return { handler, onError, onHeld, dispatch: createIpcDispatcher(handlers, { onError, onHeld }) };
}

describe('the paste gate', () => {
  it('covers every channel where the person can say "send as it is"', () => {
    const takes = (schema: unknown): boolean => {
      const { shape, options } = schema as { shape?: object; options?: readonly unknown[] };
      return (shape !== undefined && 'secretOk' in shape) || (options?.some(takes) ?? false);
    };
    expect(IPC_CHANNELS.filter((c) => takes(ipcRequestSchemas[c])).toSorted()).toEqual(Object.keys(HELD).toSorted());
  });

  it.each(Object.entries(HELD))('every channel in the list is held and goes with secretOk: %s', async (channel, payload) => {
    const { handler, onError, onHeld, dispatch } = app();
    const held = await dispatch(channel, payload);
    expect(held).toEqual({ ok: false, error: { code: 'SECRET_IN_TEXT', message: expect.any(String) as string, secrets: ['api_key'] } });
    expect(JSON.stringify(held)).not.toContain(KEY);
    expect(handler).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(onHeld.mock.calls).toEqual([[channel]]);
    await expect(dispatch(channel, { ...payload, secretOk: true })).resolves.toEqual({ ok: true, data: 'sent' });
    await expect(dispatch(channel, JSON.parse(JSON.stringify(payload).replace(KEY, 'care')))).resolves.toEqual({ ok: true, data: 'sent' });
  });

  it('lets a request without words through', async () => {
    const { dispatch } = app();
    for (const [channel, payload] of [
      ['thread.fork', { threadId: ID, messageId: ID }],
      ['godMode.answer', { entryId: ID, answer: 'done' }],
    ] satisfies [IpcChannel, object][])
      await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: true });
  });

  it('tells each kind once', () => {
    expect(() => guardWords(`${KEY} ${KEY}x ghp_${'aB3dE5fG7h'.repeat(4)}`)).toThrow(expect.objectContaining({ secrets: ['api_key', 'access_token'] }) as Error);
  });
});
