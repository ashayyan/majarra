/**
 * What the orchestrator owes God mode and any other rule that settles a step by itself: a covered
 * run sends every tool to the judge, a settled step shows no card, and Stop does not wait for a
 * review that is still looking.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { GOD_MODE_PHRASE, type EngineEvent, type EngineEventBody, type RunEventPayload } from '@majarra/shared';
import { FakeEngine, type FakeScript, type FakeStep } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest, EngineWarmRequest } from '../../src/engines/types.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { GodMode } from '../../src/policy/god-mode.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const emit = (event: EngineEventBody): FakeStep => ({ kind: 'emit', event });
const SCRIPT: FakeScript = [
  emit({ type: 'tool_call', toolCallId: 'todo', name: 'TodoWrite', input: { todos: [] } }),
  {
    kind: 'approval',
    request: { type: 'approval_request', approvalId: 'ap', toolCallId: 'todo', tool: 'TodoWrite', summary: 'todo', risk: 'medium' },
    approved: [],
    denied: [],
  },
  emit({ type: 'result', status: 'completed' }),
];

class Recorder implements EngineAdapter {
  readonly id = 'recorder';
  readonly runs: EngineRunRequest[] = [];
  readonly warms: EngineWarmRequest[] = [];
  readonly #inner = new FakeEngine({ scripts: { step: SCRIPT } });
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    return this.#inner.start({ ...request, prompt: request.prompt.includes('step') ? 'step' : 'plain' }, signal);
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
let engine: Recorder;
let pushed: RunEventPayload[];

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  engine = new Recorder();
  pushed = [];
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
    ...extra,
  });

const cards = (): number => pushed.filter((p) => p.event.type === 'approval_request').length;
const on = (god: GodMode, scope: Parameters<GodMode['enable']>[0]['scope']): unknown =>
  god.enable({ scope, minutes: 60, untilJobEnd: false, cap: 0, currency: 'USD', phrase: GOD_MODE_PHRASE });

describe('a run God mode covers', () => {
  it('sends every tool to the judge, reads too, and so does the warm process', async () => {
    const god = new GodMode();
    const covered = threads.create({ title: 'job' }).id;
    const other = threads.create({ title: 'other' }).id;
    on(god, { kind: 'chat', threadId: covered });
    const orch = make({ godMode: god });
    await orch.send({ threadId: covered, text: 'hi' }).done;
    await orch.send({ threadId: other, text: 'hi' }).done;
    expect(engine.runs.map((r) => r.askEveryTool)).toEqual([true, undefined]);
    await orch.prewarm(covered);
    await orch.prewarm(other);
    expect(engine.warms.map((r) => r.askEveryTool)).toEqual([true, undefined]);
  });

  it('is found by the room member who answers', async () => {
    const god = new GodMode();
    const a = bots.create({ name: 'Ava', avatar: 'sky' }).id;
    const b = bots.create({ name: 'Ben', avatar: 'sky' }).id;
    const roomId = rooms.create({ name: 'Lab', memberIds: [a, b], leadBotId: a }).id;
    on(god, { kind: 'bot', botId: b });
    const orch = make({ godMode: god });
    await orch.send({ threadId: threads.create({ title: 'room', roomId }).id, text: '@Ava @Ben hi' }).done;
    expect(engine.runs.map((r) => r.askEveryTool)).toEqual([undefined, true]);
  });

  it('routes everything when the gate cannot say', async () => {
    const god = new GodMode();
    god.covers = () => {
      throw new Error('store gone');
    };
    await make({ godMode: god }).send({ threadId: threads.create({ title: 't' }).id, text: 'hi' }).done;
    expect(engine.runs[0]?.askEveryTool).toBe(true);
  });
});

describe('Stop during a review', () => {
  it('ends the run while the review still looks, with no card after it', async () => {
    let answer: (text: string) => void = () => undefined;
    const looking = new Promise<string>((resolve) => {
      answer = resolve;
    });
    let asked = false;
    const botId = bots.create({ name: 'Ava', avatar: 'sky', approvalLevel: 'just_do_it' }).id;
    const orch = make({
      autoReview: () => () => {
        asked = true;
        return looking;
      },
    });
    const run = orch.send({ threadId: threads.create({ title: 't', botId }).id, text: 'step' });
    for (let i = 0; i < 200 && !asked; i += 1) await new Promise((r) => setTimeout(r, 5));
    const from = performance.now();
    expect(orch.cancel(run.runId)).toBe(true);
    await expect(run.done).resolves.toBe('cancelled');
    expect(performance.now() - from).toBeLessThan(1_000);
    answer('ASK');
    await new Promise((r) => setTimeout(r, 20));
    expect(cards()).toBe(0);
  });
});
