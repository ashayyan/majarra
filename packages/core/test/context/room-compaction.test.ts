/**
 * P2-B2 + ADR 0002 rooms: per-member compaction. Each room member has its own running summary
 * (thread_summary.scope_key = its bot id) over its own view of the room, with speaker labels.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { BackgroundQueue, type BackgroundScheduler } from '../../src/background/background-queue.js';
import { ContextBudgeter } from '../../src/context/context-budgeter.js';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { RoomConversation } from '../../src/rooms/room-view.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threadId: string;
let a: string;
let b: string;
let seq = 0;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  const bots = new BotStore(db);
  a = bots.create({ name: 'Researcher', avatar: 'oasis' }).id;
  b = bots.create({ name: 'الكاتب', avatar: 'sky' }).id;
  const roomId = new RoomStore(db).create({ name: 'R', memberIds: [a, b] }).id;
  threadId = new ThreadStore(db).create({ title: 't', roomId }).id;
  seq = 0;
});
afterEach(() => db.close());

const insert = (role: 'user' | 'assistant', text: string, botId: string | null = null): string => {
  seq += 1;
  const id = `m${String(seq).padStart(4, '0')}`;
  db.prepare('INSERT INTO message (id, thread_id, bot_id, role, text, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    threadId,
    botId,
    role,
    text,
    new Date(Date.UTC(2026, 11, 11, 0, 0, seq)).toISOString(),
  );
  return id;
};

/** A long room conversation: the person, then each member in turn. */
function seed(rounds: number): string[] {
  const ids: string[] = [];
  for (let i = 0; i < rounds; i += 1) {
    ids.push(insert('user', `question ${i} ${'words go here '.repeat(40)}`));
    ids.push(insert('assistant', `researcher answer ${i} ${'found it here '.repeat(40)}`, a));
    ids.push(insert('assistant', `writer answer ${i} ${'wrote it here '.repeat(40)}`, b));
  }
  return ids;
}

describe('RoomConversation (member view)', () => {
  it("labels other members' replies with their names, never the member's own or the person's", () => {
    insert('user', 'hi');
    insert('assistant', 'from A', a);
    insert('assistant', 'from B', b);
    const view = new RoomConversation(db);
    expect(view.memberMessages(threadId, a, null).map((m) => [m.role, m.speaker, m.text])).toEqual([
      ['user', undefined, 'hi'],
      ['assistant', undefined, 'from A'],
      ['assistant', 'الكاتب', 'from B'],
    ]);
    expect(view.memberMessages(threadId, b, 'm0001').map((m) => m.speaker)).toEqual(['Researcher', undefined]);
  });
});

describe('ContextBudgeter per-member compaction (P2-B2)', () => {
  it("plans and stores one summary per member under its bot id, over that member's labelled view", () => {
    seed(12);
    const budgeter = new ContextBudgeter({ db, capTokens: 4_000 });
    const plan = budgeter.prepareSummary(threadId, a);
    if (!plan) throw new Error('expected a plan');
    expect(plan.scopeKey).toBe(a);
    const request = budgeter.summaryRequest(plan);
    expect(request.prompt).toContain('"speaker":"الكاتب"');
    expect(request.prompt).not.toContain('"speaker":"Researcher"');
    expect(budgeter.applySummary(plan, 'SUMMARY:\nResearcher view.')).toBe(true);

    expect(budgeter.summaryOf(threadId, a)?.text).toBe('Researcher view.');
    expect(budgeter.summaryOf(threadId, b)).toBeNull();
    expect(budgeter.summaryOf(threadId)).toBeNull();
    expect(db.prepare('SELECT scope_key FROM thread_summary').all()).toEqual([{ scope_key: a }]);

    const planB = budgeter.prepareSummary(threadId, b);
    if (!planB) throw new Error('expected a plan');
    expect(planB.scopeKey).toBe(b);
    expect(budgeter.applySummary(planB, 'SUMMARY:\nWriter view.')).toBe(true);
    expect(budgeter.summaryOf(threadId, b)?.text).toBe('Writer view.');
  });

  it("a member's new process starts from its own summary and the turns after it", () => {
    const ids = seed(12);
    const budgeter = new ContextBudgeter({ db, capTokens: 4_000 });
    const plan = budgeter.prepareSummary(threadId, a);
    if (!plan) throw new Error('expected a plan');
    budgeter.applySummary(plan, 'SUMMARY:\nResearcher view.');
    const current = insert('user', '@Researcher and now?');
    const build = budgeter.recoveryPrompt({ threadId, currentMessageId: current, history: [], botId: a });
    const prompt = build('@Researcher and now?');
    expect(prompt).toContain('Researcher view.');
    expect(prompt).toContain('"speaker":"الكاتب"');
    expect(prompt).toContain(`writer answer 11`);
    expect(prompt).not.toContain(`question 0 `);
    expect(prompt.split('@Researcher and now?')).toHaveLength(2);
    expect(ids.length).toBe(36);

    // The other member has no summary yet: its block is the history it was handed.
    const other = budgeter.recoveryPrompt({
      threadId,
      currentMessageId: current,
      history: [{ role: 'user', text: 'only this' }],
      botId: b,
    })('hi');
    expect(other).not.toContain('Researcher view.');
    expect(other).toContain('only this');
  });
});

describe('summary jobs per member (P2-B2)', () => {
  it("a room member's completed run asks for that member's summary; a plain run for the thread's", async () => {
    const asked: [string, string | undefined][] = [];
    const queue = new BackgroundQueue({
      db,
      engine: new FakeEngine(),
      summaries: {
        prepareSummary: (id, botId) => {
          asked.push([id, botId]);
          return null;
        },
        summaryRequest: () => ({ prompt: '', instructions: '' }),
        applySummary: () => false,
      },
    });
    const completed: Parameters<BackgroundScheduler['runCompleted']>[0][] = [];
    const background: BackgroundScheduler = {
      foreground: () => () => undefined,
      runCompleted: (info) => {
        completed.push(info);
        queue.runCompleted(info);
      },
      closeAll: () => queue.closeAll(),
      stopAll: () => queue.stopAll(),
    };
    const rooms = new RoomStore(db);
    const orch = new Orchestrator({
      db,
      threads: new ThreadStore(db),
      engine: new FakeEngine(),
      onEvent: () => undefined,
      background,
      roomFor: (id) => rooms.routing(id),
    });
    await orch.send({ threadId, text: '@الكاتب @Researcher hi' }).done;
    const plain = new ThreadStore(db).create({ title: 'p' }).id;
    await orch.send({ threadId: plain, text: 'hi' }).done;
    expect(completed.map((c) => c.botId)).toEqual([b, a, undefined]);
    expect(asked).toEqual([
      [threadId, b],
      [threadId, a],
      [plain, undefined],
    ]);
    await queue.closeAll();
  });
});
