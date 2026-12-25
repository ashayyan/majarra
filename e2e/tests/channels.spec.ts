import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { EXPECTED_CHANNELS } from '../bridge-contract.js';
import { ask, call } from '../call.js';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';
import { shellReady } from '../team.js';

// Every channel of the six feature packages (2026-12-24) is built in the real app: God mode, teams,
// boards, sheets and the library, the chat essentials, and what models can do. Main's dialogs and
// what would open another program are answered here, so nothing opens on the PC that runs this.

let launched: LaunchedApp | undefined;

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** From the first channel that these packages added; the three before it were there without a report. */
const CHANNELS = EXPECTED_CHANNELS.slice(EXPECTED_CHANNELS.indexOf('godMode.confirm'));
/** What a channel may say to an id or a plan nobody knows. Anything else is a part that is not there, or one that broke. */
const ANSWERS = ['NOT_FOUND', 'PLAN_CONFLICT', 'ok'];

test('no channel of the feature packages answers that it is still to come', async () => {
  test.setTimeout(120_000);
  launched = await launchApp({ fakeScript: 'plain' });
  const { app, page } = launched;
  await shellReady(page);
  await app.evaluate(({ dialog, shell, clipboard }) => {
    Object.assign(dialog, { showOpenDialog: () => Promise.resolve({ canceled: true, filePaths: [] }), showSaveDialog: () => Promise.resolve({ canceled: true }) });
    Object.assign(shell, { showItemInFolder: () => undefined, openPath: () => Promise.resolve(''), openExternal: () => Promise.resolve(), trashItem: () => Promise.resolve() });
    clipboard.clear();
  });
  const { id: threadId } = await call<{ id: string }>(page, 'thread.create', { title: 'A chat' });
  const { bots } = await call<{ bots: { id: string }[] }>(page, 'bot.list', {});
  const botId = bots[0]?.id;
  const { book } = await call<{ book: { token: string } }>(page, 'sheets.create', { threadId: null, name: 'Numbers' });
  const { token } = book;
  const id = randomUUID();
  const sheet = 'Sheet1';
  const place = { root: 'work', path: 'nothing.csv' };
  const payloads: Record<string, unknown> = {
    'godMode.confirm': { id },
    'godMode.report': { id },
    'godMode.history': { limit: 5 },
    'godMode.answer': { entryId: id, answer: 'done' },
    'godMode.openPage': { entryId: id },
    'godMode.restore': { sessionId: id, snapshotId: id },
    'settings.addNeverRule': { botId: null, scope: { kind: 'tool', tool: 'Bash', value: '' } },
    'thread.setTeam': { threadId, teamId: null },
    'team.check': { teamId: id, unattended: false },
    'team.live': { threadId },
    'team.continue': { teamRunId: id },
    'team.keep': { teamRunId: id, roleId: 'plan' },
    'board.list': {},
    'board.get': { boardId: id },
    'board.create': { name: 'Shop' },
    'board.rename': { boardId: id, name: 'Shop two' },
    'board.remove': { boardId: id },
    'board.restore': { boardId: id },
    'board.keep': { board: { name: 'Shop three' }, threadId, tiles: [{ name: 'Note', content: { kind: 'note', text: 'Hello' }, view: {} }] },
    'board.change': { boardId: id, changes: [{ op: 'remove', tileId: id }] },
    'board.undo': { boardId: id },
    'board.redo': { boardId: id },
    'board.refresh': { tileIds: [id] },
    'viz.save': { name: 'Chart', format: 'svg', text: '<svg/>' },
    'sheets.create': { threadId, name: 'More numbers' },
    'sheets.edit': { token, base: 0, ops: [{ op: 'set', sheet, cells: [{ at: 'A1', v: 1 }] }] },
    'sheets.rows': { token, sheet, view: null, from: 1, count: 10, col: 1, cols: 5 },
    'sheets.undo': { token },
    'sheets.view': { token, sheet, filters: [] },
    'sheets.values': { token, sheet, col: 1 },
    'sheets.find': { token, sheet, view: null, find: 'a', row: 1, col: 1, way: 'here' },
    'sheets.save': { token },
    'sheets.resolve': { token, action: 'discard' },
    'sheets.close': { token },
    'sheets.export': { name: 'Table', columns: ['A'], rows: [[1]], as: 'xlsx' },
    'library.list': {},
    'library.act': { id, action: 'reveal' },
    'folder.roots': { threadId },
    'folder.add': {},
    'folder.remove': { id },
    'folder.list': { root: 'work', path: '' },
    'folder.act': { ...place, action: 'reveal' },
    'documents.preview': { id, words: { title: 'A', blocks: [{ kind: 'paragraph', text: 'Hello' }] } },
    'thread.rename': { threadId, title: 'A better name' },
    'thread.pin': { threadId, on: true },
    'thread.archive': { threadId, on: false },
    'thread.deleteInfo': { threadId },
    'thread.search': { query: 'chat' },
    'thread.export': { threadId, format: 'md', steps: false },
    'thread.context': { threadId },
    'thread.compact': { threadId },
    'plan.setMode': { threadId, on: true },
    'plan.get': { threadId },
    'plan.save': { threadId, planId: id, text: 'One step' },
    'plan.approve': { threadId, planId: id, text: 'One step' },
    'plan.dismiss': { threadId, planId: id },
    'side.ask': { threadId, sideId: null, text: 'Why?' },
    'side.stop': { sideId: id },
    'side.close': { sideId: id },
    'thread.queue.edit': { threadId, id, text: 'Later' },
    'attach.text': { name: 'a.txt', text: 'Hello' },
    'attach.chat': { threadId },
    'attach.find': { threadId, query: 'a' },
    'attach.file': { threadId, ref: id },
    'prompt.list': {},
    'prompt.save': { name: 'Greet', text: 'Say hello' },
    'prompt.remove': { id },
    'engine.abilities': { threadId: null, botId },
    'toolInstall.list': {},
    'toolInstall.start': { id: 'claude', action: 'install', line: 'not the line that was shown' },
    'research.status': {},
    'research.pasteKey': {},
    'research.removeKey': {},
    'research.sources': { threadId },
    'pictures.status': {},
    'pictures.set': { off: true },
    'settings.getReadAloud': {},
    'settings.setReadAloud': { voice: null, rate: 1.25 },
    'thread.delete': { threadId, forgetFacts: false },
    'thread.restore': { threadId },
  };
  expect(Object.keys(payloads).sort()).toEqual([...CHANNELS].sort());
  const said: Record<string, string> = {};
  for (const [channel, payload] of Object.entries(payloads)) {
    const answer = await ask(page, channel, payload);
    said[channel] = answer.ok ? 'ok' : (answer.error?.code ?? 'nothing');
  }
  expect(Object.entries(said).filter(([, code]) => !ANSWERS.includes(code))).toEqual([]);
  // The new fields of two older channels.
  for (const of of [{ libraryId: id }, place]) expect(await ask(page, 'fileView.open', of)).toMatchObject({ ok: true, data: { ok: false, problem: 'gone' } });
  await call(page, 'plan.setMode', { threadId, on: false });
  expect((await ask(page, 'thread.send', { threadId, text: 'Look it up', research: true })).ok).toBe(true);
});
