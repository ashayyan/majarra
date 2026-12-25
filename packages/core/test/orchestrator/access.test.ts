/**
 * A plan turn (`access: 'read'`): the engine and the policy are told, an account on another engine
 * is not taken, and no backup that cannot be held to reading gets the turn.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import type { AccountPickInput } from '../../src/accounts/account-switch.js';
import { EngineRouter } from '../../src/engines/engine-router.js';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { PolicyEngine } from '../../src/policy/policy-engine.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

class RecordingEngine implements EngineAdapter {
  readonly runs: EngineRunRequest[] = [];
  readonly #inner = new FakeEngine();
  constructor(readonly id: string) {}
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    return this.#inner.start(request, signal);
  }
}

function setup(fallbacks: { engine: 'copilot' | 'codex'; model: string | null }[]) {
  const claude = new RecordingEngine('claude');
  const copilot = new RecordingEngine('copilot');
  const codex = new RecordingEngine('codex');
  const threads = new ThreadStore(db);
  const bots = new BotStore(db);
  const bot = bots.create({ name: 'Planner', avatar: 'sky', fallbacks, skipFullPlan: true });
  const threadId = threads.create({ title: 't', botId: bot.id }).id;
  const picks: AccountPickInput[] = [];
  const beginRun = vi.spyOn(PolicyEngine.prototype, 'beginRun');
  const orch = new Orchestrator({
    db,
    threads,
    engine: new EngineRouter({ defaultEngine: 'claude', engines: { claude, copilot, codex } }),
    onEvent: () => undefined,
    threadConfigFor: (id) => bots.threadConfig(id),
    plans: { outOfRoom: (engine) => (engine === 'claude' ? { since: 0, until: null } : null), limitHit: () => undefined, answered: () => undefined },
    accounts: {
      pick: (input) => {
        picks.push(input);
        return null;
      },
      started: () => undefined,
      runEnded: () => undefined,
    },
  });
  return { claude, copilot, codex, threadId, orch, picks, beginRun };
}
afterEach(() => vi.restoreAllMocks());

describe('Orchestrator plan turn', () => {
  it('tells the engine and the policy, for that turn only', async () => {
    const { claude, threadId, orch, beginRun } = setup([]);
    await orch.send({ threadId, text: 'plain', access: 'read' }).done;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(claude.runs[0]).toMatchObject({ access: 'read' });
    expect(claude.runs[1]).not.toHaveProperty('access');
    expect(beginRun.mock.calls.map(([, policy]) => (policy as { planOnly?: true }).planOnly)).toEqual([true, undefined]);
  });

  it('keeps the chat on accounts of the same engine', async () => {
    const { threadId, orch, picks } = setup([]);
    await orch.send({ threadId, text: 'plain', access: 'read' }).done;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(picks.map((p) => p.pinned)).toEqual([true, false]);
  });

  it('skips a full plan only for a backup that can be held to reading', async () => {
    const { claude, copilot, codex, threadId, orch } = setup([
      { engine: 'copilot', model: null },
      { engine: 'codex', model: null },
    ]);
    await orch.send({ threadId, text: 'plain', access: 'read' }).done;
    expect(claude.runs).toHaveLength(0);
    expect(copilot.runs).toHaveLength(0);
    expect(codex.runs).toMatchObject([{ access: 'read' }]);
  });
});
