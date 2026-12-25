/**
 * P2-B7: hard spending caps keyed by a cap scope. A room's daily cap counts every foreground run
 * in the room's threads today (the ledger's local day), whichever member ran it. Checked before
 * the message (at the cap: refused, nothing written), before each member's run, and on each usage
 * update during a run (the per-bot budget's mechanism): a hit stops the run between steps with
 * stopped_by = 'cap' and the stop on its result, and the message's later members never run. A
 * routine scope (P5-B1) plugs in through the same SpendingCapSource; here a test-only one.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { RunEventPayload, RunPushEvent, SpendingCapFigures } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import { BotBudget, BotBudgetReachedError } from '../../src/ledger/bot-budget.js';
import {
  RoomCaps,
  SpendingCapReachedError,
  combineCaps,
  type SpendingCapSource,
} from '../../src/ledger/spending-caps.js';
import { UsageLedger } from '../../src/ledger/usage-ledger.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let rooms: RoomStore;
let ledger: UsageLedger;
let pushed: RunEventPayload[];

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  ledger = new UsageLedger({ db });
  pushed = [];
});
afterEach(() => {
  db.close();
});

const text = (t: string) => ({ kind: 'emit', event: { type: 'text_delta', text: t } }) as const;
const usage = (costUsd: number) =>
  ({ kind: 'emit', event: { type: 'usage', inputTokens: 10, outputTokens: 5, costUsd } }) as const;
const tool = (id: string) =>
  [
    { kind: 'emit', event: { type: 'tool_call', toolCallId: id, name: 'Read', input: { file_path: 'a.md' } } },
    { kind: 'tool_result', toolCallId: id, status: 'done' },
  ] as const;
const done = { kind: 'emit', event: { type: 'result', status: 'completed' } } as const;

/** Each run costs $0.03, reported mid-run: more steps follow the usage. */
const SCRIPTS: Record<string, FakeScript> = {
  plain: [text('first part. '), usage(0.03), text('second part.'), done],
  // A routine-like run: tool steps with usage after each.
  steps: [...tool('t1'), usage(0.02), ...tool('t2'), usage(0.02), ...tool('t3'), usage(0.02), text('all done'), done],
};

const make = (extra: Partial<OrchestratorOptions> = {}): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine: new FakeEngine({ scripts: SCRIPTS }),
    onEvent: (p) => pushed.push(p),
    threadConfigFor: (id) => bots.threadConfig(id),
    roomFor: (id) => rooms.routing(id),
    budget: new BotBudget({ db }),
    caps: new RoomCaps({ db }),
    onRunEnded: ({ runId }) => ledger.runChanged(runId),
    ...extra,
  });

const terminal = (runId: string): RunPushEvent | undefined =>
  pushed.map((p) => p.event).find((e) => e.runId === runId && (e.type === 'result' || e.type === 'error'));
const runs = () => db.prepare('SELECT id, bot_id, status, stopped_by FROM run ORDER BY rowid').all() as {
  id: string;
  bot_id: string;
  status: string;
  stopped_by: string | null;
}[];
const count = (table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

function team(cap: number | null, ...names: string[]): { roomId: string; threadId: string; ids: string[] } {
  const ids = names.map((name, i) => bots.create({ name, avatar: (['sky', 'oasis', 'rose'] as const)[i % 3] ?? 'sky' }).id);
  const roomId = rooms.create({ name: 'Team', memberIds: ids, capDaily: cap }).id;
  return { roomId, threadId: threads.create({ title: 'room', roomId }).id, ids };
}

describe('room cap (P2-B7)', () => {
  it("cap $0.05, $0.03 per run: the 1st bot answers, the 2nd bot's run is stopped mid-run with stopped_by = 'cap'", async () => {
    const { roomId, threadId, ids } = team(0.05, 'Alpha', 'Beta');
    const orch = make();
    const sent = orch.send({ threadId, text: '@Alpha @Beta go' });
    expect(await sent.done).toBe('cancelled');
    const [first, second] = runs();
    expect(first).toMatchObject({ bot_id: ids[0], status: 'done', stopped_by: null });
    expect(second).toMatchObject({ bot_id: ids[1], status: 'cancelled', stopped_by: 'cap' });
    expect(terminal(second?.id ?? '')).toEqual({
      type: 'result',
      runId: second?.id,
      seq: expect.any(Number),
      status: 'cancelled',
      stop: { reason: 'cap', scope: 'room', scopeId: roomId, capUsd: 0.05, spentUsd: 0.06 },
    });
    // Stopped between steps: the text after the usage never ran.
    expect(db.prepare("SELECT text FROM message WHERE run_id = ? AND role = 'assistant'").all(second?.id ?? '')).toEqual([
      { text: 'first part. ' },
    ]);
  });

  it("a cap hit refuses the message's later members", async () => {
    const { threadId, ids } = team(0.05, 'Alpha', 'Beta', 'Gamma');
    const orch = make();
    expect(await orch.send({ threadId, text: '@Alpha @Beta @Gamma go' }).done).toBe('cancelled');
    expect(runs().map((r) => [r.bot_id, r.stopped_by])).toEqual([
      [ids[0], null],
      [ids[1], 'cap'],
    ]);
  });

  it('a room at its cap refuses the next message before anything is written (ROOM_CAP_REACHED)', async () => {
    const { roomId, threadId } = team(0.05, 'Alpha', 'Beta');
    const orch = make();
    await orch.send({ threadId, text: '@Alpha @Beta go' }).done;
    // Another thread of the same room shares the cap.
    const other = threads.create({ title: 'other', roomId }).id;
    const before = { messages: count('message'), runs: count('run') };
    for (const id of [threadId, other]) {
      let refused: unknown;
      try {
        orch.send({ threadId: id, text: 'again' });
      } catch (error) {
        refused = error;
      }
      expect(refused).toBeInstanceOf(SpendingCapReachedError);
      expect((refused as SpendingCapReachedError).code).toBe('ROOM_CAP_REACHED');
      expect((refused as SpendingCapReachedError).figures).toEqual({
        scope: 'room',
        scopeId: roomId,
        capUsd: 0.05,
        spentUsd: 0.06,
      } satisfies SpendingCapFigures);
    }
    expect({ messages: count('message'), runs: count('run') }).toEqual(before);
    // Raising the cap lets the room run again at once.
    rooms.update(roomId, { capDaily: 1 });
    expect(await orch.send({ threadId, text: '@Alpha go' }).done).toBe('done');
  });

  it('a member is checked again at its turn: the room reached its cap meanwhile, so the later members never run', async () => {
    const { roomId, threadId, ids } = team(0.05, 'Alpha', 'Beta');
    const other = threads.create({ title: 'other', roomId }).id;
    let extra = true;
    const orch = make({
      onRunEnded: ({ runId }) => {
        // While Alpha answered, another thread of the room spent $0.02 (now $0.05 of $0.05).
        if (extra) {
          extra = false;
          const at = new Date().toISOString();
          db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('elsewhere', ?, 'fake', 'done', ?)").run(other, at);
          db.prepare(
            "INSERT INTO usage_event (id, run_id, engine, source, cost_usd, created_at) VALUES ('u-else', 'elsewhere', 'fake', 'result', 0.02, ?)",
          ).run(at);
        }
        ledger.runChanged(runId);
      },
    });
    expect(await orch.send({ threadId, text: '@Alpha @Beta go' }).done).toBe('cancelled');
    expect(runs().filter((r) => r.id !== 'elsewhere').map((r) => [r.bot_id, r.status, r.stopped_by])).toEqual([
      [ids[0], 'done', null],
    ]);
  });

  it('only foreground runs in the room count; other rooms, bot threads and background jobs do not', async () => {
    const { roomId, threadId } = team(0.05, 'Alpha');
    const elsewhere = team(null, 'Other');
    const loner = bots.create({ name: 'Loner', avatar: 'gold' }).id;
    const orch = make();
    // Spend elsewhere: another room, a bot thread, a background job.
    await orch.send({ threadId: elsewhere.threadId, text: 'go' }).done;
    await orch.send({ threadId: elsewhere.threadId, text: 'go' }).done;
    await orch.send({ threadId: threads.create({ title: 'b', botId: loner }).id, text: 'go' }).done;
    db.prepare(
      "INSERT INTO usage_event (id, engine, source, cost_usd, created_at, purpose) VALUES ('bg', 'claude', 'result', 5, ?, 'background')",
    ).run(new Date().toISOString());
    ledger.runChanged(null);
    expect(new RoomCaps({ db }).capsFor({ threadId, botId: null })).toEqual([
      { scope: 'room', scopeId: roomId, capUsd: 0.05, spentUsd: 0 },
    ]);
    expect(await orch.send({ threadId, text: 'go' }).done).toBe('done');
    expect(new RoomCaps({ db }).capsFor({ threadId, botId: null })[0]?.spentUsd).toBe(0.03);
  });

  it('a room with no cap, and threads outside rooms, are never stopped', async () => {
    const { threadId } = team(null, 'Alpha', 'Beta');
    const plain = threads.create({ title: 'plain' }).id;
    const orch = make();
    for (let i = 0; i < 3; i += 1) {
      expect(await orch.send({ threadId, text: '@Alpha @Beta go' }).done).toBe('done');
      expect(await orch.send({ threadId: plain, text: 'go' }).done).toBe('done');
    }
    expect(new RoomCaps({ db }).capsFor({ threadId, botId: null })).toEqual([]);
    expect(new RoomCaps({ db }).capsFor({ threadId: plain, botId: null })).toEqual([]);
  });

  it('OTel cost that lands mid-run (checkBudget) is checked against the room cap too', async () => {
    const { roomId, threadId, ids } = team(0.05, 'Alpha');
    const slow: FakeScript = [text('a'), ...Array.from({ length: 40 }, () => [{ kind: 'delay', ms: 10 } as const, text('.')]).flat(), done];
    const orch = make({ engine: new FakeEngine({ scripts: { plain: slow } }) });
    const run = orch.send({ threadId, text: 'go' });
    await new Promise((r) => setTimeout(r, 30));
    db.prepare(
      "INSERT INTO usage_event (id, run_id, bot_id, engine, source, cost_usd, created_at) VALUES ('o1', ?, ?, 'fake', 'otel', 0.07, ?)",
    ).run(run.runId, ids[0] ?? '', new Date().toISOString());
    expect(orch.checkBudget(run.runId)).toBe(true);
    expect(await run.done).toBe('cancelled');
    expect(terminal(run.runId)).toMatchObject({ stop: { reason: 'cap', scope: 'room', scopeId: roomId, spentUsd: 0.07 } });
    expect(runs()[0]?.stopped_by).toBe('cap');
  });
});

describe('room cap and per-bot budget together', () => {
  it('the room cap trips first: the stop names the room', async () => {
    const { roomId, threadId } = team(0.05, 'Alpha', 'Beta');
    const beta = bots.list().find((b) => b.name === 'Beta');
    bots.update(beta?.id ?? '', { budgetDaily: 0.1 });
    const orch = make();
    await orch.send({ threadId, text: '@Alpha @Beta go' }).done;
    expect(terminal(runs()[1]?.id ?? '')).toMatchObject({ stop: { reason: 'cap', scopeId: roomId } });
  });

  it('the bot budget trips first: the stop is the budget, and the next member still answers', async () => {
    const { threadId, ids } = team(0.5, 'Alpha', 'Beta');
    bots.update(ids[0] ?? '', { budgetDaily: 0.05 });
    const orch = make();
    await orch.send({ threadId, text: '@Alpha go' }).done;
    expect(await orch.send({ threadId, text: '@Alpha @Beta go' }).done).toBe('cancelled');
    expect(runs().map((r) => [r.bot_id, r.status, r.stopped_by])).toEqual([
      [ids[0], 'done', null],
      [ids[0], 'cancelled', 'budget'],
      [ids[1], 'done', null],
    ]);
  });

  it('both crossed by the same usage update: the bot budget is reported (checked first)', async () => {
    const { threadId, ids } = team(0.05, 'Alpha');
    bots.update(ids[0] ?? '', { budgetDaily: 0.05 });
    const orch = make();
    await orch.send({ threadId, text: 'go' }).done;
    const second = orch.send({ threadId, text: 'go' });
    // Room and bot both at $0.03 of $0.05: this run's $0.03 crosses both at once.
    await second.done;
    expect(terminal(second.runId)).toMatchObject({ stop: { reason: 'budget' } });
  });

  it('both already reached before the message: the room cap is reported (it refuses the whole room)', async () => {
    const { threadId, ids } = team(0.05, 'Alpha');
    bots.update(ids[0] ?? '', { budgetDaily: 0.05 });
    const orch = make();
    await orch.send({ threadId, text: 'go' }).done;
    await orch.send({ threadId, text: 'go' }).done;
    expect(() => orch.send({ threadId, text: 'go' })).toThrow(SpendingCapReachedError);
    rooms.update(rooms.list()[0]?.id ?? '', { capDaily: null });
    expect(() => orch.send({ threadId, text: 'go' })).toThrow(BotBudgetReachedError);
  });
});

describe('routine scope (hook for P5-B1)', () => {
  /** Test-only scope: one routine owns one thread, cap $0.05, $0.02 already spent today. */
  function routineCaps(threadId: string): SpendingCapSource {
    const run = new RoomCaps({ db });
    return {
      capsFor: (r) =>
        r.threadId === threadId ? [{ scope: 'routine', scopeId: 'routine-morning', capUsd: 0.05, spentUsd: 0.02 }] : [],
      runCostUsd: (runId) => run.runCostUsd(runId),
    };
  }

  it("a routine cap stops the run mid-run between tool steps, stopped_by = 'cap'", async () => {
    const bot = bots.create({ name: 'Morning', avatar: 'gold' }).id;
    const threadId = threads.create({ title: 'routine', botId: bot }).id;
    const orch = make({ caps: combineCaps(new RoomCaps({ db }), routineCaps(threadId)) });
    const run = orch.send({ threadId, text: 'steps' });
    expect(await run.done).toBe('cancelled');
    expect(terminal(run.runId)).toMatchObject({
      status: 'cancelled',
      stop: { reason: 'cap', scope: 'routine', scopeId: 'routine-morning', capUsd: 0.05, spentUsd: 0.06 },
    });
    expect(db.prepare('SELECT status, stopped_by FROM run WHERE id = ?').get(run.runId)).toEqual({
      status: 'cancelled',
      stopped_by: 'cap',
    });
    // Two steps ran (0.02 + 0.02 crossed the cap after the 2nd); the 3rd tool and the final text never did.
    const tools = pushed.map((p) => p.event).filter((e) => e.type === 'tool_call').map((e) => (e as { toolCallId: string }).toolCallId);
    expect(tools).toEqual(['t1', 't2']);
    expect(db.prepare("SELECT COUNT(*) AS n FROM message WHERE run_id = ? AND role = 'assistant'").get(run.runId)).toEqual({ n: 0 });
  });

  it('a routine at its cap refuses before the run (ROUTINE_CAP_REACHED)', () => {
    const threadId = threads.create({ title: 'routine' }).id;
    const full: SpendingCapSource = {
      capsFor: () => [{ scope: 'routine', scopeId: 'r1', capUsd: 1, spentUsd: 1 }],
      runCostUsd: () => 0,
    };
    const orch = make({ caps: full });
    expect(() => orch.send({ threadId, text: 'go' })).toThrow(SpendingCapReachedError);
    try {
      orch.send({ threadId, text: 'go' });
    } catch (error) {
      expect((error as SpendingCapReachedError).code).toBe('ROUTINE_CAP_REACHED');
    }
    expect(count('run')).toBe(0);
  });
});

describe('the hot-path check', () => {
  it('uses primary keys and indexes only', () => {
    const plans = new RoomCaps({ db }).queryPlans().join(' | ');
    expect(plans).not.toMatch(/SCAN/);
  });

  it('adds well under 1 ms, on a year of rollups', () => {
    const { threadId, roomId } = team(100, 'Alpha');
    const insert = db.prepare("INSERT INTO cap_spend_daily (day, scope, scope_id, runs, cost_usd) VALUES (?, 'room', ?, 1, 0.01)");
    for (let d = 0; d < 365; d += 1) {
      const day = new Date(2025, 0, 1 + d);
      for (let r = 0; r < 20; r += 1) {
        insert.run(
          `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`,
          r === 0 ? roomId : `room-${r}`,
        );
      }
    }
    const caps = new RoomCaps({ db });
    const rounds = 2000;
    const t0 = performance.now();
    for (let i = 0; i < rounds; i += 1) caps.capsFor({ threadId, botId: null });
    expect((performance.now() - t0) / rounds).toBeLessThan(1);
  });
});

/** The person's own subscription CLI (Claude Code): the run's engine id is `claude`. */
class SubscriptionEngine extends FakeEngine {
  engineIdFor(): string {
    return 'claude';
  }
}

describe('subscriptions (owner, 2026-12-19): no money cap or bot budget stops a plan run', () => {
  it('a room cap and a bot budget leave runs on a subscription alone; their cost counts toward neither', async () => {
    const { roomId, threadId, ids } = team(0.05, 'Alpha', 'Beta', 'Gamma');
    for (const id of ids) bots.update(id, { budgetDaily: 0.01 });
    const orch = make({ engine: new SubscriptionEngine({ scripts: SCRIPTS }) });
    expect(await orch.send({ threadId, text: '@Alpha @Beta @Gamma go' }).done).toBe('done');
    expect(runs().map((r) => [r.status, r.stopped_by])).toEqual([
      ['done', null],
      ['done', null],
      ['done', null],
    ]);
    // The next message is not refused either: plan runs never fill the room's money cap.
    expect(db.prepare("SELECT engine FROM run LIMIT 1").get()).toEqual({ engine: 'claude' });
    expect(new RoomCaps({ db }).capsFor({ threadId, botId: null })).toEqual([{ scope: 'room', scopeId: roomId, capUsd: 0.05, spentUsd: 0 }]);
    expect(new BotBudget({ db }).check(ids[0] ?? '')?.spentUsd).toBe(0);
    expect(await orch.send({ threadId, text: '@Alpha again' }).done).toBe('done');
  });

  it('the same room on any engine that is not a subscription is still held to its cap', async () => {
    const { threadId } = team(0.05, 'Alpha', 'Beta');
    const orch = make();
    expect(await orch.send({ threadId, text: '@Alpha @Beta go' }).done).toBe('cancelled');
    expect(() => orch.send({ threadId, text: '@Alpha again' })).toThrow(SpendingCapReachedError);
  });
});
