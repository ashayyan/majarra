/** Packages 1 to 6 (2026-12-24): what the window hears while a feature is still to come. */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEngine, Orchestrator, RoomStore, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
import {
  GOD_MODE_PHRASE,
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
const OLD_GOD: readonly string[] = ['godMode.get', 'godMode.enable', 'godMode.stop'];
const NEW_CHANNELS = [
  ...Object.keys(godModeRequestSchemas).filter((c) => !OLD_GOD.includes(c)),
  'settings.addNeverRule',
  ...[orchestraRequestSchemas, boardRequestSchemas, sheetRequestSchemas, libraryRequestSchemas, chatEssentialsRequestSchemas, modelToolsRequestSchemas].flatMap((s) => Object.keys(s)),
] as IpcChannel[];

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

/** The app with everything that answers an old channel; each part fails the test when it is reached. */
function wholeApp(): Partial<HandlerContext> {
  return {
    threads,
    orchestrator: new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined }),
    rooms: Object.assign(new RoomStore(db), { update: noCall }),
    jobs: { answer: noCall } as unknown as NonNullable<HandlerContext['jobs']>,
    autoReview: { get: noCall, set: noCall },
    composer: { fileView: { openNamed: noCall, openAttachment: noCall, pick: noCall } } as unknown as NonNullable<HandlerContext['composer']>,
    godMode: { state: () => ({ sessions: [], paymentReady: false }), enable: noCall, stop: noCall },
  };
}

describe('the new channels', () => {
  it('are 79, and each answers not ready yet with and without the parts it will use', async () => {
    expect(new Set(NEW_CHANNELS).size).toBe(79);
    for (const ctx of [{}, wholeApp()]) {
      const handlers = createDefaultHandlers({ appVersion: '0.0.0', ...ctx }) as unknown as Record<string, (p: unknown) => Promise<unknown>>;
      for (const channel of NEW_CHANNELS) await expect(handlers[channel]?.({}), channel).rejects.toBeInstanceOf(NotImplementedError);
    }
  });
});

describe('an old channel', () => {
  const god = { scope: { kind: 'chat', threadId: ID }, minutes: 60, untilJobEnd: true, cap: 100, currency: 'USD', phrase: GOD_MODE_PHRASE };
  it.each([
    ['godMode.enable', { ...god, target: { kind: 'machine', machineId: ID } }],
    ['godMode.enable', { ...god, minutes: 720 }],
    ['godMode.enable', { ...god, minutes: 4320 }],
    ['settings.setAutoReview', { enabled: true, allowLow: true }],
    ['job.answer', { jobId: 'j', text: 'Done', position: 0 }],
    ['thread.send', { threadId: ID, text: 'Hi', research: true }],
    ['thread.setModel', { threadId: ID, model: null, engine: null }],
    ['thread.setModel', { threadId: ID, model: null, effort: 'high' }],
    ['thread.fork', { threadId: ID, messageId: ID }],
    ['thread.get', { threadId: ID, limit: 20, around: ID }],
    ['approval.listPending', { threadId: ID, family: true }],
    ['room.update', { roomId: ID, pick: 'best' }],
    ['fileView.open', { libraryId: ID }],
    ['fileView.open', { root: 'work', path: 'a.csv' }],
  ])('never ignores a new field: %s %j', async (channel, payload) => {
    const onError = vi.fn();
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', ...wholeApp() }), { onError });
    await expect(dispatch(channel, payload)).resolves.toEqual({ ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'Not implemented yet' } });
    expect(onError).not.toHaveBeenCalled();
  });

  it('takes "send as it is" and an explicit This PC without a refusal', async () => {
    const enable = vi.fn(() => ({ sessions: [], paymentReady: false }));
    const app = wholeApp();
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', ...app, godMode: { state: enable, enable, stop: enable } }));
    await expect(dispatch('godMode.enable', { ...god, target: { kind: 'pc' } })).resolves.toMatchObject({ ok: true });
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
