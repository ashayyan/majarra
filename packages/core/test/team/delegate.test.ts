/**
 * P8-B5: the `delegate` tool. Up to 3 helpers at once, each in a child chat with the same bot,
 * one budget for all of them, a structured result. Through the real orchestrator and store.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { MIGRATIONS, migrateDown } from '../../src/store/migrations.js';
import { DELEGATE_TASKS_MAX, DelegateError, Delegator, helperTitle, readBudget, readTasks } from '../../src/team/delegate.js';
import { DelegateTools, withDelegateTools } from '../../src/team/delegate-tools.js';
import { ChatFamily } from '../../src/team/family.js';

const text = (t: string) => ({ kind: 'emit', event: { type: 'text_delta', text: t } }) as const;
const usage = (costUsd: number) => ({ kind: 'emit', event: { type: 'usage', inputTokens: 10, outputTokens: 5, costUsd } }) as const;
const done = { kind: 'emit', event: { type: 'result', status: 'completed' } } as const;
const delay = (ms: number) => ({ kind: 'delay', ms }) as const;
const part = (answer: string, cost: number, ms = 30): FakeScript => [delay(ms), text(answer), usage(cost), done];
const slow = (cost: number): FakeScript => [usage(cost), text('working'), ...Array.from({ length: 200 }, () => [delay(10), text('.')]).flat(), done];

const SCRIPTS: Record<string, FakeScript> = {
  'part a': part('answer a', 0.02),
  'part b': part('answer b', 0.02),
  'part c': part('answer c', 0.02),
  'part d': part('answer d', 0.02),
  'part e': part('answer e', 0.02),
  'slow one': slow(0.03),
  'slow two': slow(0.03),
  'slow free': slow(0),
};

/** Counts how many runs are in flight at once. */
class Counting implements EngineAdapter {
  readonly id = 'fake';
  live = 0;
  most = 0;
  readonly prompts: string[] = [];
  constructor(readonly inner: EngineAdapter) {}
  detect = () => this.inner.detect();
  send = (...args: Parameters<EngineAdapter['send']>) => this.inner.send(...args);
  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.prompts.push(request.prompt);
    this.live++;
    this.most = Math.max(this.most, this.live);
    try {
      yield* this.inner.start(request, signal);
    } finally {
      this.live--;
    }
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let engine: Counting;
let orchestrator: Orchestrator;
let delegator: Delegator;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  engine = new Counting(new FakeEngine({ scripts: SCRIPTS }));
  orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined, threadConfigFor: (id) => bots.threadConfig(id) });
  delegator = new Delegator({ db, threads, orchestrator, pollMs: 5 });
});
afterEach(() => db.close());

const tasks = (...names: string[]) => names.map((n) => ({ title: `Title ${n}`, prompt: `part ${n}` }));
const rows = () =>
  db.prepare('SELECT title, status, run_id IS NOT NULL AS started FROM delegate_task ORDER BY created_at, rowid').all() as {
    title: string;
    status: string;
    started: number;
  }[];

describe('delegate (P8-B5)', () => {
  it('three parts run at the same time with the asking bot, and each answer comes back', async () => {
    const bot = bots.create({ name: 'Builder', avatar: 'sky' });
    const parent = threads.create({ title: 'Launch', botId: bot.id }).id;
    const result = await delegator.run({ threadId: parent, tasks: tasks('a', 'b', 'c'), budgetUsd: 1 });

    const family = new ChatFamily(db);
    expect(engine.most).toBe(3);
    expect(result.tasks.map((t) => [t.title, t.status, t.reply, t.costUsd])).toEqual([
      ['Title a', 'done', 'answer a', 0.02],
      ['Title b', 'done', 'answer b', 0.02],
      ['Title c', 'done', 'answer c', 0.02],
    ]);
    expect(result.spentUsd).toBe(0.06);
    expect(result.budgetUsd).toBe(1);
    // Each helper is a chat of its own with the same bot, so the same role, tools and rules.
    for (const t of result.tasks) {
      expect(t.threadId).not.toBeNull();
      const child = threads.list().find((x) => x.id === t.threadId);
      expect(child?.botId).toBe(bot.id);
      expect(child?.title).toBe(helperTitle(t.title, 'Launch'));
      expect(family.helperDepth(t.threadId ?? '')).toBe(1);
    }
    expect(rows().map((r) => r.status)).toEqual(['done', 'done', 'done']);
    expect(family.helperDepth(parent)).toBe(0);
  });

  it('never runs more than three at once', async () => {
    const parent = threads.create({ title: 'Many' }).id;
    const result = await delegator.run({ threadId: parent, tasks: tasks('a', 'b', 'c', 'd', 'e'), budgetUsd: 1 });
    expect(engine.most).toBe(3);
    expect(result.tasks.every((t) => t.status === 'done')).toBe(true);
  });

  it('the shared budget stops the fourth part', async () => {
    const parent = threads.create({ title: 'Capped' }).id;
    const result = await delegator.run({ threadId: parent, tasks: tasks('a', 'b', 'c', 'd'), budgetUsd: 0.05 });
    expect(result.tasks.slice(0, 3).map((t) => t.status)).toEqual(['done', 'done', 'done']);
    // The fourth may start as soon as one helper is free, and is stopped once the others' costs land.
    expect(result.tasks[3]).toMatchObject({ title: 'Title d', status: 'budget', costUsd: 0 });
    expect(result.tasks[3]?.reply).toMatch(/budget/);
    expect(result.spentUsd).toBe(0.06);
  });

  it('a part never starts once the helpers together reached the budget', async () => {
    const one = new Delegator({ db, threads, orchestrator, pollMs: 5, maxParallel: 1 });
    const parent = threads.create({ title: 'In turn' }).id;
    const result = await one.run({ threadId: parent, tasks: tasks('a', 'b', 'c', 'd'), budgetUsd: 0.05 });
    expect(engine.most).toBe(1);
    expect(result.tasks.map((t) => t.status)).toEqual(['done', 'done', 'done', 'budget']);
    expect(result.tasks[3]).toMatchObject({ threadId: null, costUsd: 0 });
    expect(result.tasks[3]?.reply).toMatch(/Not started/);
    expect(engine.prompts).not.toContain('part d');
    expect(rows()).toHaveLength(3);
  });

  it('when the helpers reach the budget mid-run, every running one is stopped', async () => {
    const parent = threads.create({ title: 'Slow' }).id;
    const started = Date.now();
    const result = await delegator.run({
      threadId: parent,
      tasks: [
        { title: 'One', prompt: 'slow one' },
        { title: 'Two', prompt: 'slow two' },
      ],
      budgetUsd: 0.05,
    });
    expect(result.tasks.map((t) => t.status)).toEqual(['budget', 'budget']);
    expect(result.spentUsd).toBe(0.06);
    // 200 steps of 10 ms would take 2 s; the stop comes long before.
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(rows().map((r) => r.status)).toEqual(['budget', 'budget']);
  });

  it('cancelling the call stops every helper', async () => {
    const parent = threads.create({ title: 'Stop' }).id;
    const controller = new AbortController();
    const running = delegator.run({
      threadId: parent,
      tasks: [
        { title: 'One', prompt: 'slow free' },
        { title: 'Two', prompt: 'slow free' },
        { title: 'Three', prompt: 'slow free' },
        { title: 'Four', prompt: 'slow free' },
      ],
      budgetUsd: 1,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 50);
    const result = await running;
    expect(result.tasks.map((t) => t.status)).toEqual(['cancelled', 'cancelled', 'cancelled', 'cancelled']);
    expect(result.tasks[3]?.threadId).toBeNull();
  });

  it('a plain chat keeps its own mode and model for its helpers', async () => {
    const parent = threads.create({ title: 'Plain', mode: 'ask_always', model: 'claude-haiku-4-5' }).id;
    const result = await delegator.run({ threadId: parent, tasks: tasks('a'), budgetUsd: 1 });
    expect(threads.choice(result.tasks[0]?.threadId ?? '')).toEqual({ mode: 'ask_always', model: 'claude-haiku-4-5' });
  });

  it("a helper may split its part once more, but a helper's helper cannot; nor can a room; bad parts and budgets are refused", async () => {
    const parent = threads.create({ title: 'Top' }).id;
    const result = await delegator.run({ threadId: parent, tasks: tasks('a'), budgetUsd: 1 });
    const helper = result.tasks[0]?.threadId ?? '';
    expect(delegator.depth(parent)).toBe(0);
    expect(delegator.depth(helper)).toBe(1);
    const second = await delegator.run({ threadId: helper, tasks: tasks('b'), budgetUsd: 1 });
    expect(second.tasks[0]?.status).toBe('done');
    const grandchild = second.tasks[0]?.threadId ?? '';
    expect(delegator.depth(grandchild)).toBe(2);
    await expect(delegator.run({ threadId: grandchild, tasks: tasks('c'), budgetUsd: 1 })).rejects.toMatchObject({ code: 'NESTED' });

    const bot = bots.create({ name: 'Lead', avatar: 'sky' });
    const room = new RoomStore(db).create({ name: 'Team', memberIds: [bot.id] });
    const roomThread = threads.create({ title: 'Room chat', roomId: room.id }).id;
    await expect(delegator.run({ threadId: roomThread, tasks: tasks('a'), budgetUsd: 1 })).rejects.toMatchObject({ code: 'IN_ROOM' });
    await expect(delegator.run({ threadId: 'missing', tasks: tasks('a'), budgetUsd: 1 })).rejects.toMatchObject({ code: 'NO_THREAD' });

    expect(() => readTasks([])).toThrow(DelegateError);
    expect(() => readTasks(Array.from({ length: DELEGATE_TASKS_MAX + 1 }, () => ({ title: 't', prompt: 'p' })))).toThrow(DelegateError);
    expect(() => readTasks([{ title: ' ', prompt: 'p' }])).toThrow(DelegateError);
    expect(() => readTasks([{ title: 'a\nb', prompt: 'p' }])).toThrow(DelegateError);
    expect(() => readTasks([{ title: 't', prompt: 'x'.repeat(4_001) }])).toThrow(DelegateError);
    expect(readTasks([{ title: ' t ', prompt: ' p ' }])).toEqual([{ title: 't', prompt: 'p' }]);
    for (const bad of [0, -1, 21, Number.NaN, '1']) expect(() => readBudget(bad)).toThrow(DelegateError);
    expect(readBudget(0.5)).toBe(0.5);
    expect(readBudget(undefined)).toBeNull();
    expect(() => readTasks([{ title: 't', prompt: 'p', bot: 'a\nb' }])).toThrow(DelegateError);
    expect(readTasks([{ title: 't', prompt: 'p', bot: ' Researcher ' }])).toEqual([{ title: 't', prompt: 'p', bot: 'Researcher' }]);
  });

  it('the thread list names the parent of each helper chat, and nothing else', async () => {
    const parent = threads.create({ title: 'Top' }).id;
    const result = await delegator.run({ threadId: parent, tasks: tasks('a', 'b'), budgetUsd: 1 });
    const list = threads.list();
    for (const t of result.tasks) expect(list.find((x) => x.id === t.threadId)?.parentThreadId).toBe(parent);
    expect(list.find((x) => x.id === parent)).not.toHaveProperty('parentThreadId');
    expect(list).toHaveLength(3);
  });

  it('each part remembers the run that asked, so a job can find its helpers (P11-B11)', async () => {
    const parent = threads.create({ title: 'Top' }).id;
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('asking', ?, 'fake', 'running', ?)").run(parent, new Date().toISOString());
    await delegator.run({ threadId: parent, tasks: tasks('a', 'b'), budgetUsd: 1 });
    const asked = db.prepare('SELECT parent_run_id AS id FROM delegate_task ORDER BY created_at, rowid').all() as { id: string | null }[];
    expect(asked).toEqual([{ id: 'asking' }, { id: 'asking' }]);
    // With no turn running on the chat, the part belongs to no run.
    db.prepare("UPDATE run SET status = 'done', ended_at = ? WHERE id = 'asking'").run(new Date().toISOString());
    await delegator.run({ threadId: parent, tasks: tasks('c'), budgetUsd: 1 });
    expect((db.prepare("SELECT parent_run_id AS id FROM delegate_task WHERE title = 'Title c'").get() as { id: string | null }).id).toBeNull();
  });

  it('a helper title fits a thread title', () => {
    expect(helperTitle('Research', 'Launch')).toBe('Research (for Launch)');
    const long = helperTitle('R'.repeat(80), 'L'.repeat(300));
    expect(long.length).toBe(200);
    expect(long.endsWith('…)')).toBe(true);
  });

  it('the migration goes down and up', () => {
    migrateDown(db, 24);
    expect(MIGRATIONS.some((m) => m.version === 25 && m.name === 'delegate-task')).toBe(true);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'delegate_task'").get()).toBeUndefined();
    runMigrations(db);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'delegate_task'").get()).toBeDefined();
  });
});

describe('helpers without the fixed cap (agents, 2026-12-19)', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Part ${String(i + 1)}`, prompt: 'part a' }));

  it('one call hands out as many parts as the chat allows (16 by default), 3 at a time', async () => {
    const parent = threads.create({ title: 'Eight things' }).id;
    expect(delegator.limits(parent)).toEqual({ perTask: 16, parallel: 3 });
    const result = await delegator.run({ threadId: parent, tasks: many(16) });
    expect(result.tasks).toHaveLength(16);
    expect(result.tasks.every((t) => t.status === 'done')).toBe(true);
    expect(engine.most).toBe(3);
    // No budget given: none is kept, and the spend is still reported.
    expect(result.budgetUsd).toBeNull();
    expect(result.spentUsd).toBe(0.32);
    await expect(delegator.run({ threadId: parent, tasks: many(17) })).rejects.toMatchObject({ code: 'TOO_MANY', limit: 16 });
  });

  it("the chat's own limits: more parts per call and more at once, up to 50 and 8", async () => {
    const parent = threads.create({ title: 'Big job' }).id;
    expect(delegator.setLimits(parent, { perTask: 20, parallel: 5 })).toEqual({ perTask: 20, parallel: 5 });
    const result = await delegator.run({ threadId: parent, tasks: many(20) });
    expect(result.tasks.every((t) => t.status === 'done')).toBe(true);
    expect(engine.most).toBe(5);
    // A helper's own call keeps its top chat's limits.
    const helper = result.tasks[0]?.threadId ?? '';
    expect(delegator.limits(helper)).toEqual({ perTask: 20, parallel: 5 });
    expect(() => delegator.setLimits(helper, { perTask: 2, parallel: 1 })).toThrow(DelegateError);
    // Out of range is read as the default; null goes back to the defaults.
    expect(delegator.setLimits(parent, { perTask: 99, parallel: 0 })).toEqual({ perTask: 16, parallel: 3 });
    expect(delegator.setLimits(parent, null)).toEqual({ perTask: 16, parallel: 3 });
    expect(DELEGATE_TASKS_MAX).toBe(50);
  });

  it("a budget covers the helpers' own helpers too", async () => {
    const parent = threads.create({ title: 'Nested spend' }).id;
    // While the first part runs, its helper splits its part: that helper's own helper spends $0.05.
    const splitting = {
      send: (input: Parameters<Orchestrator['send']>[0]) => {
        const run = orchestrator.send(input);
        if (input.text === 'part a') {
          const child = threads.create({ title: 'Half (helper)' }).id;
          const at = new Date().toISOString();
          db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('nested-run', ?, 'fake', 'done', ?)").run(child, at);
          db.prepare(
            "INSERT INTO usage_event (id, run_id, engine, source, input_tokens, output_tokens, cost_usd, created_at) VALUES ('nested-use', 'nested-run', 'fake', 'result', 1, 1, 0.05, ?)",
          ).run(at);
          db.prepare(
            "INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, run_id, title, status, created_at, updated_at) VALUES ('nested', ?, ?, 'nested-run', 'Half', 'done', ?, ?)",
          ).run(input.threadId, child, at, at);
        }
        return run;
      },
      cancelThread: (id: string) => orchestrator.cancelThread(id),
      whileBusy: (id: string) => orchestrator.whileBusy(id),
    };
    const one = new Delegator({ db, threads, orchestrator: splitting, pollMs: 5, maxParallel: 1 });
    const result = await one.run({ threadId: parent, tasks: tasks('a', 'b'), budgetUsd: 0.05 });
    // The nested spend alone reaches the budget: the first part is stopped and the second never starts.
    expect(result.tasks.map((t) => t.status)).toEqual(['budget', 'budget']);
    expect(result.tasks[1]?.threadId).toBeNull();
    expect(result.spentUsd).toBeGreaterThanOrEqual(0.05);
  });

  it('a part can name another bot, which starts at the lower of the two levels', async () => {
    const withBots = new Delegator({ db, threads, orchestrator, bots, pollMs: 5 });
    const lead = bots.create({ name: 'Lead', avatar: 'sky', approvalLevel: 'just_do_it' });
    const researcher = bots.create({ name: 'Researcher', avatar: 'sky', approvalLevel: 'just_do_it' });
    const parent = threads.create({ title: 'Mixed', botId: lead.id, mode: 'ask_always' }).id;
    const result = await withBots.run({
      threadId: parent,
      tasks: [
        { title: 'Mine', prompt: 'part a' },
        { title: 'Theirs', prompt: 'part b', bot: 'researcher' },
      ],
    });
    const [mine, theirs] = result.tasks;
    expect(threads.list().find((t) => t.id === mine?.threadId)?.botId).toBe(lead.id);
    expect(threads.list().find((t) => t.id === theirs?.threadId)?.botId).toBe(researcher.id);
    // Never more access than the chat that asked.
    expect(threads.choice(theirs?.threadId ?? '')?.mode).toBe('ask_always');
    expect(withBots.botNames(parent)).toEqual(['Researcher']);
    await expect(withBots.run({ threadId: parent, tasks: [{ title: 'x', prompt: 'part a', bot: 'Nobody' }] })).rejects.toMatchObject({ code: 'NO_BOT' });
    // Without the bot list, naming a bot is refused rather than ignored.
    await expect(delegator.run({ threadId: parent, tasks: [{ title: 'x', prompt: 'part a', bot: 'Researcher' }] })).rejects.toMatchObject({ code: 'NO_BOT' });
  });

  it("the tool's schema and description follow the chat's limits", async () => {
    const tools = new DelegateTools({ delegator });
    const parent = threads.create({ title: 'Top' }).id;
    delegator.setLimits(parent, { perTask: 30, parallel: 4 });
    const [tool] = await tools.list({ threadId: parent });
    expect(tool?.description).toMatch(/up to 30 parts in one call, 4 at once/);
    expect(tool?.description).toMatch(/may split its own part once more/);
    const schema = tool?.inputSchema as { required: string[]; properties: { tasks: { maxItems: number } } };
    expect(schema.properties.tasks.maxItems).toBe(30);
    expect(schema.required).toEqual(['tasks']);
    const call = await tools.call('team__delegate', { tasks: many(31) }, new AbortController().signal, { threadId: parent });
    expect(call).toMatchObject({ isError: true, text: expect.stringMatching(/at most 30 parts/) });
  });
});

describe('the delegate tool on the bridge (P8-B5)', () => {
  it('is listed on a chat that may delegate and nowhere else', async () => {
    const tools = new DelegateTools({ delegator });
    const bot = bots.create({ name: 'Lead', avatar: 'sky' });
    const parent = threads.create({ title: 'Top', botId: bot.id }).id;
    expect((await tools.list({ threadId: parent })).map((t) => t.name)).toEqual(['team__delegate']);
    expect(await tools.list()).toEqual([]);
    expect(await tools.list({ threadId: 'missing' })).toEqual([]);

    const result = await delegator.run({ threadId: parent, tasks: tasks('a'), budgetUsd: 1 });
    const helper = result.tasks[0]?.threadId ?? '';
    // A helper may split its part once; its own helper may not.
    const [own] = await tools.list({ threadId: helper });
    expect(own?.description).toMatch(/cannot split their parts again/);
    const nested = await delegator.run({ threadId: helper, tasks: tasks('b'), budgetUsd: 1 });
    expect(await tools.list({ threadId: nested.tasks[0]?.threadId ?? '' })).toEqual([]);

    const room = new RoomStore(db).create({ name: 'Team', memberIds: [bot.id] });
    expect(await tools.list({ threadId: threads.create({ title: 'r', roomId: room.id }).id })).toEqual([]);

    expect(tools.hints('mcp__majarra__team__delegate')).toEqual({ hints: { readOnly: false }, trusted: true });
    expect(tools.hints('mcp__other__team__delegate')).toBeUndefined();
  });

  it('returns each part as structured data, and refuses bad calls in words for the bot', async () => {
    const tools = new DelegateTools({ delegator });
    const parent = threads.create({ title: 'Top' }).id;
    const ac = new AbortController();
    const ok = await tools.call('team__delegate', { tasks: tasks('a', 'b'), budgetUsd: 1 }, ac.signal, { threadId: parent });
    expect(ok.isError).toBe(false);
    const body = JSON.parse(ok.text.slice(ok.text.indexOf('{'))) as { spentUsd: number; parts: { title: string; status: string; answer: string }[] };
    expect(body.spentUsd).toBe(0.04);
    expect(body.parts.map((p) => [p.title, p.status, p.answer])).toEqual([
      ['Title a', 'done', 'answer a'],
      ['Title b', 'done', 'answer b'],
    ]);

    const helper = (db.prepare('SELECT child_thread_id AS id FROM delegate_task LIMIT 1').get() as { id: string }).id;
    await tools.call('team__delegate', { tasks: tasks('c') }, ac.signal, { threadId: helper });
    const grandchild = (db.prepare('SELECT child_thread_id AS id FROM delegate_task WHERE parent_thread_id = ?').get(helper) as { id: string }).id;
    const nested = await tools.call('team__delegate', { tasks: tasks('a'), budgetUsd: 1 }, ac.signal, { threadId: grandchild });
    expect(nested).toMatchObject({ isError: true, text: expect.stringMatching(/helper's helper cannot/) });
    expect(await tools.call('team__delegate', { tasks: [], budgetUsd: 1 }, ac.signal, { threadId: parent })).toMatchObject({ isError: true });
    expect(await tools.call('team__delegate', { tasks: tasks('a'), budgetUsd: 100 }, ac.signal, { threadId: parent })).toMatchObject({ isError: true });
    expect(await tools.call('team__delegate', { tasks: tasks('a'), budgetUsd: 1 }, ac.signal)).toMatchObject({ isError: true });
    expect(await tools.call('team__other', {}, ac.signal, { threadId: parent })).toMatchObject({ isError: true });
  });

  it('sits beside the other served tools, and a failing list below still offers it', async () => {
    const tools = new DelegateTools({ delegator });
    const parent = threads.create({ title: 'Top' }).id;
    const rest = {
      list: () => Promise.reject(new Error('down')),
      call: () => Promise.resolve({ text: 'theirs', isError: false }),
    };
    const served = withDelegateTools(rest, tools);
    expect((await served.list({ threadId: parent })).map((t) => t.name)).toEqual(['team__delegate']);
    expect(await served.call('figma__look', {}, new AbortController().signal, { threadId: parent })).toEqual({ text: 'theirs', isError: false });
  });
});
