/**
 * P2-B8: a bot's approval level governs the approvals of its runs, through the orchestrator and
 * a scripted FakeEngine. ask_always asks for a read; just_do_it runs a medium call without a
 * card but still asks for a floor call; untrusted content (a web fetch) forces risky calls back
 * to ask for the rest of the thread; no bot / archived bot → ask_risky; a room uses the answering
 * member's level; the level is read per run.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { ApprovalLevel, EngineEvent, EngineEventBody, RunEventPayload } from '@majarra/shared';
import { FakeEngine, type FakeScript, type FakeStep } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest, EngineWarmRequest } from '../../src/engines/types.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const WS = '/home/u/majarra/workspace';

const emit = (event: EngineEventBody): FakeStep => ({ kind: 'emit', event });
const done = emit({ type: 'result', status: 'completed' });

/** tool_call + approval gate; Approve reports the tool done and says `ran <id>`, Deny says `denied <id>`. */
function gated(id: string, tool: string, input: unknown, risk: 'low' | 'medium' | 'high', after: FakeScript = []): FakeStep[] {
  return [
    emit({ type: 'tool_call', toolCallId: id, name: tool, input }),
    {
      kind: 'approval',
      request: { type: 'approval_request', approvalId: `ap-${id}`, toolCallId: id, tool, summary: tool, risk },
      approved: [{ kind: 'tool_result', toolCallId: id, status: 'done' }, emit({ type: 'text_delta', text: `ran ${id}. ` }), ...after],
      denied: [emit({ type: 'text_delta', text: `denied ${id}. ` }), ...after],
    },
  ];
}

const SCRIPTS: Record<string, FakeScript> = {
  'script-read': [...gated('read', 'Read', { file_path: `${WS}/notes.md` }, 'low'), done],
  'script-medium': [...gated('todo', 'TodoWrite', { todos: [{ content: 'tea', status: 'pending' }] }, 'medium'), done],
  'script-shell': [...gated('sh', 'Bash', { command: 'npm test' }, 'high'), done],
  'script-floor': [...gated('keys', 'list_files', { path: '/home/u/.ssh' }, 'medium'), done],
  'script-web': [
    ...gated('web', 'WebFetch', { url: 'https://example.com/page' }, 'medium', [
      ...gated('todo2', 'TodoWrite', { todos: [{ content: 'from the page', status: 'pending' }] }, 'medium'),
    ]),
    done,
  ],
};

/** Records each request and plays the script whose key appears in the prompt (room prompts carry more text). */
class ScriptedEngine implements EngineAdapter {
  readonly id = 'scripted';
  readonly runs: EngineRunRequest[] = [];
  readonly warms: EngineWarmRequest[] = [];
  readonly #inner = new FakeEngine({ scripts: SCRIPTS });
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    const key = Object.keys(SCRIPTS).find((k) => request.prompt.includes(k)) ?? 'plain';
    return this.#inner.start({ ...request, prompt: key }, signal);
  }
  prewarm(request: EngineWarmRequest): Promise<boolean> {
    this.warms.push(request);
    return Promise.resolve(true);
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let rooms: RoomStore;
let pushed: RunEventPayload[];
let engine: ScriptedEngine;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  pushed = [];
  engine = new ScriptedEngine();
});
afterEach(() => db.close());

const make = (extra: Partial<OrchestratorOptions> = {}): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine,
    onEvent: (p) => pushed.push(p),
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    roomFor: (id) => rooms.routing(id),
    workspaceDirs: [WS],
    ...extra,
  });

let botCount = 0;
function botThread(level: ApprovalLevel): { botId: string; threadId: string } {
  botCount += 1;
  const botId = bots.create({ name: `Bot ${String(botCount)}`, avatar: 'sky', approvalLevel: level }).id;
  return { botId, threadId: threads.create({ title: 't', botId }).id };
}

const cards = (runId?: string): string[] =>
  pushed.flatMap((p) =>
    p.event.type === 'approval_request' && (runId === undefined || p.event.runId === runId) ? [p.event.toolCallId] : [],
  );
async function waitFor(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
}
const approvalOf = (runId: string, toolCallId: string): string => {
  const ev = pushed.find(
    (p) => p.event.runId === runId && p.event.type === 'approval_request' && p.event.toolCallId === toolCallId,
  );
  if (ev?.event.type !== 'approval_request') throw new Error('no card');
  return ev.event.approvalId;
};
const decisions = (): unknown[] =>
  db
    .prepare('SELECT tr.tool AS tool, a.decision AS decision, a.decided_by AS by FROM approval a JOIN tool_run tr ON tr.id = a.tool_run_id ORDER BY a.rowid')
    .all();
const replyOf = (runId: string): unknown =>
  (db.prepare("SELECT text FROM message WHERE run_id = ? AND role = 'assistant'").get(runId) as { text: string } | undefined)
    ?.text;

describe('approval levels through the orchestrator (P2-B8)', () => {
  it('ask_always asks for a read, and tells the engine to route every tool', async () => {
    const { threadId } = botThread('ask_always');
    const orch = make();
    const run = orch.send({ threadId, text: 'script-read' });
    await waitFor(() => cards(run.runId).length === 1);
    expect(engine.runs[0]?.askEveryTool).toBe(true);
    await orch.decide(approvalOf(run.runId, 'read'), 'approve');
    await expect(run.done).resolves.toBe('done');
    expect(decisions()).toEqual([{ tool: 'Read', decision: 'approved', by: 'user' }]);
  });

  it('just_do_it runs a medium call without a card, recorded as approved by policy', async () => {
    const { threadId } = botThread('just_do_it');
    const orch = make();
    const run = orch.send({ threadId, text: 'script-medium' });
    await expect(run.done).resolves.toBe('done');
    expect(cards()).toEqual([]);
    expect(engine.runs[0]?.askEveryTool).toBeUndefined();
    expect(replyOf(run.runId)).toBe('ran todo. ');
    expect(decisions()).toEqual([{ tool: 'TodoWrite', decision: 'approved', by: 'policy' }]);
    expect(db.prepare('SELECT status FROM tool_run').all()).toEqual([{ status: 'done' }]);
  });

  it('just_do_it still asks for a floor call (a credential folder), and Deny keeps it from running', async () => {
    const { threadId } = botThread('just_do_it');
    const orch = make();
    const run = orch.send({ threadId, text: 'script-floor' });
    await waitFor(() => cards(run.runId).length === 1);
    await orch.decide(approvalOf(run.runId, 'keys'), 'deny');
    await expect(run.done).resolves.toBe('done');
    expect(replyOf(run.runId)).toBe('denied keys. ');
    expect(decisions()).toEqual([{ tool: 'list_files', decision: 'denied', by: 'user' }]);
  });

  it('a floor call under just_do_it still times out to Deny', async () => {
    const { threadId } = botThread('just_do_it');
    const orch = make({ approvalTimeoutMs: 20 });
    const run = orch.send({ threadId, text: 'script-floor' });
    await expect(run.done).resolves.toBe('done');
    expect(replyOf(run.runId)).toBe('denied keys. ');
    expect(decisions()).toEqual([{ tool: 'list_files', decision: 'denied', by: 'timeout' }]);
  });

  it('after a web fetch, just_do_it asks for the next medium call, in this run and the next', async () => {
    const { threadId } = botThread('just_do_it');
    const orch = make();
    const first = orch.send({ threadId, text: 'script-web' });
    // The fetch itself runs unasked; the call after it reads untrusted content and asks.
    await waitFor(() => cards(first.runId).length === 1);
    expect(cards(first.runId)).toEqual(['todo2']);
    await orch.decide(approvalOf(first.runId, 'todo2'), 'approve');
    await expect(first.done).resolves.toBe('done');

    const second = orch.send({ threadId, text: 'script-medium' });
    await waitFor(() => cards(second.runId).length === 1);
    await orch.decide(approvalOf(second.runId, 'todo'), 'approve');
    await expect(second.done).resolves.toBe('done');
    expect(decisions()).toEqual([
      { tool: 'WebFetch', decision: 'approved', by: 'policy' },
      { tool: 'TodoWrite', decision: 'approved', by: 'user' },
      { tool: 'TodoWrite', decision: 'approved', by: 'user' },
    ]);
  });

  it('a denied web fetch does not taint the next run', async () => {
    const { threadId } = botThread('ask_risky');
    const orch = make();
    const first = orch.send({ threadId, text: 'script-web' });
    await waitFor(() => cards(first.runId).length === 1);
    await orch.decide(approvalOf(first.runId, 'web'), 'deny');
    await waitFor(() => cards(first.runId).length === 2);
    await orch.decide(approvalOf(first.runId, 'todo2'), 'deny');
    await first.done;
    bots.update(bots.list()[0]?.id ?? '', { approvalLevel: 'just_do_it' });
    const second = orch.send({ threadId, text: 'script-medium' });
    await expect(second.done).resolves.toBe('done');
    expect(cards(second.runId)).toEqual([]);
  });

  it('a thread with no bot, or with an archived bot, runs as ask_risky', async () => {
    const plain = threads.create({ title: 'plain' }).id;
    const orch = make();
    const a = orch.send({ threadId: plain, text: 'script-medium' });
    await waitFor(() => cards(a.runId).length === 1);
    await orch.decide(approvalOf(a.runId, 'todo'), 'approve');
    await a.done;

    const { botId, threadId } = botThread('just_do_it');
    const warm = orch.send({ threadId, text: 'script-medium' });
    await warm.done;
    expect(cards(warm.runId)).toEqual([]);
    expect(bots.delete(botId)).toEqual({ archived: true });
    const b = orch.send({ threadId, text: 'script-medium' });
    await waitFor(() => cards(b.runId).length === 1);
    await orch.decide(approvalOf(b.runId, 'todo'), 'approve');
    await b.done;
  });

  it('the level is read per run: a change in the editor applies to the next run, without forgetBot', async () => {
    const { botId, threadId } = botThread('just_do_it');
    const orch = make();
    const first = orch.send({ threadId, text: 'script-medium' });
    await first.done;
    expect(cards(first.runId)).toEqual([]);
    bots.update(botId, { approvalLevel: 'ask_always' });
    const second = orch.send({ threadId, text: 'script-medium' });
    await waitFor(() => cards(second.runId).length === 1);
    expect(engine.runs[1]?.askEveryTool).toBe(true);
    await orch.decide(approvalOf(second.runId, 'todo'), 'deny');
    await second.done;
  });

  it('a room run uses the answering member’s level', async () => {
    const careful = bots.create({ name: 'Careful', avatar: 'rose', approvalLevel: 'ask_always' }).id;
    const bold = bots.create({ name: 'Bold', avatar: 'gold', approvalLevel: 'just_do_it' }).id;
    const roomId = rooms.create({ name: 'R', memberIds: [careful, bold], leadBotId: careful }).id;
    const threadId = threads.create({ title: 'room', roomId }).id;
    const orch = make();

    const toBold = orch.send({ threadId, text: '@Bold script-medium' });
    await expect(toBold.done).resolves.toBe('done');
    expect(cards()).toEqual([]);
    expect(engine.runs[0]?.askEveryTool).toBeUndefined();

    const toLead = orch.send({ threadId, text: 'script-medium' });
    await waitFor(() => cards(toLead.runId).length === 1);
    expect(engine.runs[1]?.askEveryTool).toBe(true);
    await orch.decide(approvalOf(toLead.runId, 'todo'), 'approve');
    await toLead.done;
  });

  it('prewarm carries ask_always so the warm process matches the next run', async () => {
    const { threadId } = botThread('ask_always');
    const orch = make();
    await orch.prewarm(threadId);
    expect(engine.warms[0]?.askEveryTool).toBe(true);
    const other = botThread('ask_risky');
    await orch.prewarm(other.threadId);
    expect(engine.warms[1]?.askEveryTool).toBeUndefined();
  });

  it('the kill switch still denies a pending ask and ends the run', async () => {
    const { threadId } = botThread('just_do_it');
    const orch = make();
    const run = orch.send({ threadId, text: 'script-floor' });
    await waitFor(() => cards(run.runId).length === 1);
    await orch.stopAll();
    await expect(run.done).resolves.toBe('cancelled');
    expect(decisions()).toEqual([{ tool: 'list_files', decision: 'denied', by: 'run_ended' }]);
  });
});

describe("a chat's own mode and model (owner, 2026-12-11)", () => {
  it('Full access runs a command without a card, recorded as approved by policy', async () => {
    const threadId = threads.create({ title: 't', mode: 'full_access' }).id;
    const orch = make();
    const run = orch.send({ threadId, text: 'script-shell' });
    await expect(run.done).resolves.toBe('done');
    expect(cards()).toEqual([]);
    expect(decisions()).toEqual([{ tool: 'Bash', decision: 'approved', by: 'policy' }]);
  });

  it('Full access still asks for a floor call', async () => {
    const threadId = threads.create({ title: 't', mode: 'full_access' }).id;
    const orch = make();
    const run = orch.send({ threadId, text: 'script-floor' });
    await waitFor(() => cards(run.runId).length === 1);
    await orch.decide(approvalOf(run.runId, 'keys'), 'deny');
    await expect(run.done).resolves.toBe('done');
  });

  it("the chat's mode wins over its bot's level, and its model over the bot's model", async () => {
    const botId = bots.create({ name: 'Picky', avatar: 'sky', approvalLevel: 'just_do_it', model: 'bot-model' }).id;
    const threadId = threads.create({ title: 't', botId, mode: 'ask_always', model: 'chat-model' }).id;
    const orch = make();
    const run = orch.send({ threadId, text: 'script-read' });
    await waitFor(() => cards(run.runId).length === 1);
    expect(engine.runs[0]?.askEveryTool).toBe(true);
    expect(engine.runs[0]?.model).toBe('chat-model');
    await orch.decide(approvalOf(run.runId, 'read'), 'approve');
    await expect(run.done).resolves.toBe('done');
  });

  it("a chat with no pick keeps its bot's level and model", async () => {
    const botId = bots.create({ name: 'Plain', avatar: 'sky', approvalLevel: 'just_do_it', model: 'bot-model' }).id;
    const threadId = threads.create({ title: 't', botId }).id;
    const orch = make();
    const run = orch.send({ threadId, text: 'script-medium' });
    await expect(run.done).resolves.toBe('done');
    expect(cards()).toEqual([]);
    expect(engine.runs[0]?.model).toBe('bot-model');
  });

  it('a pick that cannot be read asks every time', async () => {
    const threadId = threads.create({ title: 't' }).id;
    const orch = make({
      threadChoiceFor: () => {
        throw new Error('db gone');
      },
    });
    const run = orch.send({ threadId, text: 'script-read' });
    await waitFor(() => cards(run.runId).length === 1);
    expect(engine.runs[0]?.askEveryTool).toBe(true);
    await orch.decide(approvalOf(run.runId, 'read'), 'approve');
    await expect(run.done).resolves.toBe('done');
  });
});
