/** What a run is told and what it shows while it works: its folder, its live output, and a start from the summary. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, ThreadChangedPayload, ToolOutputPayload } from '@majarra/shared';
import type { BackgroundScheduler } from '../../src/background/background-queue.js';
import { FAKE_SCRIPTS, FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest, EngineWarmRequest } from '../../src/engines/types.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { PolicyEngine } from '../../src/policy/policy-engine.js';
import { createRedactor } from '../../src/secrets/redact.js';
import { BotStore, RoomStore, ThreadContextStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const output = (toolCallId: string, chunk: string): FakeScript[number] => ({ kind: 'output', toolCallId, chunk });
const SECRET = 'hunter2-vault-value';

class RecordingEngine implements EngineAdapter {
  readonly id = 'claude';
  readonly runs: EngineRunRequest[] = [];
  readonly warmed: EngineWarmRequest[] = [];
  readonly #inner = new FakeEngine({
    scripts: {
      ...FAKE_SCRIPTS,
      build: [
        output('tc', `compiling\ntoken ${SECRET.slice(0, 8)}`),
        output('tc', `${SECRET.slice(8)} used\n`),
        output('tc', 'no line end'),
        { kind: 'tool_result', toolCallId: 'tc', status: 'done' },
        { kind: 'emit', event: { type: 'result', status: 'completed' } },
      ],
      stopped: [output('tc', 'last words'), { kind: 'emit', event: { type: 'result', status: 'completed' } }],
    },
  });
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  async prewarm(request: EngineWarmRequest): Promise<boolean> {
    this.warmed.push(request);
    return true;
  }
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    return this.#inner.start(request, signal);
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let engine: RecordingEngine;
let threadId: string;
const build = (options: Partial<OrchestratorOptions> = {}): Orchestrator => new Orchestrator({ db, threads, engine, onEvent: () => undefined, ...options });

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  engine = new RecordingEngine();
  threadId = threads.create({ title: 't' }).id;
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

describe("the chat's folder", () => {
  it('goes to the engine with every turn and warm start, and is the first folder the policy knows', async () => {
    const beginRun = vi.spyOn(PolicyEngine.prototype, 'beginRun');
    let copy: string | undefined = '/work/worktrees/a';
    const orch = build({ workspaceDirs: ['/work'], cwdFor: (id) => (id === threadId ? copy : undefined) });
    await orch.prewarm(threadId);
    await orch.send({ threadId, text: 'plain' }).done;
    copy = undefined;
    await orch.prewarm(threadId);
    await orch.send({ threadId, text: 'plain' }).done;
    expect(engine.warmed.map((r) => r.cwd)).toEqual(['/work/worktrees/a', undefined]);
    expect(engine.runs.map((r) => r.cwd)).toEqual(['/work/worktrees/a', undefined]);
    expect(beginRun.mock.calls.map(([, policy]) => policy.workspaceDirs)).toEqual([['/work/worktrees/a', '/work'], ['/work']]);
  });

  it("is the room's own in every member's turn", async () => {
    const bots = new BotStore(db);
    const rooms = new RoomStore(db);
    const bot = bots.create({ name: 'Ada', avatar: 'sky' });
    const room = threads.create({ title: 'r', roomId: rooms.create({ name: 'Room', memberIds: [bot.id] }).id }).id;
    await build({ roomFor: (id) => rooms.routing(id), cwdFor: (id) => `/copies/${id}` }).send({ threadId: room, text: 'plain' }).done;
    expect(engine.runs[0]?.cwd).toBe(`/copies/${room}`);
  });
});

describe('live output', () => {
  it('goes out masked, also when a secret is split over two pieces, and is not stored', async () => {
    const pushed: ToolOutputPayload[] = [];
    const orch = build({ onToolOutput: (p) => pushed.push(p), redactor: createRedactor(() => [SECRET]) });
    const { runId, done } = orch.send({ threadId, text: 'build' });
    await done;
    const text = pushed.map((p) => p.chunk).join('');
    expect(text).toMatch(/^compiling\ntoken ‹secret:[^›]+› used\nno line end$/);
    expect(new Set(pushed.map((p) => `${p.threadId} ${p.runId} ${p.toolCallId}`))).toEqual(new Set([`${threadId} ${runId} tc`]));
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    for (const table of tables) expect(JSON.stringify(db.prepare(`SELECT * FROM "${table}"`).all())).not.toContain('compiling');
  });

  it('what is left when the run ends goes out too, and a failing window does not matter', async () => {
    const pushed: string[] = [];
    const orch = build({
      onToolOutput: (p) => {
        pushed.push(p.chunk);
        throw new Error('closed');
      },
    });
    expect(await orch.send({ threadId, text: 'stopped' }).done).toBe('done');
    expect(pushed).toEqual(['last words']);
  });
});

describe('Compact', () => {
  const scheduler = (answer: 'started' | 'nothing' | 'unavailable'): BackgroundScheduler & { asked: string[] } => {
    const asked: string[] = [];
    return {
      asked,
      foreground: () => () => undefined,
      runCompleted: () => undefined,
      closeAll: async () => undefined,
      stopAll: async () => undefined,
      compact: (id) => {
        asked.push(id);
        return answer;
      },
    };
  };

  it('is asked of the background queue, never while the chat works or in a room', async () => {
    const rooms = new RoomStore(db);
    const bot = new BotStore(db).create({ name: 'Ada', avatar: 'sky' });
    const room = threads.create({ title: 'r', roomId: rooms.create({ name: 'Room', memberIds: [bot.id] }).id }).id;
    const changes: ThreadChangedPayload[] = [];
    const background = scheduler('started');
    const orch = build({ background, roomFor: (id) => rooms.routing(id), onThreadChanged: (c) => changes.push(c) });
    const run = orch.send({ threadId, text: 'slow' });
    expect(orch.compact(threadId)).toBe('busy');
    orch.cancelThread(threadId);
    await run.done;
    expect(orch.compact(room)).toBe('unavailable');
    expect(background.asked).toEqual([]);
    expect(orch.compact(threadId)).toBe('started');
    expect(background.asked).toEqual([threadId]);
    expect(changes).toContainEqual({ threadId, what: 'context' });
    expect(build({ background: scheduler('nothing') }).compact(threadId)).toBe('nothing');
    expect(build().compact(threadId)).toBe('unavailable');
  });

  it('starts the next run over once, and says when', async () => {
    const readings = new ThreadContextStore(db);
    const orch = build({ contextReadings: readings });
    await orch.send({ threadId, text: 'plain' }).done;
    readings.put(threadId, { engine: 'claude', model: null }, { usedTokens: 900, windowTokens: 1_000 });
    db.prepare('UPDATE thread SET compact_next = 1 WHERE id = ?').run(threadId);
    await orch.send({ threadId, text: 'plain' }).done;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(engine.runs.map((r) => r.fresh)).toEqual([undefined, true, undefined]);
    expect(readings.get(threadId)).toMatchObject({ usedTokens: null, windowTokens: 1_000, compactedAt: expect.any(String) as string });
  });

  it('a message that is refused leaves it for the one that goes out', async () => {
    let capped = true;
    const orch = build({
      caps: { capsFor: () => (capped ? [{ scope: 'room', scopeId: 'r', capUsd: 1, spentUsd: 1 }] : []), runCostUsd: () => 0 },
      engine: Object.assign(engine, { engineIdFor: () => 'openai' }),
    });
    db.prepare('UPDATE thread SET compact_next = 1 WHERE id = ?').run(threadId);
    expect(() => orch.send({ threadId, text: 'plain' })).toThrow();
    capped = false;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(engine.runs.map((r) => r.fresh)).toEqual([true]);
  });
});

it('says whether a chat is being answered, and when that ended', async () => {
  const orch = build();
  expect(orch.isBusy(threadId)).toBe(false);
  await orch.idle(threadId);
  const run = orch.send({ threadId, text: 'slow' });
  expect(orch.isBusy(threadId)).toBe(true);
  const order: string[] = [];
  const idle = orch.idle(threadId).then(() => order.push('idle'));
  await Promise.resolve();
  order.push('stopped');
  orch.cancelThread(threadId);
  await Promise.all([idle, run.done]);
  expect(order).toEqual(['stopped', 'idle']);
  expect(orch.isBusy(threadId)).toBe(false);
});
