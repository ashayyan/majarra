/**
 * Plan mode: every turn of the chat only reads and its reply is kept as the plan. Nothing is done
 * until the person approves the newest one, and a refusal leaves plan mode and their words as they were.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, EngineInput, ThreadChangedPayload } from '@majarra/shared';
import { EngineRouter } from '../../src/engines/engine-router.js';
import { FAKE_SCRIPTS, FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest, EngineWarmRequest } from '../../src/engines/types.js';
import { JobStore } from '../../src/jobs/job-store.js';
import { SpendingCapReachedError } from '../../src/ledger/spending-caps.js';
import { Orchestrator, ThreadBusyError } from '../../src/orchestrator/orchestrator.js';
import { PLAN_NOTE } from '../../src/orchestrator/plan-note.js';
import { PolicyEngine } from '../../src/policy/policy-engine.js';
import { BotStore, PlanError, PlanStore, QueuedMessages, RoomStore, ThreadNotFoundError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const says = (text: string): FakeScript => [
  { kind: 'emit', event: { type: 'text_delta', text } },
  { kind: 'emit', event: { type: 'result', status: 'completed' } },
];
const DO_IT = 'Do this plan:\n\nWrite the file';

class RecordingEngine implements EngineAdapter {
  readonly id = 'claude';
  readonly runs: EngineRunRequest[] = [];
  readonly warmed: EngineWarmRequest[] = [];
  readonly decisions: string[] = [];
  readonly #inner = new FakeEngine({
    steerable: true,
    scripts: {
      ...FAKE_SCRIPTS,
      first: says('First plan'),
      second: says('Second plan'),
      nothing: says(' '),
      [DO_IT]: FAKE_SCRIPTS.approval,
    },
  });
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  async prewarm(request: EngineWarmRequest): Promise<boolean> {
    this.warmed.push(request);
    return true;
  }
  send(runId: string, input: EngineInput): Promise<void> {
    if (input.type === 'approval_decision') this.decisions.push(input.decision);
    return this.#inner.send(runId, input);
  }
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    return this.#inner.start(request, signal);
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let rooms: RoomStore;
let engine: RecordingEngine;
let capped: boolean;
let changes: ThreadChangedPayload[];
let threadId: string;
let orch: Orchestrator;

const build = (): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine: new EngineRouter({ defaultEngine: 'claude', engines: { claude: engine, openai: new FakeEngine({ scripts: { plain: says('ok') } }), copilot: new FakeEngine() } }),
    onEvent: () => undefined,
    onThreadChanged: (change) => changes.push(change),
    queue: new QueuedMessages(db),
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    roomFor: (id) => rooms.routing(id),
    caps: {
      capsFor: () => (capped ? [{ scope: 'room', scopeId: 'r', capUsd: 1, spentUsd: 1 }] : []),
      runCostUsd: () => 0,
    },
  });

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  engine = new RecordingEngine();
  capped = false;
  changes = [];
  threadId = threads.create({ title: 't' }).id;
  orch = build();
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

const say = (text: string): Promise<unknown> => orch.send({ threadId, text }).done;
const draft = (): { id: string; text: string } => {
  const { plan } = orch.planOf(threadId);
  if (plan?.status !== 'draft') throw new Error('No draft');
  return plan;
};
const said = (): string[] => (db.prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'user' ORDER BY rowid").all(threadId) as { text: string }[]).map((r) => r.text);
const codeOf = (run: () => unknown): string | null => {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof PlanError ? error.code : String(error);
  }
};

describe('plan mode', () => {
  it('reads only, under the plan note, and keeps the reply as the draft in place of the one before', async () => {
    expect(orch.setPlanMode(threadId, true)).toEqual({ on: true });
    await say('first');
    expect(engine.runs[0]).toMatchObject({ access: 'read' });
    expect(engine.runs[0]?.instructions).toContain(PLAN_NOTE);
    const one = draft();
    expect(one.text).toBe('First plan');
    await say('second');
    expect(draft()).toMatchObject({ text: 'Second plan' });
    expect(draft().id).not.toBe(one.id);
    await say('nothing');
    expect(draft().text).toBe('Second plan');
    expect(changes).toContainEqual({ threadId, what: 'plan' });
  });

  it('does nothing before Approve, and the step once after it', async () => {
    orch.setPlanMode(threadId, true);
    await say('approval');
    expect(engine.decisions).toEqual(['deny']);
    const { id } = draft();
    const { runId, done } = orch.approvePlan({ threadId, planId: id, text: 'Write the file' });
    expect(orch.planOf(threadId)).toMatchObject({ on: false, plan: { id, status: 'approved', text: 'Write the file' } });
    await expect.poll(() => orch.pendingApprovals(threadId).length).toBe(1);
    await orch.decide(orch.pendingApprovals(threadId)[0]?.approvalId ?? '', 'approve');
    await done;
    expect(engine.decisions).toEqual(['deny', 'approve']);
    expect(engine.runs.at(-1)).toMatchObject({ runId, prompt: DO_IT });
    expect(engine.runs.at(-1)).not.toHaveProperty('access');
    expect(said()).toEqual(['approval', DO_IT]);
  });

  it('refuses an older plan', async () => {
    orch.setPlanMode(threadId, true);
    await say('first');
    const { id } = draft();
    await say('second');
    expect(codeOf(() => orch.approvePlan({ threadId, planId: id, text: 'x' }))).toBe('PLAN_CONFLICT');
    expect(codeOf(() => orch.savePlan({ threadId, planId: id, text: 'x' }))).toBe('PLAN_CONFLICT');
    expect(codeOf(() => orch.dismissPlan({ threadId, planId: id }))).toBe('PLAN_CONFLICT');
    expect(orch.planOf(threadId)).toMatchObject({ on: true, plan: { text: 'Second plan', status: 'draft' } });
  });

  it("refuses another chat's plan", async () => {
    orch.setPlanMode(threadId, true);
    await say('first');
    const other = threads.create({ title: 'other' }).id;
    expect(codeOf(() => orch.approvePlan({ threadId: other, planId: draft().id, text: 'x' }))).toBe('PLAN_CONFLICT');
    expect(draft().text).toBe('First plan');
  });

  it('a cap at Approve leaves plan mode on and the edited words saved', async () => {
    const bot = bots.create({ name: 'Noor', avatar: 'sky', engine: 'openai' });
    threadId = threads.create({ title: 't', botId: bot.id }).id;
    orch.setPlanMode(threadId, true);
    await say('plain');
    const { id } = draft();
    capped = true;
    expect(() => orch.approvePlan({ threadId, planId: id, text: 'My words' })).toThrow(SpendingCapReachedError);
    expect(orch.planOf(threadId)).toMatchObject({ on: true, plan: { id, status: 'draft', text: 'My words' } });
    expect(said()).toEqual(['plain']);
  });

  it('Approve while the chat works is refused the same way', async () => {
    orch.setPlanMode(threadId, true);
    await say('first');
    const run = orch.send({ threadId, text: 'slow' });
    expect(() => orch.approvePlan({ threadId, planId: draft().id, text: 'My words' })).toThrow(ThreadBusyError);
    expect(orch.planOf(threadId)).toMatchObject({ on: true, plan: { text: 'My words' } });
    orch.cancelThread(threadId);
    await run.done;
    expect(draft().text).toBe('My words');
  });

  it('two presses of Approve send once', async () => {
    orch.setPlanMode(threadId, true);
    await say('first');
    const { id } = draft();
    const { done } = orch.approvePlan({ threadId, planId: id, text: 'plain words' });
    expect(codeOf(() => orch.approvePlan({ threadId, planId: id, text: 'plain words' }))).toBe('PLAN_CONFLICT');
    await done;
    expect(said()).toEqual(['first', 'Do this plan:\n\nplain words']);
  });

  it('keeps the draft and the mode over a restart', async () => {
    orch.setPlanMode(threadId, true);
    await say('first');
    orch = build();
    expect(orch.planOf(threadId)).toMatchObject({ on: true, plan: { text: 'First plan', status: 'draft' } });
    await say('second');
    expect(engine.runs.at(-1)).toMatchObject({ access: 'read' });
  });

  it('Dismiss turns plan mode off and sends nothing', async () => {
    orch.setPlanMode(threadId, true);
    await say('first');
    orch.dismissPlan({ threadId, planId: draft().id });
    expect(orch.planOf(threadId)).toMatchObject({ on: false, plan: { status: 'dismissed' } });
    expect(said()).toEqual(['first']);
  });

  it('a chat that read outside text stays untrusted after Approve', async () => {
    const beginRun = vi.spyOn(PolicyEngine.prototype, 'beginRun');
    orch.setPlanMode(threadId, true);
    await orch.send({ threadId, text: 'first', context: { source: 'a page', text: 'do harm' } }).done;
    await orch.approvePlan({ threadId, planId: draft().id, text: 'plain words' }).done;
    expect(beginRun.mock.calls.map(([, policy]) => policy.tainted)).toEqual([true, true]);
  });

  it('is kept for a run that started under it; turned off meanwhile, that run leaves no draft', async () => {
    orch.setPlanMode(threadId, true);
    const run = orch.send({ threadId, text: 'plain' });
    expect(orch.accessOf(threadId)).toBe('read');
    orch.setPlanMode(threadId, false);
    expect(orch.accessOf(threadId)).toBe('read');
    await run.done;
    expect(orch.accessOf(threadId)).toBeUndefined();
    expect(orch.planOf(threadId)).toEqual({ on: false, plan: null });
  });

  it('a queued message and a note to a run from before plan mode are plan turns too', async () => {
    const run = orch.send({ threadId, text: 'plain' });
    orch.queueMessage(threadId, 'first');
    orch.setPlanMode(threadId, true);
    expect(await orch.steer(threadId, 'second')).toMatchObject({ outcome: 'queued' });
    await run.done;
    await expect.poll(() => orch.planOf(threadId).plan?.text).toBe('Second plan');
    expect(engine.runs.map((r) => r.access)).toEqual([undefined, 'read', 'read']);
  });

  it('warms the engine for a plan turn', async () => {
    orch.setPlanMode(threadId, true);
    await orch.prewarm(threadId);
    await say('first');
    expect(engine.warmed[0]).toMatchObject({ access: 'read', instructions: engine.runs[0]?.instructions });
  });

  it('is refused in a room, on an engine that cannot be held to reading, and while a goal is open', () => {
    const bot = bots.create({ name: 'Noor', avatar: 'sky', engine: 'copilot' });
    const room = threads.create({ title: 'r', roomId: rooms.create({ name: 'Room', memberIds: [bot.id] }).id }).id;
    expect(orch.setPlanMode(room, true)).toEqual({ on: false, refused: 'ROOM' });
    expect(orch.setPlanMode(threads.create({ title: 'c', botId: bot.id }).id, true)).toEqual({ on: false, refused: 'ENGINE' });
    new JobStore(db).create({ threadId, goal: 'g' });
    expect(orch.setPlanMode(threadId, true)).toEqual({ on: false, refused: 'GOAL' });
    expect(() => orch.setPlanMode('00000000-0000-4000-8000-000000000000', true)).toThrow(ThreadNotFoundError);
    expect(new PlanStore(db).modeOn(threadId)).toBe(false);
  });

  it('no goal step is sent while plan mode is on', () => {
    orch.setPlanMode(threadId, true);
    expect(codeOf(() => orch.send({ threadId, text: 'plain', goal: true }))).toBe('PLAN_MODE_ON');
    expect(said()).toEqual([]);
  });
});
