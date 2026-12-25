import { describe, expect, it, vi } from 'vitest';
import { boardChangedPayloadSchema, boardResponseSchemas } from '../../../../packages/shared/src/board';
import { chatHitSchema, contextViewSchema, planViewSchema, savedPromptSchema, sideEventPayloadSchema } from '../../../../packages/shared/src/chat-essentials';
import { composerResponseSchemas } from '../../../../packages/shared/src/composer';
import { godModeResponseSchemas } from '../../../../packages/shared/src/god-mode';
import { ipcRequestSchemas } from '../../../../packages/shared/src/ipc';
import { libraryResponseSchemas } from '../../../../packages/shared/src/library';
import { modelToolsResponseSchemas } from '../../../../packages/shared/src/model-tools';
import { filesChangedPayloadSchema, sheetResponseSchemas } from '../../../../packages/shared/src/sheets';
import { teamLiveSchema } from '../../../../packages/shared/src/team-live';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import type { FeatureBridgeRequests } from '../src/featureRequests';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import { SAMPLE_TEAM } from '../src/mock/orchestra';
import type { MockPush } from '../src/mock/packages';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const threadId = SAMPLE_THREADS[0]?.id ?? '';
const token = '5ee70000-0000-4000-8000-000000000001';
const boardId = 'b0a2d000-0000-4000-8000-000000000001';
const session = '6d0de000-0000-4000-8000-000000000001';
const words = { title: 'Plan', blocks: [{ kind: 'paragraph' as const, text: 'First' }] };

/** One request for every new channel, typed as a screen sends it. */
const REQUESTS: FeatureBridgeRequests = {
  'godMode.confirm': { id: ID },
  'godMode.report': { id: session },
  'godMode.history': { limit: 50 },
  'godMode.answer': { entryId: ID, answer: 'text', text: 'Blue', secretOk: true },
  'godMode.openPage': { entryId: ID },
  'godMode.restore': { sessionId: ID, snapshotId: ID },
  'settings.addNeverRule': { botId: null, scope: { kind: 'tool', tool: 'Bash', value: '' } },
  'thread.setTeam': { threadId, teamId: null },
  'team.check': { teamId: ID, unattended: true },
  'team.live': { threadId },
  'team.continue': { teamRunId: ID },
  'team.keep': { teamRunId: ID, roleId: 'plan' },
  'board.list': {},
  'board.get': { boardId },
  'board.create': { name: 'Sales' },
  'board.rename': { boardId, name: 'Sales' },
  'board.remove': { boardId },
  'board.restore': { boardId },
  'board.keep': { board: { name: 'Sales' }, threadId, tiles: [{ name: 'Note', content: { kind: 'note', text: 'Hi' }, view: {} }] },
  'board.change': { boardId, changes: [{ op: 'remove', tileId: ID }] },
  'board.undo': { boardId },
  'board.redo': { boardId },
  'board.refresh': { tileIds: [ID] },
  'viz.save': { name: 'Chart', format: 'svg', text: '<svg/>' },
  'sheets.create': { threadId: null, name: 'Budget' },
  'sheets.rows': { token, sheet: 'December', view: null, from: 1, count: 200, col: 1, cols: 60 },
  'sheets.edit': { token, base: 3, ops: [{ op: 'set', sheet: 'December', cells: [{ at: 'B2', v: { f: 'SUM(C1:C2)' } }] }] },
  'sheets.undo': { token },
  'sheets.view': { token, sheet: 'December', filters: [] },
  'sheets.values': { token, sheet: 'December', col: 1 },
  'sheets.find': { token, sheet: 'December', view: null, find: 'rent', row: 1, col: 1, way: 'here' },
  'sheets.save': { token },
  'sheets.resolve': { token, action: 'mine' },
  'sheets.close': { token },
  'sheets.export': { name: 'Sales', columns: ['Month'], rows: [['May']], as: 'xlsx' },
  'library.list': {},
  'library.act': { id: ID, action: 'keep' },
  'folder.roots': { threadId },
  'folder.add': {},
  'folder.remove': { id: ID },
  'folder.list': { root: 'work', path: '' },
  'folder.act': { root: 'work', path: 'a.txt', action: 'rename', name: 'b.txt' },
  'documents.preview': { id: ID, words },
  'thread.rename': { threadId, title: 'Plans' },
  'thread.pin': { threadId, on: true },
  'thread.archive': { threadId, on: true },
  'thread.deleteInfo': { threadId },
  'thread.delete': { threadId, forgetFacts: false },
  'thread.restore': { threadId },
  'thread.search': { query: 'launch' },
  'thread.export': { threadId, format: 'md', steps: false },
  'thread.context': { threadId },
  'thread.compact': { threadId },
  'plan.setMode': { threadId, on: true },
  'plan.get': { threadId },
  'plan.save': { threadId, planId: ID, text: 'First' },
  'plan.approve': { threadId, planId: ID, text: 'First' },
  'plan.dismiss': { threadId, planId: ID },
  'side.ask': { threadId, sideId: null, text: 'Why?' },
  'side.stop': { sideId: ID },
  'side.close': { sideId: ID },
  'thread.queue.edit': { threadId, id: 'q1', text: 'Then that' },
  'attach.text': { name: 'notes.txt', text: 'long' },
  'attach.chat': { threadId },
  'attach.find': { threadId, query: '' },
  'attach.file': { threadId, ref: ID },
  'prompt.list': {},
  'prompt.save': { name: 'Weekly', text: 'Write the report' },
  'prompt.remove': { id: ID },
  'engine.abilities': { threadId, botId: null },
  'toolInstall.list': {},
  'toolInstall.start': { id: 'codex', action: 'install', line: 'npm install -g @openai/codex' },
  'research.status': {},
  'research.pasteKey': {},
  'research.removeKey': {},
  'research.sources': { threadId },
  'pictures.status': {},
  'pictures.set': { off: true },
  'settings.getReadAloud': {},
  'settings.setReadAloud': { voice: null, rate: 1 },
};
const RESPONSES = {
  ...godModeResponseSchemas,
  ...boardResponseSchemas,
  ...sheetResponseSchemas,
  ...libraryResponseSchemas,
  ...modelToolsResponseSchemas,
} as Partial<Record<BridgeChannel, { safeParse(value: unknown): { error?: { issues: unknown[] } } }>>;

type Answer = { ok: boolean; data?: unknown; error?: { code: string } };
const ask = (bridge: MajarraBridge, channel: string, payload: unknown) => bridge.invoke(channel as 'app.ping', payload as never) as Promise<Answer>;
const read = async (channel: keyof FeatureBridgeRequests) => (await ask(createMockBridge({ threads: SAMPLE_THREADS }), channel, REQUESTS[channel])).data as Record<string, unknown>;

describe('the mock bridge and the channels of packages 1 to 6', () => {
  it.each(Object.entries(REQUESTS))('%s takes what main takes, and answers in main shape', async (channel, payload) => {
    expect(ipcRequestSchemas[channel as keyof FeatureBridgeRequests].safeParse(payload).success).toBe(true);
    const answer = await ask(createMockBridge({ threads: SAMPLE_THREADS }), channel, payload);
    if (!answer.ok) {
      // A made-up id: what the screens show then is for them.
      expect(['NOT_FOUND', 'PLAN_CONFLICT']).toContain(answer.error?.code);
      return;
    }
    const schema = RESPONSES[channel as BridgeChannel];
    if (schema) expect(schema.safeParse(answer.data).error?.issues ?? []).toEqual([]);
  });

  it('has samples of the answers main describes only by type', async () => {
    const withTeam = createMockBridge({ threads: SAMPLE_THREADS.map((t) => ({ ...t, teamId: SAMPLE_TEAM.id })) });
    const { live } = (await ask(withTeam, 'team.live', { threadId })).data as { live: unknown };
    expect(teamLiveSchema.safeParse(live).error?.issues ?? []).toEqual([]);
    expect(contextViewSchema.safeParse(await read('thread.context')).success).toBe(true);
    expect(planViewSchema.safeParse((await read('plan.get')).plan).success).toBe(true);
    const { hits } = await read('thread.search');
    expect(hits).toHaveLength(1);
    expect(chatHitSchema.array().safeParse(hits).success).toBe(true);
    expect(savedPromptSchema.array().safeParse((await read('prompt.list')).prompts).success).toBe(true);
  });

  it('an old channel takes the field it grew', async () => {
    const god = { scope: { kind: 'chat', threadId }, minutes: 60, untilJobEnd: true, cap: 10, currency: 'USD', phrase: 'I take the risk' };
    const target = { kind: 'machine', machineId: ID };
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, bots: SAMPLE_BOTS, reply: 'manual', messages: { [threadId]: ['a', 'b', 'c', 'd', 'e'].map((text, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), text })) } });
    const of = async (channel: BridgeChannel, payload: unknown) => {
      const { ok, data } = await ask(bridge, channel, payload);
      expect(ok, channel).toBe(true);
      return data;
    };
    expect(await of('godMode.enable', { ...god, minutes: 720, target })).toMatchObject({ sessions: [{ target, status: 'on', waiting: 0 }] });
    expect(await of('settings.setAutoReview', { enabled: true, allowLow: true })).toEqual({ enabled: true, allowLow: true });
    expect(await of('settings.getAutoReview', {})).toEqual({ enabled: true, allowLow: true });
    await of('thread.send', { threadId, text: 'Hi', research: true, secretOk: true });
    expect(bridge.sent).toEqual([{ threadId, text: 'Hi', research: true }]);
    expect(await of('thread.setModel', { threadId, model: null, engine: 'codex', effort: 'high' })).toMatchObject({ engine: 'codex', effort: 'high' });
    expect(await of('thread.setModel', { threadId, model: null, engine: null })).not.toHaveProperty('engine');
    const own = (await of('thread.create', { title: 'With a bot', botId: SAMPLE_BOTS[0]?.id })) as { id: string };
    expect(await of('thread.setModel', { threadId: own.id, model: 'gpt-5-codex', engine: 'codex' })).toMatchObject({ model: 'gpt-5-codex', engine: 'codex' });
    expect(await ask(bridge, 'thread.get', { threadId, limit: 2, around: ID })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await of('approval.listPending', { threadId, family: true })).toEqual({ approvals: [] });
    const page = (await of('thread.get', { threadId, limit: 2, around: `${threadId}-m1` })) as { messages: { text: string }[] };
    expect(page).toMatchObject({ messages: [{ text: 'b' }, { text: 'c' }], hasMore: true, newer: true });
    const fork = (await of('thread.fork', { threadId, messageId: `${threadId}-m1` })) as { thread: { id: string } };
    expect(fork).toMatchObject({ thread: { forkedFrom: { threadId, messageId: `${threadId}-m1` } }, message: null });
    expect(await of('thread.get', { threadId: fork.thread.id })).toMatchObject({ messages: [{ text: 'a' }, { text: 'b' }] });
  });

  it('pushes reach the listener of their own channel until it lets go', () => {
    const bridge = createMockBridge();
    const names = { 'board.changed': 'onBoardChanged', 'files.changed': 'onFilesChanged', 'team.updated': 'onTeamUpdated', 'thread.changed': 'onThreadChanged', 'side.event': 'onSideEvent', 'run.toolOutput': 'onToolOutput' } as const;
    for (const [channel, name] of Object.entries(names) as [MockPush, (typeof names)[MockPush]][]) {
      const listener = vi.fn();
      const off = bridge[name](listener);
      for (const push of Object.keys(names) as MockPush[]) bridge.emitPush(push, { from: push });
      expect(listener.mock.calls).toEqual([[{ from: channel }]]);
      off();
      bridge.emitPush(channel, {});
      expect(listener).toHaveBeenCalledTimes(1);
    }
  });
});

// A screen can be built against these: what it asks for is there the next time it looks.
describe('the mock keeps what the person did', () => {
  const start = (options: Parameters<typeof createMockBridge>[0] = {}) => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', ...options });
    const on = <T = Record<string, never>>(channel: BridgeChannel, payload: unknown = {}) => ask(bridge, channel, payload).then((a) => a.data as T);
    return { bridge, on };
  };

  it('a chat is renamed, pinned, archived, deleted and brought back', async () => {
    const { bridge, on } = start();
    const changed = vi.fn();
    bridge.onThreadChanged(changed);
    const list = async () => (await on<{ id: string; title: string }[]>('thread.list')).map((t) => t.id);
    const last = SAMPLE_THREADS.at(-1)?.id ?? '';
    await on('thread.pin', { threadId: last, on: true });
    expect((await list())[0]).toBe(last);
    expect(await on('thread.rename', { threadId, title: ' Plans ' })).toMatchObject({ title: 'Plans' });
    await on('thread.archive', { threadId, on: true });
    expect(await list()).not.toContain(threadId);
    expect(await on('thread.list', { archived: true })).toMatchObject([{ id: threadId, title: 'Plans' }]);
    expect(await on('thread.search', { query: 'plans' })).toEqual({ hits: [] });
    expect(await on('thread.search', { query: 'plans', archived: true })).toMatchObject({ hits: [{ threadId, archived: true }] });
    await on('thread.archive', { threadId, on: false });
    expect(await on('thread.list', { archived: true })).toEqual([]);
    expect(await on('thread.delete', { threadId, forgetFacts: false })).toMatchObject({ threadIds: [threadId] });
    expect(await list()).not.toContain(threadId);
    await on('thread.restore', { threadId });
    expect(await list()).toContain(threadId);
    expect(changed).toHaveBeenCalledTimes(6);
  });

  it('a goal starts with the tries the person chose', async () => {
    const { bridge, on } = start();
    for (const tries of [0, 1001, 1.5, 'always', null]) expect(await ask(bridge, 'job.start', { threadId, goal: 'x', tries }), String(tries)).toMatchObject({ ok: false });
    expect(await on('job.start', { threadId, goal: 'x', tries: 'no_limit' })).toMatchObject({ status: 'planning' });
  });

  it('a plan is edited and approved, and an old one is refused', async () => {
    const { bridge, on } = start();
    const { plan } = await on<{ plan: { id: string } }>('plan.get', { threadId });
    await on('plan.save', { threadId, planId: plan.id, text: 'Shorter' });
    expect(await on('plan.get', { threadId })).toMatchObject({ on: true, plan: { text: 'Shorter', status: 'draft' } });
    expect(await on('plan.approve', { threadId, planId: plan.id, text: 'Shorter' })).toMatchObject({ message: { role: 'user', text: 'Do this plan:\n\nShorter' } });
    expect(await on('plan.get', { threadId })).toMatchObject({ on: false, plan: { status: 'approved' } });
    expect((await ask(bridge, 'plan.save', { threadId, planId: plan.id, text: 'Late' })).error?.code).toBe('PLAN_CONFLICT');
  });

  it('a side question is answered in pieces, and Stop ends it', async () => {
    vi.useFakeTimers();
    try {
      const { bridge, on } = start();
      const events: { type: string; seq: number }[] = [];
      bridge.onSideEvent((e) => {
        expect(sideEventPayloadSchema.safeParse(e).success).toBe(true);
        events.push(e as { type: string; seq: number });
      });
      const { sideId } = await on<{ sideId: string }>('side.ask', { threadId, sideId: null, text: 'Why?' });
      await vi.advanceTimersByTimeAsync(1000);
      expect(events.map((e) => e.type)).toEqual(['delta', 'delta', 'delta', 'done']);
      await on('side.ask', { threadId, sideId, text: 'And then?' });
      await on('side.stop', { sideId });
      await vi.advanceTimersByTimeAsync(1000);
      expect(events.map((e) => e.seq)).toEqual([0, 1, 2, 3, 4]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a board changes in steps that undo and redo, and refuses an old edit', async () => {
    const { bridge, on } = start();
    const changed = vi.fn();
    bridge.onBoardChanged(changed);
    type Result = { ok: boolean; problem?: string; board: { rev: number; undo: string | null; redo: string | null; tiles: { id: string; name: string; contentRev: number; place: unknown }[] } };
    const { board } = await on<Result>('board.keep', { board: { id: boardId }, threadId, tiles: [{ name: 'Idea', content: { kind: 'note', text: 'One' }, view: {} }] });
    const note = board.tiles.at(-1);
    expect(board.undo).toBe('Keep Idea');
    const place = { x: 0, y: 20, w: 5, h: 4 };
    const moved = await on<Result>('board.change', { boardId, changes: [{ op: 'place', tileId: note?.id, place }] });
    expect(moved.board.tiles.at(-1)?.place).toEqual(place);
    const undone = await on<Result>('board.undo', { boardId });
    expect(undone.board.tiles.at(-1)?.place).toEqual(note?.place);
    expect(undone.board.redo).toMatch(/Idea$/);
    expect((await on<Result>('board.redo', { boardId })).board.tiles.at(-1)?.place).toEqual(place);
    const edit = { op: 'content', tileId: note?.id, contentRev: 1, content: { kind: 'note', text: 'Two' } };
    await on('board.change', { boardId, changes: [edit] });
    expect(await on('board.change', { boardId, changes: [edit] })).toEqual({ ok: false, problem: 'changed' });
    const back = await on<Result>('board.undo', { boardId, tileId: note?.id });
    expect(back.board.tiles.at(-1)).toMatchObject({ content: { text: 'One' }, contentRev: 3 });
    for (const [payload] of changed.mock.calls) expect(boardChangedPayloadSchema.safeParse(payload).success).toBe(true);
    await on('board.remove', { boardId });
    expect(await on('board.get', { boardId })).toBeNull();
    await on('board.restore', { boardId });
    expect(boardResponseSchemas['board.get'].safeParse(await on('board.get', { boardId })).success).toBe(true);
  });

  it('a sheet is edited, worked out again, filtered, undone and saved', async () => {
    const { bridge, on } = start();
    const changed = vi.fn();
    bridge.onFilesChanged(changed);
    type Rows = { total: number; rows: { n: number; cells: ({ t: string; f?: string } | null)[] }[] };
    const rows = (view: string | null = null) => on<Rows>('sheets.rows', { token, sheet: 'December', view, from: 1, count: 50, col: 1, cols: 3 });
    const libraryId = (await on<{ items: { id: string }[] }>('library.list')).items[0]?.id;
    const opened = await on('fileView.open', { libraryId });
    expect(composerResponseSchemas['fileView.open'].safeParse(opened).error?.issues ?? []).toEqual([]);
    expect(opened).toMatchObject({ file: { token, format: 'sheet', book: { rev: 3 } } });
    const edit = { token, base: 3, ops: [{ op: 'set', sheet: 'December', cells: [{ at: 'B3', v: 1600 }] }] };
    expect(await on('sheets.edit', edit)).toMatchObject({ ok: true, touched: 1, book: { rev: 4, dirty: true } });
    expect((await rows()).rows[4]?.cells[1]).toMatchObject({ t: '7,100', f: 'SUM(B2:B4)' });
    const { view, total } = await on<{ view: string; total: number }>('sheets.view', { token, sheet: 'December', filters: [{ col: 2, min: 1550 }] });
    expect((await rows(view)).rows.map((r) => r.n)).toEqual([1, 2, 3, 5]);
    expect(total).toBe(4);
    await on('sheets.undo', { token });
    expect((await rows()).rows[4]?.cells[1]?.t).toBe('6,100');
    await on('sheets.edit', { token, base: 5, ops: [{ op: 'sort', sheet: 'December', col: 2, dir: 'desc', header: true }] });
    // As in main, the total under the list stays under it.
    expect((await rows()).rows.map((r) => r.cells[0]?.t)).toEqual(['Item', 'Rent', 'Ads', 'Boxes', 'Total']);
    // Rows moved since then, so it would land on another one.
    expect(await on('sheets.edit', edit)).toEqual({ ok: false, problem: 'changed' });
    expect(await on('sheets.save', { token })).toMatchObject({ ok: true, book: { dirty: false } });
    for (const [payload] of changed.mock.calls) expect(filesChangedPayloadSchema.safeParse(payload).error?.issues ?? []).toEqual([]);
  });

  it('a parked step is answered once, a tool is installed, a team is put on a chat', async () => {
    const { bridge, on } = start();
    type Report = { session: { waiting: number }; items: { parked?: unknown }[]; entries: { id: string; kind: string; answer: string | null }[] };
    const login = (await on<Report>('godMode.report', { id: session })).entries.find((e) => e.kind === 'parked');
    expect(await on('godMode.answer', { entryId: login?.id, answer: 'done' })).toEqual({ answered: true });
    expect(await on('godMode.answer', { entryId: login?.id, answer: 'done' })).toEqual({ answered: false });
    const after = await on<Report>('godMode.report', { id: session });
    expect(godModeResponseSchemas['godMode.report'].safeParse(after).success).toBe(true);
    expect(after.session.waiting).toBe(1);
    expect(after.items.some((i) => i.parked)).toBe(false);
    expect(await on('toolInstall.start', { id: 'codex', action: 'install', line: 'npm install codex' })).toEqual({ ok: false, problem: 'changed' });
    expect(await on('toolInstall.start', { id: 'codex', action: 'install', line: 'npm install -g @openai/codex' })).toEqual({ ok: true });
    expect(await on('thread.setTeam', { threadId, teamId: SAMPLE_TEAM.id })).toMatchObject({ teamId: SAMPLE_TEAM.id });
    expect(teamLiveSchema.safeParse((await on<{ live: unknown }>('team.live', { threadId })).live).success).toBe(true);
    const updated = vi.fn();
    bridge.onTeamUpdated(updated);
    await on('team.continue', { teamRunId: '0c4e0000-0000-4000-8000-000000000100' });
    expect(teamLiveSchema.safeParse(updated.mock.calls[0]?.[0]).success).toBe(true);
  });
});
