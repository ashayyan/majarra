/**
 * A chat's own engine with backups of its own (a team role's, or a team the person kept): what
 * takes a turn over, what is passed by, and what the reply then says about itself.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { EngineRouter } from '../../src/engines/engine-router.js';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import { PlanHeadroom } from '../../src/engines/plan-headroom.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let plans: PlanHeadroom;
let engines: Record<string, Recording>;
/** Engines that answer with this failure before saying anything. */
let failing: Map<string, 'RATE_LIMITED' | 'NETWORK'>;
/** The model an engine says it answered with. */
let answersWith: string | undefined;

class Recording implements EngineAdapter {
  readonly runs: EngineRunRequest[] = [];
  readonly #inner = new FakeEngine();
  constructor(readonly id: string) {}
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (): Promise<void> => Promise.resolve();
  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    this.runs.push(request);
    const code = failing.get(this.id);
    if (code !== undefined) {
      yield { runId: request.runId, seq: 0, type: 'error', code, message: 'no', retryable: true };
      return;
    }
    for await (const e of this.#inner.start(request, signal)) yield e.type === 'usage' && answersWith !== undefined ? { ...e, model: answersWith } : e;
  }
}

let orch: Orchestrator;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  plans = new PlanHeadroom(db);
  failing = new Map();
  answersWith = undefined;
  engines = Object.fromEntries(['claude', 'codex', 'openai', 'antigravity', 'copilot'].map((id) => [id, new Recording(id)]));
  orch = new Orchestrator({
    db,
    threads,
    engine: new EngineRouter({ defaultEngine: 'claude', engines }),
    onEvent: () => undefined,
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    plans,
  });
});
afterEach(() => db.close());

const runRow = (): unknown => db.prepare('SELECT engine, model FROM run').get();
const ran = (): Record<string, number> => Object.fromEntries(Object.entries(engines).flatMap(([id, e]) => (e.runs.length > 0 ? [[id, e.runs.length]] : [])));
const reply = (threadId: string) => threads.get(threadId)?.messages.at(-1);

describe("a chat's own backups", () => {
  it('a chat with its own engine and a backup switches on RATE_LIMITED and the run row names the backup', async () => {
    failing.set('codex', 'RATE_LIMITED');
    const threadId = threads.create({ title: 't', engine: 'codex', model: 'gpt-5-codex', effort: 'high', fallbacks: [{ engine: 'openai', model: 'gpt-5.5' }] }).id;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(ran()).toEqual({ codex: 1, openai: 1 });
    expect(engines['codex']?.runs[0]).toMatchObject({ model: 'gpt-5-codex', effort: 'high' });
    // The effort was picked for the chat's own model.
    expect(engines['openai']?.runs[0]).toMatchObject({ model: 'gpt-5.5' });
    expect(engines['openai']?.runs[0]).not.toHaveProperty('effort');
    expect(runRow()).toEqual({ engine: 'openai', model: 'gpt-5.5' });
  });

  it("why says backup and the first engine's code", async () => {
    failing.set('codex', 'RATE_LIMITED').set('openai', 'NETWORK');
    const threadId = threads.create({ title: 't', engine: 'codex', fallbacks: [{ engine: 'openai', model: null }, { engine: 'claude', model: null }] }).id;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(ran()).toEqual({ codex: 1, openai: 1, claude: 1 });
    expect(reply(threadId)).toMatchObject({ role: 'assistant', why: { code: 'backup', detail: 'codex RATE_LIMITED' } });
    expect(threads.get(threadId)?.messages[0]).not.toHaveProperty('why');
  });

  it('a backup the terms refuse is skipped, not tried', async () => {
    failing.set('codex', 'RATE_LIMITED');
    const threadId = threads.create({ title: 't', engine: 'codex', fallbacks: [{ engine: 'openai', model: null }] }).id;
    // Saved when the terms allowed it: Antigravity takes Gemini models only.
    db.prepare('UPDATE thread SET fallbacks_json = ? WHERE id = ?').run(JSON.stringify([{ engine: 'antigravity', model: 'claude-opus' }, { engine: 'openai', model: null }]), threadId);
    await orch.send({ threadId, text: 'plain' }).done;
    expect(ran()).toEqual({ codex: 1, openai: 1 });
  });

  it("the chat's own backups stand in place of its bot's, and its own engine is never its backup", async () => {
    failing.set('codex', 'NETWORK');
    const botId = bots.create({ name: 'Noor', avatar: 'sky', fallbacks: [{ engine: 'openai', model: null }] }).id;
    const threadId = threads.create({ title: 't', botId }).id;
    threads.setChoice(threadId, { model: null, engine: 'codex', fallbacks: [{ engine: 'codex', model: null }, { engine: 'claude', model: null }] });
    await orch.send({ threadId, text: 'plain' }).done;
    expect(ran()).toEqual({ codex: 1, claude: 1 });
  });

  it('goes past a full plan to its backup, as a bot that asks for it does, and says so', async () => {
    plans.limitHit('codex');
    const threadId = threads.create({ title: 't', engine: 'codex', model: 'gpt-5-codex', fallbacks: [{ engine: 'claude', model: 'sonnet' }] }).id;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(ran()).toEqual({ claude: 1 });
    expect(runRow()).toEqual({ engine: 'claude', model: 'sonnet' });
    expect(reply(threadId)).toMatchObject({ why: { code: 'plan_full', detail: 'codex' } });
  });

  it("a chat on a model the person picked stays on its bot's full plan", async () => {
    plans.limitHit('claude');
    const botId = bots.create({ name: 'Noor', avatar: 'sky', skipFullPlan: true, fallbacks: [{ engine: 'codex', model: null }] }).id;
    const threadId = threads.create({ title: 't', botId, model: 'opus' }).id;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(ran()).toEqual({ claude: 1 });
  });

  it('says nothing about a reply from the chat its own model', async () => {
    const threadId = threads.create({ title: 't', engine: 'codex', fallbacks: [{ engine: 'claude', model: null }] }).id;
    await orch.send({ threadId, text: 'plain' }).done;
    expect(reply(threadId)).not.toHaveProperty('why');
  });
});

it('a short message answered by the light model says so', async () => {
  const botId = bots.create({ name: 'Noor', avatar: 'sky', engine: 'openai', model: 'gpt-5.5', lightModel: 'gpt-5.5-mini' }).id;
  const threadId = threads.create({ title: 't', botId }).id;
  await orch.send({ threadId, text: 'hi' }).done;
  expect(runRow()).toEqual({ engine: 'openai', model: 'gpt-5.5-mini' });
  expect(reply(threadId)).toMatchObject({ why: { code: 'short_message', detail: 'gpt-5.5-mini' } });
});

describe('the model a run really used', () => {
  it('is written to the run when none was asked for', async () => {
    answersWith = 'gpt-5.5-2026-11-01';
    await orch.send({ threadId: threads.create({ title: 't', engine: 'codex' }).id, text: 'plain' }).done;
    expect(runRow()).toEqual({ engine: 'codex', model: 'gpt-5.5-2026-11-01' });
  });

  it('stays the one that was asked for otherwise', async () => {
    answersWith = 'gpt-5-codex-2026-11-01';
    await orch.send({ threadId: threads.create({ title: 't', engine: 'codex', model: 'gpt-5-codex' }).id, text: 'plain' }).done;
    expect(runRow()).toEqual({ engine: 'codex', model: 'gpt-5-codex' });
  });
});
