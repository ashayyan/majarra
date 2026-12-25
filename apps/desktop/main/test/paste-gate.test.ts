/** Contract section 6: every channel that carries the person's words to a model holds a pasted key back. */
import { describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS, ipcRequestSchemas, type IpcChannel } from '@majarra/shared';
import { createIpcDispatcher, type IpcHandlers } from '../src/ipc-router.js';
import { askBarTitle } from '../src/ask-bar.js';
import { chatName, guardWords } from '../src/paste-gate.js';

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
  'side.ask': { threadId: ID, sideId: null, text: WORDS },
  'plan.approve': { threadId: ID, planId: ID, text: WORDS },
  'attach.text': { name: 'Pasted text', text: WORDS },
  'askBar.ask': { text: WORDS },
  'godMode.answer': { entryId: ID, answer: 'text', text: WORDS },
  'thread.create': { title: WORDS },
  'routine.create': { name: 'Deploy', botId: ID, prompt: WORDS, schedule: { kind: 'interval', minutes: 60 } },
  'routine.update': { routineId: ID, prompt: WORDS },
  'bot.create': { name: 'Deployer', avatar: 'sky', rolePrompt: WORDS },
  'bot.update': { botId: ID, rolePrompt: WORDS },
  'bot.draft': { description: WORDS },
};

/** Where a key has no place at all: main refuses it and there is no "send as it is". */
const NEVER: Readonly<Record<string, object>> = {
  'thread.rename': { threadId: ID, title: WORDS },
  'skills.draft': { instructions: WORDS },
};

/** Every other place of a request that takes words: a key is found there too. */
const ALSO: readonly (readonly [string, object])[] = [
  ['thread.create', { title: 'Deploy it with', words: `Deploy it with ${'care '.repeat(20)}${KEY}` }],
  ['routine.create', { name: WORDS, botId: ID, prompt: 'Deploy it', schedule: { kind: 'interval', minutes: 60 } }],
  ['routine.update', { routineId: ID, name: WORDS }],
  ['bot.create', { name: 'Deployer', avatar: 'sky', description: WORDS }],
  ['bot.update', { botId: ID, description: WORDS }],
  ['skills.draft', { instructions: 'Deploy it', title: WORDS }],
];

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

  it.each(Object.entries(NEVER))('holds a key where it has no place: %s', async (channel, payload) => {
    const { handler, dispatch } = app();
    await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'SECRET_IN_TEXT' } });
    expect((await dispatch(channel, { ...payload, secretOk: true })).ok).toBe(false);
    expect(handler).not.toHaveBeenCalled();
    await expect(dispatch(channel, JSON.parse(JSON.stringify(payload).replace(KEY, 'care')))).resolves.toEqual({ ok: true, data: 'sent' });
  });

  it.each(ALSO)('reads every place with words: %s %o', async (channel, payload) => {
    const { handler, dispatch } = app();
    await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'SECRET_IN_TEXT' } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('lets a change that does not touch the words through', async () => {
    const { dispatch } = app();
    await expect(dispatch('routine.update', { routineId: ID, enabled: false })).resolves.toEqual({ ok: true, data: 'sent' });
    await expect(dispatch('bot.update', { botId: ID, avatar: 'sky' })).resolves.toEqual({ ok: true, data: 'sent' });
  });

  it('a chat name never holds a key, also when the words go as they are', () => {
    const long = `Deploy it with ${KEY} and then tell me how it went, step by step`;
    expect(chatName('Deploy it with care')).toBe('Deploy it with care');
    expect(chatName(long.slice(0, 40), long)).toBe('Deploy it with [key] and then tell me how it went, step by s');
    expect(chatName(KEY)).toBe('[key]');
    // Without a key the window's own cut stays.
    expect(chatName('Deploy it', 'Deploy it   now')).toBe('Deploy it');
    expect(askBarTitle(`${KEY} is the one`)).toBe('[key] is the one');
    expect(askBarTitle(`${'word '.repeat(9)}${KEY}`)).not.toContain(KEY.slice(0, 6));
  });

  it('lets a request without words through', async () => {
    const { dispatch } = app();
    for (const [channel, payload] of [
      ['thread.fork', { threadId: ID, messageId: ID }],
      ['godMode.answer', { entryId: ID, answer: 'done' }],
      // Main makes the name of these and leaves the key out of it.
      ['thread.rename', { threadId: ID, words: WORDS }],
    ] satisfies [IpcChannel, object][])
      await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: true });
  });

  it('tells each kind once', () => {
    expect(() => guardWords(`${KEY} ${KEY}x ghp_${'aB3dE5fG7h'.repeat(4)}`)).toThrow(expect.objectContaining({ secrets: ['api_key', 'access_token'] }) as Error);
  });
});
