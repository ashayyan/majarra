/**
 * P2-B5 / PLAN AC16: a bot's daily budget. Before each run of a bot's thread the bot's spend
 * today is checked against its cap: at or over it, the run is refused before anything is written.
 * A run whose usage crosses the cap mid-run is stopped between steps (the run.cancel path), its
 * row records stopped_by = 'budget' and its terminal result carries the stop, so the renderer can
 * say so calmly. Other bots, plain threads and background jobs are not affected.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { RunEventPayload, RunPushEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import { BotBudget, BotBudgetReachedError } from '../../src/ledger/bot-budget.js';
import { UsageLedger } from '../../src/ledger/usage-ledger.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let ledger: UsageLedger;
let pushed: RunEventPayload[];

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  ledger = new UsageLedger({ db });
  pushed = [];
});
afterEach(() => {
  db.close();
});

const text = (t: string) => ({ kind: 'emit', event: { type: 'text_delta', text: t } }) as const;
const usage = (costUsd: number) =>
  ({ kind: 'emit', event: { type: 'usage', inputTokens: 10, outputTokens: 5, costUsd } }) as const;
const done = { kind: 'emit', event: { type: 'result', status: 'completed' } } as const;
const delay = (ms: number) => ({ kind: 'delay', ms }) as const;

/** Each run costs $0.03, reported mid-run: more steps follow the usage. */
const COSTLY: FakeScript = [text('first part. '), usage(0.03), text('second part.'), done];
const SCRIPTS: Record<string, FakeScript> = {
  plain: COSTLY,
  slow: [text('a'), ...Array.from({ length: 40 }, () => [delay(10), text('.')]).flat(), done],
  // An engine must not be able to claim a stop: the orchestrator decides that.
  claims: [{ kind: 'emit', event: { type: 'result', status: 'cancelled', stop: { reason: 'budget', botId: 'x', capUsd: 0, spentUsd: 0 } } }],
};

const make = (extra: Partial<OrchestratorOptions> = {}): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine: new FakeEngine({ scripts: SCRIPTS }),
    onEvent: (p) => pushed.push(p),
    threadConfigFor: (id) => bots.threadConfig(id),
    budget: new BotBudget({ db }),
    // As main wires it: every ended run is rolled up into today's ledger.
    onRunEnded: ({ runId }) => ledger.runChanged(runId),
    ...extra,
  });

const terminal = (runId: string): RunPushEvent | undefined =>
  pushed.map((p) => p.event).find((e) => e.runId === runId && (e.type === 'result' || e.type === 'error'));
const runRow = (runId: string) => db.prepare('SELECT status, stopped_by FROM run WHERE id = ?').get(runId);
const count = (table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('per-bot daily budget (P2-B5, AC16)', () => {
  it('cap $0.05, $0.03 per run: run 1 ok, run 2 stopped mid-run, run 3 refused; another bot unaffected', async () => {
    const capped = bots.create({ name: 'Capped', avatar: 'sky', budgetDaily: 0.05 });
    const other = bots.create({ name: 'Other', avatar: 'oasis', budgetDaily: 0.05 });
    const threadId = threads.create({ title: 'capped', botId: capped.id }).id;
    const otherThread = threads.create({ title: 'other', botId: other.id }).id;
    const orch = make();

    const one = orch.send({ threadId, text: 'go' });
    expect(await one.done).toBe('done');
    expect(terminal(one.runId)).toMatchObject({ type: 'result', status: 'completed' });
    expect(terminal(one.runId)).not.toHaveProperty('stop');
    expect(runRow(one.runId)).toEqual({ status: 'done', stopped_by: null });

    const two = orch.send({ threadId, text: 'go' });
    expect(await two.done).toBe('cancelled');
    expect(terminal(two.runId)).toEqual({
      type: 'result',
      runId: two.runId,
      seq: expect.any(Number),
      status: 'cancelled',
      stop: { reason: 'budget', botId: capped.id, capUsd: 0.05, spentUsd: 0.06 },
    });
    expect(runRow(two.runId)).toEqual({ status: 'cancelled', stopped_by: 'budget' });
    // Stopped between steps: the text after the usage never ran.
    const replies = db.prepare("SELECT text FROM message WHERE run_id = ? AND role = 'assistant'").all(two.runId);
    expect(replies).toEqual([{ text: 'first part. ' }]);

    const before = { messages: count('message'), runs: count('run') };
    let refused: unknown;
    try {
      orch.send({ threadId, text: 'go' });
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(BotBudgetReachedError);
    expect((refused as BotBudgetReachedError).code).toBe('BOT_BUDGET_REACHED');
    expect((refused as BotBudgetReachedError).figures).toEqual({ botId: capped.id, capUsd: 0.05, spentUsd: 0.06 });
    // Refused before starting: nothing written, nothing pushed.
    expect({ messages: count('message'), runs: count('run') }).toEqual(before);

    const elsewhere = orch.send({ threadId: otherThread, text: 'go' });
    expect(await elsewhere.done).toBe('done');
    expect(runRow(elsewhere.runId)).toEqual({ status: 'done', stopped_by: null });
  });

  it('a bot with no cap, and a plain thread, are never checked or stopped', async () => {
    const free = bots.create({ name: 'Free', avatar: 'sky' });
    const threadId = threads.create({ title: 'free', botId: free.id }).id;
    const plain = threads.create({ title: 'plain' }).id;
    const orch = make();
    for (let i = 0; i < 3; i += 1) {
      expect(await orch.send({ threadId, text: 'go' }).done).toBe('done');
      expect(await orch.send({ threadId: plain, text: 'go' }).done).toBe('done');
    }
  });

  it('a cap of 0 refuses the first run; raising the cap lets the bot run again at once', async () => {
    const bot = bots.create({ name: 'Zero', avatar: 'sky', budgetDaily: 0 });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const orch = make();
    expect(() => orch.send({ threadId, text: 'go' })).toThrow(BotBudgetReachedError);
    bots.update(bot.id, { budgetDaily: 1 });
    expect(await orch.send({ threadId, text: 'go' }).done).toBe('done');
  });

  it("background jobs (purpose = background) do not count against the bot's budget", async () => {
    const bot = bots.create({ name: 'Bg', avatar: 'sky', budgetDaily: 0.05 });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    db.prepare(
      `INSERT INTO usage_event (id, bot_id, engine, source, cost_usd, created_at, purpose)
       VALUES ('bg', ?, 'claude', 'result', 1, ?, 'background')`,
    ).run(bot.id, new Date().toISOString());
    ledger.runChanged(null);
    const orch = make();
    expect(await orch.send({ threadId, text: 'go' }).done).toBe('done');
  });

  it('OTel cost that lands mid-run (checkBudget) stops the run between steps', async () => {
    const bot = bots.create({ name: 'Otel', avatar: 'sky', budgetDaily: 0.05 });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const orch = make();
    const run = orch.send({ threadId, text: 'slow' });
    await new Promise((r) => setTimeout(r, 30));
    // Under the cap: nothing happens.
    db.prepare(
      "INSERT INTO usage_event (id, run_id, bot_id, engine, source, cost_usd, created_at) VALUES ('o1', ?, ?, 'fake', 'otel', 0.01, ?)",
    ).run(run.runId, bot.id, new Date().toISOString());
    expect(orch.checkBudget(run.runId)).toBe(false);
    db.prepare(
      "INSERT INTO usage_event (id, run_id, bot_id, engine, source, cost_usd, created_at) VALUES ('o2', ?, ?, 'fake', 'otel', 0.05, ?)",
    ).run(run.runId, bot.id, new Date().toISOString());
    expect(orch.checkBudget(run.runId)).toBe(true);
    expect(await run.done).toBe('cancelled');
    expect(terminal(run.runId)).toMatchObject({ stop: { reason: 'budget', capUsd: 0.05, spentUsd: 0.06 } });
    expect(runRow(run.runId)).toEqual({ status: 'cancelled', stopped_by: 'budget' });
    // Unknown or finished runs: nothing to check.
    expect(orch.checkBudget(run.runId)).toBe(false);
    expect(orch.checkBudget('nope')).toBe(false);
  });

  it('a person cancelling records no stop reason', async () => {
    const bot = bots.create({ name: 'Cancel', avatar: 'sky', budgetDaily: 5 });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const orch = make();
    const run = orch.send({ threadId, text: 'slow' });
    await new Promise((r) => setTimeout(r, 20));
    expect(orch.cancelThread(threadId)).toBe(true);
    expect(await run.done).toBe('cancelled');
    expect(terminal(run.runId)).not.toHaveProperty('stop');
    expect(runRow(run.runId)).toEqual({ status: 'cancelled', stopped_by: null });
  });

  it("an engine's own claim of a stop is dropped", async () => {
    const threadId = threads.create({ title: 'plain' }).id;
    const orch = make();
    const run = orch.send({ threadId, text: 'claims' });
    expect(await run.done).toBe('cancelled');
    expect(terminal(run.runId)).not.toHaveProperty('stop');
    expect(runRow(run.runId)).toEqual({ status: 'cancelled', stopped_by: null });
  });

  it('the check before a run adds well under 1 ms', () => {
    const bot = bots.create({ name: 'Fast', avatar: 'sky', budgetDaily: 100 });
    const budget = new BotBudget({ db });
    const rounds = 2000;
    const t0 = performance.now();
    for (let i = 0; i < rounds; i += 1) budget.check(bot.id);
    expect((performance.now() - t0) / rounds).toBeLessThan(1);
  });
});

describe('per-bot budget in rooms (P2-B2 + P2-B5)', () => {
  it("each routed member runs under its own bot's cap; a capped member stops alone, the next one still answers", async () => {
    const rooms = new RoomStore(db);
    const capped = bots.create({ name: 'Capped', avatar: 'sky', budgetDaily: 0.05 });
    const free = bots.create({ name: 'Free', avatar: 'oasis' });
    const threadId = threads.create({ title: 'room', roomId: rooms.create({ name: 'R', memberIds: [capped.id, free.id] }).id }).id;
    const orch = make({ roomFor: (id) => rooms.routing(id) });
    const runs = () => db.prepare('SELECT bot_id, status, stopped_by FROM run ORDER BY rowid').all();

    expect(await orch.send({ threadId, text: '@Capped @Free one' }).done).toBe('done');
    // The capped bot crosses its cap mid-run ($0.06): only its run stops; Free still answers.
    expect(await orch.send({ threadId, text: '@Capped @Free two' }).done).toBe('cancelled');
    expect(runs()).toEqual([
      { bot_id: capped.id, status: 'done', stopped_by: null },
      { bot_id: free.id, status: 'done', stopped_by: null },
      { bot_id: capped.id, status: 'cancelled', stopped_by: 'budget' },
      { bot_id: free.id, status: 'done', stopped_by: null },
    ]);

    // At its cap: a message routed to it is refused whole, nothing written.
    const before = count('message');
    expect(() => orch.send({ threadId, text: '@Free @Capped three' })).toThrow(BotBudgetReachedError);
    expect(() => orch.send({ threadId, text: 'untagged goes to the lead, Capped' })).toThrow(BotBudgetReachedError);
    expect(count('message')).toBe(before);
    // Other members are unaffected.
    expect(await orch.send({ threadId, text: '@Free four' }).done).toBe('done');
  });
});
