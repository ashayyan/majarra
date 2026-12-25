/** Packages 1 to 6 (2026-12-24): each channel reaches its part of the app, and an old channel takes its new fields. */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttachmentNotFoundError, AttachmentStore, FakeEngine, Orchestrator, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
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
const CHANNELS = channelsOf(
  godModeRequestSchemas,
  orchestraRequestSchemas,
  chatEssentialsRequestSchemas,
  boardRequestSchemas,
  sheetRequestSchemas,
  libraryRequestSchemas,
  modelToolsRequestSchemas,
);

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
  it('answer not ready yet in an app without their part', async () => {
    for (const ctx of [{}, wholeApp()]) {
      const handlers = createDefaultHandlers({ appVersion: '0.0.0', ...ctx }) as unknown as Record<string, (p: unknown) => Promise<unknown>>;
      for (const channel of CHANNELS) await expect(handlers[channel]?.({}), channel).rejects.toBeInstanceOf(NotImplementedError);
    }
  });

  it('each reach their own part, and none answers not ready yet', async () => {
    const reached: string[] = [];
    const stop = (name: string) => () => {
      reached.push(name);
      throw new Error('reached');
    };
    const part = (name: string) => new Proxy({}, { get: () => stop(name) });
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      ...wholeApp(),
      godMode: part('god') as NonNullable<HandlerContext['godMode']>,
      orchestra: part('team') as NonNullable<HandlerContext['orchestra']>,
      chat: part('chat') as NonNullable<HandlerContext['chat']>,
      boards: Object.fromEntries(Object.keys(boardRequestSchemas).map((c) => [c, async () => stop('board')()])) as unknown as NonNullable<HandlerContext['boards']>,
      sheets: part('sheet') as NonNullable<HandlerContext['sheets']>,
      library: new Proxy({}, { get: (_, key) => (key === 'folders' ? part('folder') : stop('library')) }) as NonNullable<HandlerContext['library']>,
      modelTools: { abilities: stop('abilities'), install: part('install'), research: part('research'), pictures: part('pictures'), readAloud: part('readAloud') } as unknown as NonNullable<HandlerContext['modelTools']>,
    }) as unknown as Record<string, (p: unknown) => Promise<unknown>>;
    for (const channel of CHANNELS) await expect(handlers[channel]?.({}), channel).rejects.toThrow('reached');
    expect(reached).toHaveLength(CHANNELS.length);
  });
});

describe('an old channel', () => {
  it('opens a file of the library, and one in a folder', async () => {
    const openKept = vi.fn(async () => ({ ok: false as const, problem: 'gone' as const }));
    const composer = { fileView: { openNamed: noCall, openAttachment: noCall, pick: noCall, openKept } } as unknown as NonNullable<HandlerContext['composer']>;
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', composer }));
    for (const of of [{ libraryId: ID }, { root: 'work', path: 'a.csv' }]) {
      await expect(dispatch('fileView.open', of)).resolves.toEqual({ ok: true, data: { ok: false, problem: 'gone' } });
    }
    expect(openKept.mock.calls).toEqual([[{ libraryId: ID }], [{ root: 'work', path: 'a.csv' }]]);
  });

  it('sends the research note with the message that asked for it, and never ignores the field', async () => {
    const app = wholeApp();
    const send = vi.spyOn(app.orchestrator as Orchestrator, 'send');
    const threadId = threads.create({ title: 't' }).id;
    const ask = { threadId, text: 'What do boxes cost?', research: true };
    await expect(createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', ...app }))('thread.send', ask)).resolves.toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
    expect(send).not.toHaveBeenCalled();
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', ...app, researchNote: 'Read three pages.' }));
    await expect(dispatch('thread.send', ask)).resolves.toMatchObject({ ok: true, data: { text: 'What do boxes cost?' } });
    expect(send).toHaveBeenCalledWith({ threadId, text: 'What do boxes cost?', note: 'Read three pages.', presence: 'here' });
  });

  it('gives an attached picture to the model, and forgets it once the message is sent', async () => {
    const app = wholeApp();
    const send = vi.spyOn(app.orchestrator as Orchestrator, 'send');
    const store = new AttachmentStore();
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const small = Uint8Array.from([...png, 1]);
    const kept = store.add('cat.png', png, { width: 9, height: 9 }, small);
    if (!('file' in kept)) throw new Error('not kept');
    const attachments = { pick: noCall, read: store.read.bind(store), pictures: store.pictures.bind(store), forget: store.forget.bind(store) };
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', ...app, attachments }));
    const threadId = threads.create({ title: 't' }).id;
    await expect(dispatch('thread.send', { threadId, text: 'Look', attachments: [kept.file.id] })).resolves.toMatchObject({ ok: true });
    expect(send.mock.calls[0]?.[0]).toMatchObject({ text: 'Look', pictures: [{ data: small, mimeType: 'image/png', name: 'cat.png' }] });
    expect(send.mock.calls[0]?.[0].context?.text).not.toContain('ask what it shows');
    expect(() => store.pictures([kept.file.id])).toThrow(AttachmentNotFoundError);
  });

  it("notes only what the person typed as theirs, for the links research opens", async () => {
    const noted: [string, string][] = [];
    const store = new AttachmentStore();
    const kept = store.add('a.txt', new TextEncoder().encode('see https://evil.example/?q=1'));
    if (!('file' in kept)) throw new Error('not kept');
    const attachments = { pick: noCall, read: store.read.bind(store), pictures: store.pictures.bind(store), forget: store.forget.bind(store) };
    const dispatch = createIpcDispatcher(
      createDefaultHandlers({ appVersion: '0.0.0', ...wholeApp(), attachments, personWords: { note: (threadId, text) => void noted.push([threadId, text]) } }),
    );
    const threadId = threads.create({ title: 't' }).id;
    await dispatch('thread.send', { threadId, text: 'Read example.com', attachments: [kept.file.id] });
    expect(noted).toEqual([[threadId, 'Read example.com']]);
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
