/**
 * P3-B12: spread work across the person's own plans. A bot that asks for it sends a turn to its
 * first backup with room when its own plan is known to be out of room, before the turn starts,
 * under every fallback rule; without the option nothing changes. A RATE_LIMITED answer marks the
 * plan as having hit its limit; an answer on it ends the mark.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, RunEventPayload } from '@majarra/shared';
import { EngineRouter } from '../../src/engines/engine-router.js';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import { PLAN_LIMIT_COOLDOWN_MS, PlanHeadroom } from '../../src/engines/plan-headroom.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const T0 = Date.parse('2026-12-12T13:10:00.000Z');
const MIN = 60_000;

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let now: number;
let plans: PlanHeadroom;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  now = T0;
  plans = new PlanHeadroom(db, { now: () => now });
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

const limited = (id: string): EngineAdapter & { runs: EngineRunRequest[] } => {
  const runs: EngineRunRequest[] = [];
  return {
    id,
    runs,
    detect: () => new FakeEngine().detect(),
    send: () => Promise.resolve(),
    async *start(request: EngineRunRequest) {
      runs.push(request);
      yield { runId: request.runId, seq: 0, type: 'error', code: 'RATE_LIMITED', message: 'limit', retryable: true } as EngineEvent;
    },
  };
};

function setup(options: { skipFullPlan?: boolean; fallbacks?: { engine: 'codex' | 'openai'; model: string | null }[] } = {}) {
  const claude = new RecordingEngine('claude');
  const codex = new RecordingEngine('codex');
  const openai = new RecordingEngine('openai');
  const bot = bots.create({
    name: 'Spread',
    avatar: 'sky',
    fallbacks: options.fallbacks ?? [{ engine: 'codex', model: 'gpt-5-codex' }],
    skipFullPlan: options.skipFullPlan ?? true,
  });
  const threadId = threads.create({ title: 't', botId: bot.id }).id;
  const events: RunEventPayload[] = [];
  const orch = new Orchestrator({
    db,
    threads,
    engine: new EngineRouter({ defaultEngine: 'claude', engines: { claude, codex, openai } }),
    onEvent: (p) => events.push(p),
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    plans,
  });
  const result = () => events.find((p) => p.event.type === 'result')?.event;
  return { claude, codex, openai, threadId, orch, result };
}

describe('Orchestrator plan spread (P3-B12)', () => {
  it("sends the turn to the first backup with room when the bot's plan is out of room, and says why", async () => {
    plans.record('claude', { usedPercent: 100, windowMins: 300, resetsAt: T0 + 150 * MIN, limited: true });
    const { claude, codex, threadId, orch, result } = setup();
    await orch.send({ threadId, text: 'hello' }).done;
    expect(claude.runs).toHaveLength(0);
    expect(codex.runs[0]).toMatchObject({ engine: 'codex', model: 'gpt-5-codex', prompt: 'hello' });
    expect(codex.runs[0]).not.toHaveProperty('fallbacks');
    expect(result()).toMatchObject({ status: 'completed', fallback: { engine: 'codex', reason: 'PLAN_FULL', from: 'claude', until: T0 + 150 * MIN } });
    expect(db.prepare('SELECT engine, model, status FROM run').all()).toEqual([{ engine: 'codex', model: 'gpt-5-codex', status: 'done' }]);
    expect(db.prepare('SELECT DISTINCT engine FROM usage_event').all()).toEqual([{ engine: 'codex' }]);
  });

  it('without the option nothing changes: the bot runs on its own plan', async () => {
    plans.record('claude', { usedPercent: 100, windowMins: 300, resetsAt: T0 + 150 * MIN, limited: true });
    const { claude, codex, threadId, orch, result } = setup({ skipFullPlan: false });
    await orch.send({ threadId, text: 'hello' }).done;
    expect(claude.runs).toHaveLength(1);
    expect(claude.runs[0]?.fallbacks).toEqual([{ engine: 'codex', model: 'gpt-5-codex' }]);
    expect(codex.runs).toHaveLength(0);
    expect(result()).not.toHaveProperty('fallback');
  });

  it('once the reset time passes, the bot runs on its own plan again', async () => {
    plans.record('claude', { usedPercent: 100, windowMins: 300, resetsAt: T0 + 30 * MIN, limited: true });
    now = T0 + 30 * MIN;
    const { claude, codex, threadId, orch } = setup();
    await orch.send({ threadId, text: 'hello' }).done;
    expect(claude.runs).toHaveLength(1);
    expect(codex.runs).toHaveLength(0);
  });

  it('a limit hit with no reset time counts for a cautious hour, then the bot tries its own plan', async () => {
    plans.limitHit('claude');
    const first = setup();
    await first.orch.send({ threadId: first.threadId, text: 'one' }).done;
    expect(first.claude.runs).toHaveLength(0);
    expect(first.result()).toMatchObject({ fallback: { engine: 'codex', reason: 'PLAN_FULL', from: 'claude' } });
    expect(first.result()).not.toHaveProperty('fallback.until');
    now = T0 + PLAN_LIMIT_COOLDOWN_MS;
    await first.orch.send({ threadId: first.threadId, text: 'two' }).done;
    expect(first.claude.runs).toHaveLength(1);
  });

  it('passes over a backup whose plan is out of room too, keeping the rest as backups', async () => {
    plans.limitHit('claude');
    plans.limitHit('codex');
    const { claude, codex, openai, threadId, orch, result } = setup({
      fallbacks: [
        { engine: 'codex', model: null },
        { engine: 'openai', model: 'gpt-5-mini' },
      ],
    });
    await orch.send({ threadId, text: 'hello' }).done;
    expect(claude.runs).toHaveLength(0);
    expect(codex.runs).toHaveLength(0);
    expect(openai.runs[0]).toMatchObject({ engine: 'openai', model: 'gpt-5-mini' });
    expect(result()).toMatchObject({ fallback: { engine: 'openai', reason: 'PLAN_FULL', from: 'claude' } });
  });

  it('with every backup out of room too, the bot runs on its own plan as before', async () => {
    plans.limitHit('claude');
    plans.limitHit('codex');
    const { claude, codex, threadId, orch } = setup();
    await orch.send({ threadId, text: 'hello' }).done;
    expect(claude.runs).toHaveLength(1);
    expect(codex.runs).toHaveLength(0);
  });

  it("never changes a model the person picked for the chat", async () => {
    plans.limitHit('claude');
    const { claude, codex, orch } = setup();
    const bot = bots.list()[0];
    const threadId = threads.create({ title: 'picked', botId: bot?.id, model: 'opus' }).id;
    await orch.send({ threadId, text: 'hello' }).done;
    expect(claude.runs[0]).toMatchObject({ model: 'opus' });
    expect(codex.runs).toHaveLength(0);
  });

  it('an unattended run never skips to a backup that may not run unattended', async () => {
    plans.limitHit('claude');
    const { claude, codex, threadId, orch } = setup();
    await orch.send({ threadId, text: 'hello', unattended: true }).done;
    expect(claude.runs).toHaveLength(1);
    expect(codex.runs).toHaveLength(0);
  });

  it('a RATE_LIMITED answer marks the plan as having hit its limit, under a backup too; an answer ends it', async () => {
    const claude = limited('claude');
    const codex = new RecordingEngine('codex');
    const bot = bots.create({ name: 'B', avatar: 'sky', fallbacks: [{ engine: 'codex', model: null }] });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const orch = new Orchestrator({
      db,
      threads,
      engine: new EngineRouter({ defaultEngine: 'claude', engines: { claude, codex } }),
      onEvent: () => undefined,
      threadConfigFor: (id) => bots.threadConfig(id),
      plans,
    });
    await orch.send({ threadId, text: 'hello' }).done;
    expect(claude.runs).toHaveLength(1);
    expect(codex.runs).toHaveLength(1);
    expect(plans.outOfRoom('claude')).toEqual({ since: T0, until: null });
    expect(plans.outOfRoom('codex')).toBeNull();
    // A plain thread on Claude that hits the limit with no backup is marked too.
    plans.answered('claude');
    const plain = threads.create({ title: 'plain' }).id;
    await orch.send({ threadId: plain, text: 'hi' }).done;
    expect(plans.outOfRoom('claude')).not.toBeNull();
    // An answer on a plan ends its mark.
    plans.limitHit('codex');
    await orch.send({ threadId, text: 'again' }).done;
    expect(plans.outOfRoom('codex')).toBeNull();
  });
});
