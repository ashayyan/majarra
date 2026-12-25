/** God mode for the window: what the report holds, what the person's answers do, and putting a copy back. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { GOD_MODE_PHRASE, godReportSchema, type IpcRequest } from '@majarra/shared';
import {
  BotStore,
  EvidenceChecker,
  FolderSnapshots,
  JobRunner,
  JobStore,
  MachineCopies,
  MachineExec,
  ThreadStore,
  createGodMode,
  createRedactor,
  openDatabase,
  runMigrations,
  type GodMode,
  type GodStore,
  type MachineRestored,
} from '@majarra/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGodForIpc } from '../src/god-report.js';
import type { GodModeForIpc } from '../src/god-handlers.js';
import { createDefaultHandlers, toJobView } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const NOT_FOUND = { ok: false, error: { code: 'NOT_FOUND' } };

let root: string;
let work: string;
let db: DatabaseSync;
let chat: string;
let store: GodStore;
let godMode: GodMode;
let jobs: JobRunner;
let snapshots: FolderSnapshots;
let ipc: GodModeForIpc;
let dispatch: ReturnType<typeof createIpcDispatcher>;
let now: number;
const opened = vi.fn(() => Promise.resolve(true));
const turnedOn = vi.fn(() => Promise.resolve());
const restoreThere = vi.fn((): Promise<MachineRestored> => Promise.resolve({ putBack: 1, keptNewer: [], notPutBack: ['/etc/a'], undo: null }));

/** The app, started over the same database; `bootId` changes when the computer restarts. */
function start(bootId = 'boot-1', appVersion = '1.0.0'): void {
  const threads = new ThreadStore(db);
  const exec = new MachineExec({ machine: () => undefined });
  ({ godMode, store } = createGodMode({
    db,
    sealKey: new Uint8Array(32).fill(1),
    redactor: createRedactor(() => []),
    machines: { get: () => undefined, machineOf: () => null },
    bootId,
    appVersion,
    now: () => now,
    folderOf: () => work,
    home: root,
    temp: [tmpdir()],
    ownFolders: [],
    snapshots,
    settingsFolder: path.join(root, 'settings'),
    exec,
    machineCopies: new MachineCopies({ exec }),
  }));
  jobs = new JobRunner({
    db,
    orchestrator: { send: () => { throw new Error('No turn in this test'); }, cancelThread: () => false },
    checker: new EvidenceChecker({ workspaceDirs: [work] }),
    godMode,
    godReport: store,
  });
  ipc = createGodForIpc({
    godMode,
    store,
    jobs,
    itemsOf: (job) => toJobView(job)?.items ?? [],
    exists: (scope) => scope.kind === 'chat' && threads.summary(scope.threadId) !== null,
    snapshots,
    machineCopies: { restore: restoreThere },
    openPage: opened,
    onTurnedOn: () => turnedOn(),
  });
  dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion, godMode: ipc }));
}

const ask = (over: object = {}): unknown => ({ scope: { kind: 'chat', threadId: chat }, minutes: 60, untilJobEnd: false, cap: 100, currency: 'USD', phrase: GOD_MODE_PHRASE, ...over });
async function on(over: object = {}): Promise<string> {
  const r = await dispatch('godMode.enable', ask(over));
  if (!r.ok) throw new Error(JSON.stringify(r));
  return (r.data as { sessions: { id: string }[] }).sessions[0]?.id ?? '';
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'majarra-god-report-'));
  work = path.join(root, 'work');
  mkdirSync(work);
  db = openDatabase(':memory:');
  runMigrations(db);
  now = Date.now();
  const bot = new BotStore(db).create({ name: 'Rigel', avatar: 'oasis' });
  chat = new ThreadStore(db).create({ title: 'Launch', botId: bot.id }).id;
  snapshots = new FolderSnapshots({ root: path.join(root, 'copies') });
  opened.mockClear();
  restoreThere.mockClear();
  start();
});
afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

describe('a session', () => {
  it.each([
    ['godMode.confirm', {}],
    ['godMode.report', { id: 'x' }],
    ['godMode.history', { limit: 51 }],
    ['godMode.answer', { entryId: ID, answer: 'yes' }],
    ['godMode.answer', { entryId: ID, answer: 'text' }],
    ['godMode.openPage', { entryId: ID, url: 'https://example.com' }],
    ['godMode.restore', { sessionId: ID }],
    ['settings.addNeverRule', { botId: null }],
  ])('%s refuses a request of the wrong shape: %j', async (channel, payload) => {
    await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });

  it('is not there: carry on, an answer, a page and a copy say so, and a report is empty', async () => {
    await expect(dispatch('godMode.enable', ask({ scope: { kind: 'chat', threadId: ID } }))).resolves.toMatchObject(NOT_FOUND);
    await expect(dispatch('godMode.confirm', { id: ID })).resolves.toMatchObject(NOT_FOUND);
    await expect(dispatch('godMode.answer', { entryId: ID, answer: 'skip' })).resolves.toMatchObject(NOT_FOUND);
    await expect(dispatch('godMode.openPage', { entryId: ID })).resolves.toMatchObject(NOT_FOUND);
    await expect(dispatch('godMode.restore', { sessionId: ID, snapshotId: ID })).resolves.toMatchObject(NOT_FOUND);
    await expect(dispatch('godMode.report', { id: ID })).resolves.toEqual({ ok: true, data: null });
  });

  it('says why it was not turned on, in codes', async () => {
    await expect(dispatch('godMode.enable', ask({ target: { kind: 'machine', machineId: ID } }))).resolves.toMatchObject({ ok: false, error: { code: 'NOT_THAT_PLACE' } });
    for (const [answer, code] of [['no_programs_there', 'NO_PROGRAMS_THERE'], ['engine_needs_you', 'ENGINE_NEEDS_YOU']] as const) {
      vi.spyOn(godMode, 'enable').mockReturnValueOnce(answer);
      await expect(dispatch('godMode.enable', ask())).resolves.toMatchObject({ ok: false, error: { code } });
    }
  });

  it('lets the goals that waited go on only once it is known what a purchase can go through', async () => {
    let known: () => void = () => undefined;
    turnedOn.mockReturnValueOnce(new Promise((resolve) => (known = resolve)));
    const recheck = vi.spyOn(jobs, 'recheck');
    await on();
    expect(recheck).not.toHaveBeenCalled();
    known();
    await vi.waitFor(() => expect(recheck).toHaveBeenCalledTimes(1));
  });

  it('may last three days', async () => {
    await expect(on({ minutes: 4320 })).resolves.toMatch(/^[0-9a-f-]{36}$/);
  });

  it('quit ends, a crash mark carries on', async () => {
    const first = await on();
    godMode.stop(undefined, 'app_closed');
    start();
    godMode.restart({ crashed: false, updated: false });
    expect(godMode.state().sessions).toEqual([]);
    expect(store.get(first)?.ended).toBe('app_closed');

    const second = await on();
    start();
    godMode.restart({ crashed: true, updated: false });
    expect(godMode.state().sessions).toMatchObject([{ id: second, status: 'on' }]);

    start('boot-2');
    godMode.restart({ crashed: true, updated: false });
    expect(godMode.state().sessions).toMatchObject([{ id: second, status: 'paused' }]);
    await expect(dispatch('godMode.confirm', { id: second })).resolves.toMatchObject({ ok: true, data: { sessions: [{ id: second, status: 'on' }] } });
  });
});

describe('the report', () => {
  it('the report counts money, choices, changes and what keeps running', async () => {
    const id = await on();
    const job = new JobStore(db).create({ threadId: chat, goal: 'Launch the shop' });
    jobs.store.setPlan(job.id, [{ title: 'Buy the domain', evidence: { kind: 'url', url: 'https://example.com' }, needs: [], pays: true }]);
    store.save({ ...(store.get(id) as NonNullable<ReturnType<GodStore['get']>>), jobId: job.id, spent: 12.5 });
    const say = (kind: 'bought' | 'chose' | 'changed' | 'keeps_running', text: string) => store.add({ sessionId: id, kind, threadId: chat, text });
    say('bought', '12.50 USD: a domain');
    say('chose', 'Which name? shop.example');
    say('changed', 'Run: apt-get install nginx');
    say('keeps_running', 'nginx');
    store.add({ sessionId: id, kind: 'parked', parked: 'login', threadId: chat, text: 'Sign in to the bank', pageUrl: 'https://bank.example/login?x=1', itemPosition: 0 });

    const r = await dispatch('godMode.report', { id });
    expect(r).toMatchObject({ ok: true });
    const report = godReportSchema.parse(r.ok ? r.data : null);
    expect(report).toMatchObject({ session: { id, spent: 12.5, waiting: 1 }, goal: 'Launch the shop', ended: null, more: false });
    expect(report.items.map((i) => i.title)).toEqual(['Buy the domain']);
    expect(report.entries.map((e) => e.kind)).toEqual(['bought', 'chose', 'changed', 'keeps_running', 'parked']);
    expect(report.entries.at(-1)).toMatchObject({ hasPage: true, parked: 'login' });
    expect(JSON.stringify(r)).not.toContain('bank.example');
    await expect(dispatch('godMode.history', { limit: 5 })).resolves.toEqual({
      ok: true,
      data: { sessions: [{ id, goal: 'Launch the shop', target: { kind: 'pc' }, startedAt: report.session.startedAt, ended: null, waiting: 1 }] },
    });
  });

  it('answering one entry twice answers false', async () => {
    const sessionId = await on();
    const { id: entryId } = store.add({ sessionId, kind: 'parked', parked: 'decision', threadId: chat, text: 'Red or blue?' });
    const here = vi.spyOn(godMode, 'here');
    await expect(dispatch('godMode.answer', { entryId, answer: 'text', text: 'Blue' })).resolves.toEqual({ ok: true, data: { answered: true } });
    // The person sits at the computer, so the attended time starts again.
    expect(here).toHaveBeenCalledWith(chat);
    await expect(dispatch('godMode.answer', { entryId, answer: 'skip' })).resolves.toEqual({ ok: true, data: { answered: false } });
    expect(store.entry(entryId)).toMatchObject({ answer: 'text', answerText: 'Blue' });
  });

  it('opens the page of a step in the browser of its bot, and never says which', async () => {
    const sessionId = await on();
    const page = store.add({ sessionId, kind: 'parked', parked: 'login', threadId: chat, text: 'Sign in', pageUrl: 'https://bank.example/login' });
    const none = store.add({ sessionId, kind: 'parked', parked: 'login', threadId: chat, text: 'Sign in' });
    await expect(dispatch('godMode.openPage', { entryId: page.id })).resolves.toEqual({ ok: true, data: { opened: true } });
    await expect(dispatch('godMode.openPage', { entryId: none.id })).resolves.toEqual({ ok: true, data: { opened: false } });
    expect(opened.mock.calls).toEqual([[chat, 'https://bank.example/login']]);
  });
});

describe('putting a copy back', () => {
  async function copyOf(sessionId: string, folder: string): Promise<string> {
    const taken = await snapshots.take(folder);
    if ('problem' in taken) throw new Error(taken.problem);
    store.add({ sessionId, kind: 'snapshot', threadId: chat, text: 'Run: rm a.txt', snapshot: { id: taken.id, of: 'folder', path: folder, kept: taken.id } });
    return taken.id;
  }

  it('names what stayed, and can be put back itself', async () => {
    const sessionId = await on();
    writeFileSync(path.join(work, 'a.txt'), 'old');
    const snapshotId = await copyOf(sessionId, work);
    writeFileSync(path.join(work, 'a.txt'), 'new and longer');
    writeFileSync(path.join(work, 'b.txt'), 'later');
    await expect(dispatch('godMode.restore', { sessionId, snapshotId })).resolves.toEqual({ ok: true, data: { putBack: 1, keptNewer: ['b.txt'], notPutBack: [] } });
    expect(readFileSync(path.join(work, 'a.txt'), 'utf8')).toBe('old');

    const undo = store.entries(sessionId, 10).at(-1);
    expect(undo).toMatchObject({ kind: 'snapshot', threadId: chat });
    await expect(dispatch('godMode.restore', { sessionId, snapshotId: undo?.snapshotId })).resolves.toMatchObject({ ok: true });
    expect(readFileSync(path.join(work, 'a.txt'), 'utf8')).toBe('new and longer');
  });

  it("restore outside the session's folder is refused", async () => {
    const elsewhere = path.join(root, 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, 'a.txt'), 'old');
    const sessionId = await on();
    const other = await copyOf(sessionId, elsewhere);
    writeFileSync(path.join(elsewhere, 'a.txt'), 'new');
    await expect(dispatch('godMode.restore', { sessionId, snapshotId: other })).resolves.toMatchObject(NOT_FOUND);
    expect(readFileSync(path.join(elsewhere, 'a.txt'), 'utf8')).toBe('new');

    const mine = await copyOf(sessionId, work);
    await expect(dispatch('godMode.restore', { sessionId: ID, snapshotId: mine })).resolves.toMatchObject(NOT_FOUND);
  });

  it("a server's record of its system is only there to be read", async () => {
    const sessionId = await on();
    const entry = store.add({ sessionId, kind: 'snapshot', threadId: chat, text: 'Run: apt-get install nginx', snapshot: { id: ID, of: 'system', path: '/', kept: '/root/.majarra/god/x/1.tgz' } });
    expect(ipc.report(sessionId)?.entries.find((e) => e.id === entry.id)?.snapshotId).toBeNull();
    await expect(dispatch('godMode.restore', { sessionId, snapshotId: ID })).resolves.toMatchObject(NOT_FOUND);
  });

  it('on a server, says what is still not as it was', async () => {
    const id = await on();
    const machineId = '44444444-4444-4444-8444-444444444444';
    store.save({ ...(store.get(id) as NonNullable<ReturnType<GodStore['get']>>), target: { kind: 'machine', machineId } });
    const snapshot = { id: ID, of: 'file', path: '/etc/a', kept: `/root/.majarra/god/${id}/1.tgz` } as const;
    store.add({ sessionId: id, kind: 'snapshot', threadId: chat, text: 'Write: /etc/a', snapshot });
    await expect(dispatch('godMode.restore', { sessionId: id, snapshotId: ID } satisfies IpcRequest<'godMode.restore'>)).resolves.toEqual({
      ok: true,
      data: { putBack: 1, keptNewer: [], notPutBack: ['/etc/a'] },
    });
    expect(restoreThere).toHaveBeenCalledWith(machineId, id, snapshot);
  });
});
