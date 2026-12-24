import { describe, expect, it, vi } from 'vitest';
import { boardResponseSchemas } from '../../../../packages/shared/src/board';
import { chatHitSchema, contextViewSchema, planViewSchema, savedPromptSchema } from '../../../../packages/shared/src/chat-essentials';
import { godModeResponseSchemas } from '../../../../packages/shared/src/god-mode';
import { ipcRequestSchemas } from '../../../../packages/shared/src/ipc';
import { libraryResponseSchemas } from '../../../../packages/shared/src/library';
import { modelToolsResponseSchemas } from '../../../../packages/shared/src/model-tools';
import { sheetResponseSchemas } from '../../../../packages/shared/src/sheets';
import { teamLiveSchema } from '../../../../packages/shared/src/team-live';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import type { FeatureBridgeRequests } from '../src/featureRequests';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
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
  it.each(Object.entries(REQUESTS))('%s takes what main takes, and answers in main shape or says it is not ready', async (channel, payload) => {
    expect(ipcRequestSchemas[channel as keyof FeatureBridgeRequests].safeParse(payload).success).toBe(true);
    const answer = await ask(createMockBridge({ threads: SAMPLE_THREADS }), channel, payload);
    if (!answer.ok) {
      expect(answer).toEqual({ ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'Not implemented yet' } });
      return;
    }
    const schema = RESPONSES[channel as BridgeChannel];
    if (schema) expect(schema.safeParse(answer.data).error?.issues ?? []).toEqual([]);
  });

  it('has samples of the answers main describes only by type', async () => {
    expect(teamLiveSchema.safeParse((await read('team.live')).live).error?.issues ?? []).toEqual([]);
    expect(contextViewSchema.safeParse(await read('thread.context')).success).toBe(true);
    expect(planViewSchema.safeParse((await read('plan.get')).plan).success).toBe(true);
    const { hits } = await read('thread.search');
    expect(hits).toHaveLength(1);
    expect(chatHitSchema.array().safeParse(hits).success).toBe(true);
    expect(savedPromptSchema.array().safeParse((await read('prompt.list')).prompts).success).toBe(true);
  });

  it('an old channel says so when a field it does not know yet is there', async () => {
    const god = { scope: { kind: 'chat', threadId }, minutes: 60, untilJobEnd: true, cap: 10, currency: 'USD', phrase: 'I take the risk' };
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    for (const [channel, payload] of [
      ['godMode.enable', { ...god, target: { kind: 'machine', machineId: ID } }],
      ['godMode.enable', { ...god, minutes: 720 }],
      ['settings.setAutoReview', { enabled: true, allowLow: true }],
      ['job.answer', { jobId: 'j', text: 'Done', position: 0 }],
      ['thread.send', { threadId, text: 'Hi', research: true }],
      ['thread.setModel', { threadId, model: null, engine: 'codex' }],
      ['thread.fork', { threadId, messageId: ID }],
      ['thread.get', { threadId, limit: 20, around: ID }],
      ['approval.listPending', { threadId, family: true }],
      ['room.update', { roomId: ID, pick: 'best' }],
      ['fileView.open', { libraryId: ID }],
    ] as const) {
      await expect(ask(bridge, channel, payload), channel).resolves.toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
    }
    expect(bridge.sent).toEqual([]);
    await expect(ask(bridge, 'godMode.enable', { ...god, target: { kind: 'pc' } })).resolves.toMatchObject({ ok: true, data: { sessions: [{ target: { kind: 'pc' }, status: 'on', waiting: 0 }] } });
    await expect(ask(bridge, 'thread.send', { threadId, text: 'Hi', secretOk: true })).resolves.toMatchObject({ ok: true });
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
