/** Packages 1 to 6 (2026-12-24): what the window hears while a feature is still to come. */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEngine, Orchestrator, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
import {
  boardRequestSchemas,
  chatEssentialsRequestSchemas,
  godModeRequestSchemas,
  libraryRequestSchemas,
  modelToolsRequestSchemas,
  orchestraRequestSchemas,
  sheetRequestSchemas,
  type IpcChannel,
} from '@majarra/shared';
import { createDefaultHandlers, type HandlerContext } from '../src/handlers.js';
import { ChatRuleError, GodRuleError, NotImplementedError, createIpcDispatcher } from '../src/ipc-router.js';
import { SecretInTextError } from '../src/paste-gate.js';
import {
  createBoardChangedSender,
  createFilesChangedSender,
  createSideEventSender,
  createTeamUpdatedSender,
  createThreadChangedSender,
  createToolOutputSender,
  type PushTarget,
} from '../src/run-events.js';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const channelsOf = (...schemas: readonly object[]): IpcChannel[] => schemas.flatMap((s) => Object.keys(s)) as IpcChannel[];
/** Still to come: nothing answers them, whatever parts the app has. */
const TO_COME = channelsOf(boardRequestSchemas, sheetRequestSchemas, libraryRequestSchemas, modelToolsRequestSchemas);
/** Here: each answers once the app has its part. */
const HERE = channelsOf(godModeRequestSchemas, orchestraRequestSchemas, chatEssentialsRequestSchemas);

let db: DatabaseSync;
let threads: ThreadStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
});
afterEach(() => db.close());

const noCall = () => {
  throw new Error('The old handler ran');
};

/** The app with the parts that answer an old channel; each fails the test when it is reached. */
function wholeApp(): Partial<HandlerContext> {
  return {
    threads,
    orchestrator: new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined }),
    composer: { fileView: { openNamed: noCall, openAttachment: noCall, pick: noCall } } as unknown as NonNullable<HandlerContext['composer']>,
  };
}

describe('the new channels', () => {
  it('that are still to come answer not ready yet, whatever parts the app has', async () => {
    for (const ctx of [{}, wholeApp()]) {
      const handlers = createDefaultHandlers({ appVersion: '0.0.0', ...ctx }) as unknown as Record<string, (p: unknown) => Promise<unknown>>;
      for (const channel of TO_COME) await expect(handlers[channel]?.({}), channel).rejects.toBeInstanceOf(NotImplementedError);
    }
  });

  it('of goals, teams and chats each reach their own part', async () => {
    const reached: string[] = [];
    const part = (name: string) =>
      new Proxy({}, {
        get: () => () => {
          reached.push(name);
          throw new Error('reached');
        },
      });
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      ...wholeApp(),
      godMode: part('god') as NonNullable<HandlerContext['godMode']>,
      orchestra: part('team') as NonNullable<HandlerContext['orchestra']>,
      chat: part('chat') as NonNullable<HandlerContext['chat']>,
    }) as unknown as Record<string, (p: unknown) => Promise<unknown>>;
    for (const channel of HERE) await expect(handlers[channel]?.({}), channel).rejects.toThrow('reached');
    expect(reached).toHaveLength(HERE.length);
  });
});

describe('an old channel', () => {
  it.each([
    ['thread.send', { threadId: ID, text: 'Hi', research: true }],
    ['fileView.open', { libraryId: ID }],
    ['fileView.open', { root: 'work', path: 'a.csv' }],
  ])('never ignores a new field: %s %j', async (channel, payload) => {
    const onError = vi.fn();
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', ...wholeApp() }), { onError });
    await expect(dispatch(channel, payload)).resolves.toEqual({ ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'Not implemented yet' } });
    expect(onError).not.toHaveBeenCalled();
  });

  it('takes "send as it is" without a refusal', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', ...wholeApp() }));
    const threadId = threads.create({ title: 't' }).id;
    await expect(dispatch('thread.send', { threadId, text: 'plain', secretOk: true })).resolves.toMatchObject({ ok: true });
  });
});

describe('the new error codes', () => {
  const answer = async (error: Error) => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    return createIpcDispatcher({ ...handlers, 'app.ping': () => Promise.reject(error) })('app.ping', {});
  };

  it('cross with a plain message', async () => {
    for (const code of ['NOT_THAT_PLACE', 'NO_PROGRAMS_THERE', 'ENGINE_NEEDS_YOU'] as const) {
      await expect(answer(new GodRuleError(code))).resolves.toEqual({ ok: false, error: { code, message: expect.any(String) } });
    }
    for (const code of ['CHAT_NOT_ALLOWED', 'ENGINE_NOT_CONNECTED', 'PLAN_CONFLICT', 'PLAN_MODE_ON'] as const) {
      await expect(answer(new ChatRuleError(code))).resolves.toEqual({ ok: false, error: { code, message: expect.any(String) } });
    }
  });

  it('a pasted secret is told by its kind only', async () => {
    await expect(answer(new SecretInTextError(['api_key']))).resolves.toEqual({
      ok: false,
      error: { code: 'SECRET_IN_TEXT', message: 'The message holds something shaped like a secret', secrets: ['api_key'] },
    });
  });
});

describe('the new pushes', () => {
  it.each([
    ['board.changed', createBoardChangedSender, { boardId: ID, rev: 1, by: 'bot', threadId: ID, tileId: null }],
    ['files.changed', createFilesChangedSender, { kind: 'library' }],
    [
      'team.updated',
      createTeamUpdatedSender,
      { teamRunId: null, threadId: ID, teamId: null, teamName: '', style: 'work', status: 'running', roles: [], helpers: [], sentBack: 0, asks: { used: 0, max: 0 } },
    ],
    ['thread.changed', createThreadChangedSender, { threadId: ID, what: 'plan' }],
    ['side.event', createSideEventSender, { sideId: ID, threadId: ID, seq: 0, type: 'delta', text: 'Yes' }],
    ['run.toolOutput', createToolOutputSender, { threadId: ID, runId: 'r', toolCallId: 'c', chunk: 'ok' }],
  ] as const)('%s reaches every window once it is checked, and a wrong one is dropped', (channel, create, payload) => {
    const send = vi.fn();
    const target: PushTarget = { isDestroyed: () => false, send };
    const onDrop = vi.fn();
    const push = create(() => [target], { onDrop }) as (p: unknown) => void;
    push(payload);
    expect(send.mock.calls).toEqual([[channel, payload]]);
    push({ ...payload, path: 'C:\\secret' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(onDrop.mock.calls)).not.toContain('secret');
  });
});
