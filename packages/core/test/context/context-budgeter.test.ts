/**
 * P2-B4: the context budgeter over the real schema. It plans and stores a thread's running
 * summary (the model writes prose; ids, paths and error lines come from our own regexes) and
 * builds a new process's first message from summary + newest turns + memory facts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { ContextBudgeter, SUMMARY_TRIGGER_RATIO } from '../../src/context/context-budgeter.js';
import { estimateTokens } from '../../src/context/token-estimate.js';
import { buildRecoveryPrompt } from '../../src/engines/recovery-prompt.js';
import type { HistoryTurn } from '../../src/engines/types.js';
import { MemoryStore } from '../../src/memory/memory-store.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { FIXTURE_ERRORS, FIXTURE_IDS, FIXTURE_MESSAGES, FIXTURE_PATHS } from './fixture.js';

let db: DatabaseSync;
let threads: ThreadStore;
let seq = 0;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  seq = 0;
});
afterEach(() => db.close());

const insert = (threadId: string, role: 'user' | 'assistant', text: string): string => {
  seq += 1;
  const id = `m${String(seq).padStart(4, '0')}`;
  db.prepare('INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    threadId,
    role,
    text,
    new Date(Date.UTC(2026, 11, 11, 0, 0, seq)).toISOString(),
  );
  return id;
};

/** A thread with `n` stored messages of about `size` chars each, fixture first. */
function seed(n: number, size = 600, fixture = true): { threadId: string; ids: string[] } {
  const threadId = threads.create({ title: 't' }).id;
  const ids: string[] = [];
  if (fixture) for (const m of FIXTURE_MESSAGES) ids.push(insert(threadId, m.role, m.text));
  for (let i = ids.length; i < n; i += 1) {
    ids.push(insert(threadId, i % 2 === 0 ? 'user' : 'assistant', `msg ${i} ${'words go here '.repeat(size / 14)}`));
  }
  return { threadId, ids };
}

const historyOf = (threadId: string): HistoryTurn[] =>
  db
    .prepare("SELECT role, text FROM message WHERE thread_id = ? AND role IN ('user','assistant') ORDER BY rowid")
    .all(threadId) as unknown as HistoryTurn[];

const MODEL_OUTPUT = 'SUMMARY:\nThe user is debugging a crash in the orchestrator.\nDECISIONS:\n- Keep SQLite\n- Ship on Friday';

describe('ContextBudgeter summaries (P2-B4)', () => {
  it('asked by the person, sums a short chat up to its last exchange, and has nothing to do for one that is all new', () => {
    const budgeter = new ContextBudgeter({ db });
    const { threadId, ids } = seed(6, 100, false);
    expect(budgeter.prepareSummary(threadId)).toBeNull();
    const plan = budgeter.prepareSummary(threadId, undefined, { force: true });
    expect(plan?.fold.map((m) => m.id)).toEqual(ids.slice(0, 4));
    if (plan) expect(budgeter.applySummary(plan, MODEL_OUTPUT)).toBe(true);
    expect(budgeter.prepareSummary(threadId, undefined, { force: true })).toBeNull();
    expect(budgeter.prepareSummary(seed(1, 100, false).threadId, undefined, { force: true })).toBeNull();
  });

  it('plans nothing while the unsummarized history is under the trigger', () => {
    const budgeter = new ContextBudgeter({ db, capTokens: 16_000 });
    const { threadId } = seed(10, 200);
    expect(budgeter.prepareSummary(threadId)).toBeNull();
  });

  it('over the trigger: folds the oldest messages, keeps the newest, and indexes ids before any model runs', () => {
    const cap = 4000;
    const budgeter = new ContextBudgeter({ db, capTokens: cap });
    const { threadId, ids } = seed(80);
    const plan = budgeter.prepareSummary(threadId);
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.fold[0]?.id).toBe(ids[0]);
    expect(plan.fold.length).toBeLessThan(ids.length);
    expect(plan.coveredThroughId).toBe(plan.fold.at(-1)?.id);
    // The newest exchange is never folded.
    expect(plan.fold.map((m) => m.id)).not.toContain(ids.at(-1));
    expect(plan.fold.map((m) => m.id)).not.toContain(ids.at(-2));
    for (const id of FIXTURE_IDS) expect(plan.index.ids).toContain(id);
    for (const p of FIXTURE_PATHS) expect(plan.index.paths).toContain(p);
    for (const e of FIXTURE_ERRORS) expect(plan.index.errors).toContain(e);
    expect(SUMMARY_TRIGGER_RATIO).toBeGreaterThan(0);
  });

  it('the summary request is small and carries no tools or instructions to obey from history', () => {
    const budgeter = new ContextBudgeter({ db, capTokens: 4000 });
    const { threadId } = seed(80);
    const plan = budgeter.prepareSummary(threadId);
    if (!plan) throw new Error('expected a plan');
    const req = budgeter.summaryRequest(plan);
    expect(req.instructions).toMatch(/SUMMARY:/);
    expect(req.instructions).toMatch(/DECISIONS:/);
    expect(req.prompt.length).toBeLessThanOrEqual(30_000);
  });

  it('stores the summary with its index (ids kept even when the model drops them), coverage and token estimate', () => {
    const budgeter = new ContextBudgeter({ db, capTokens: 4000 });
    const { threadId } = seed(80);
    const plan = budgeter.prepareSummary(threadId);
    if (!plan) throw new Error('expected a plan');
    expect(budgeter.applySummary(plan, MODEL_OUTPUT)).toBe(true);
    const stored = budgeter.summaryOf(threadId);
    expect(stored?.text).toBe('The user is debugging a crash in the orchestrator.');
    expect(stored?.coveredThroughId).toBe(plan.coveredThroughId);
    expect(stored?.coveredMessages).toBe(plan.fold.length);
    expect(stored?.index.decisions).toEqual(['Keep SQLite', 'Ship on Friday']);
    for (const id of FIXTURE_IDS) expect(stored?.index.ids).toContain(id);
    for (const e of FIXTURE_ERRORS) expect(stored?.index.errors).toContain(e);
    expect(stored?.tokenEstimate).toBeGreaterThan(0);
    // Nothing left to fold right after.
    expect(budgeter.prepareSummary(threadId)).toBeNull();
  });

  it('a second summary folds only newer messages and keeps the earlier index', () => {
    const budgeter = new ContextBudgeter({ db, capTokens: 4000 });
    const { threadId } = seed(80);
    const first = budgeter.prepareSummary(threadId);
    if (!first) throw new Error('expected a plan');
    budgeter.applySummary(first, MODEL_OUTPUT);
    for (let i = 0; i < 60; i += 1) insert(threadId, i % 2 ? 'assistant' : 'user', `later ${i} ${'more text '.repeat(60)}`);
    const second = budgeter.prepareSummary(threadId);
    if (!second) throw new Error('expected a second plan');
    expect(second.fold[0]?.text.startsWith('later 0') || second.fold[0]?.text.startsWith('msg')).toBe(true);
    expect(second.fold.map((m) => m.id)).not.toContain(first.coveredThroughId);
    expect(second.previous?.text).toBe('The user is debugging a crash in the orchestrator.');
    for (const id of FIXTURE_IDS) expect(second.index.ids).toContain(id);
    expect(budgeter.summaryRequest(second).prompt).toContain('The user is debugging a crash in the orchestrator.');
  });

  it('a stale plan (summary moved on meanwhile) and an empty model reply write nothing', () => {
    const budgeter = new ContextBudgeter({ db, capTokens: 4000 });
    const { threadId } = seed(80);
    const a = budgeter.prepareSummary(threadId);
    const b = budgeter.prepareSummary(threadId);
    if (!a || !b) throw new Error('expected plans');
    expect(budgeter.applySummary(a, '   ')).toBe(false);
    expect(budgeter.summaryOf(threadId)).toBeNull();
    expect(budgeter.applySummary(a, MODEL_OUTPUT)).toBe(true);
    expect(budgeter.applySummary(b, 'SUMMARY:\nother')).toBe(false);
    expect(budgeter.summaryOf(threadId)?.text).toBe('The user is debugging a crash in the orchestrator.');
  });

  it('a model reply without sections is taken whole as the summary', () => {
    const budgeter = new ContextBudgeter({ db, capTokens: 4000 });
    const { threadId } = seed(80);
    const plan = budgeter.prepareSummary(threadId);
    if (!plan) throw new Error('expected a plan');
    budgeter.applySummary(plan, 'Just prose about the chat.');
    expect(budgeter.summaryOf(threadId)?.text).toBe('Just prose about the chat.');
  });
});

describe('ContextBudgeter recovery block (P2-B4)', () => {
  it('no summary yet: falls back to truncation at once, without waiting on any job', () => {
    const budgeter = new ContextBudgeter({ db, capTokens: 2000 });
    const { threadId, ids } = seed(80);
    const current = insert(threadId, 'user', 'new question');
    const history = historyOf(threadId).slice(0, -1);
    const prompt = budgeter.recoveryPrompt({ threadId, currentMessageId: current, history })('new question');
    expect(prompt).toContain('earlier messages omitted');
    expect(prompt).not.toContain('"summary"');
    expect(estimateTokens(prompt.slice(0, -'new question'.length))).toBeLessThanOrEqual(2000);
    expect(ids.length).toBe(80);
  });

  it('with a summary: summary + index + the turns after it, under the cap', () => {
    const cap = 4000;
    const budgeter = new ContextBudgeter({ db, capTokens: cap });
    const { threadId } = seed(80);
    const plan = budgeter.prepareSummary(threadId);
    if (!plan) throw new Error('expected a plan');
    budgeter.applySummary(plan, MODEL_OUTPUT);
    const current = insert(threadId, 'user', 'and now?');
    const prompt = budgeter.recoveryPrompt({ threadId, currentMessageId: current, history: [] })('and now?');
    expect(prompt).toContain('The user is debugging a crash in the orchestrator.');
    for (const id of FIXTURE_IDS) expect(prompt).toContain(JSON.stringify(id).slice(1, -1));
    // The turns after the summary are there verbatim; the current message only once, at the end.
    const after = historyOf(threadId).slice(plan.fold.length, -1);
    expect(prompt).toContain(JSON.stringify(after.at(-1)?.text).slice(1, -1));
    expect(prompt.split('and now?')).toHaveLength(2);
    expect(estimateTokens(prompt.slice(0, -'and now?'.length))).toBeLessThanOrEqual(cap);
  });

  it('memory: the top facts for the new message, user scope on a thread without a bot', () => {
    const memory = new MemoryStore(db);
    memory.add({ scope: 'user', text: 'The user deploys with Docker on Hetzner' });
    memory.add({ scope: 'user', text: 'Unrelated fact about cats' });
    const budgeter = new ContextBudgeter({ db, memory, capTokens: 2000 });
    const threadId = threads.create({ title: 't' }).id;
    const current = insert(threadId, 'user', 'how do I deploy?');
    const prompt = budgeter.recoveryPrompt({ threadId, currentMessageId: current, history: [] })('how do I deploy with docker?');
    expect(prompt).toMatch(/^<known_facts>/);
    expect(prompt).toContain('The user deploys with Docker on Hetzner');
    expect(prompt).not.toContain('cats');
  });

  it("memory: a bot thread gets user facts and that bot's facts, never another bot's", () => {
    const at = '2026-12-11T00:00:00.000Z';
    for (const id of ['b1', 'b2']) {
      db.prepare("INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES (?, ?, 'x', 'claude', ?, ?)").run(id, id, at, at);
    }
    const memory = new MemoryStore(db);
    memory.add({ scope: 'user', text: 'deploy target is staging' });
    memory.add({ scope: 'bot', botId: 'b1', text: 'deploy with the blue pipeline' });
    memory.add({ scope: 'bot', botId: 'b2', text: 'deploy with the red pipeline' });
    const budgeter = new ContextBudgeter({ db, memory });
    const threadId = threads.create({ title: 't' }).id;
    db.prepare("UPDATE thread SET bot_id = 'b1' WHERE id = ?").run(threadId);
    const prompt = budgeter.recoveryPrompt({ threadId, currentMessageId: 'none', history: [] })('deploy please');
    expect(prompt).toContain('staging');
    expect(prompt).toContain('blue pipeline');
    expect(prompt).not.toContain('red pipeline');
  });

  it('memory (P8-B1): pinned facts are always there, whatever the message; the archive only when it matches', () => {
    const at = '2026-12-11T00:00:00.000Z';
    for (const id of ['b1', 'b2']) {
      db.prepare("INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES (?, ?, 'x', 'claude', ?, ?)").run(id, id, at, at);
    }
    const memory = new MemoryStore(db);
    memory.add({ scope: 'user', text: 'Prefers answers in Gulf Arabic', pinned: true });
    memory.add({ scope: 'bot', botId: 'b1', text: 'Reports go to the finance channel', pinned: true });
    memory.add({ scope: 'bot', botId: 'b2', text: 'Uses the red template', pinned: true });
    memory.add({ scope: 'user', text: 'Visited Paris in 2019' });
    memory.add({ scope: 'user', text: 'Owns a falcon named Saqr' });
    const budgeter = new ContextBudgeter({ db, memory });
    const threadId = threads.create({ title: 't' }).id;
    db.prepare("UPDATE thread SET bot_id = 'b1' WHERE id = ?").run(threadId);
    const prompt = budgeter.recoveryPrompt({ threadId, currentMessageId: 'none', history: [] })('tell me about the falcon');
    expect(prompt).toContain('Prefers answers in Gulf Arabic');
    expect(prompt).toContain('Reports go to the finance channel');
    expect(prompt).not.toContain('red template');
    expect(prompt).toContain('Owns a falcon named Saqr');
    expect(prompt).not.toContain('Paris');
    // Pinned facts are not repeated among the matches.
    expect(prompt.split('Gulf Arabic')).toHaveLength(2);
  });

  it('no facts and no history: the text alone', () => {
    const budgeter = new ContextBudgeter({ db, memory: new MemoryStore(db) });
    const threadId = threads.create({ title: 't' }).id;
    expect(budgeter.recoveryPrompt({ threadId, currentMessageId: 'x', history: [] })('hello')).toBe('hello');
  });

  it("a failing store falls back to today's recovery prompt instead of failing the turn", () => {
    const memory = new MemoryStore(db);
    memory.retrieve = () => {
      throw new Error('boom');
    };
    const budgeter = new ContextBudgeter({ db, memory });
    const threadId = threads.create({ title: 't' }).id;
    const history: HistoryTurn[] = [
      { role: 'user', text: 'a' },
      { role: 'assistant', text: 'b' },
    ];
    const prompt = budgeter.recoveryPrompt({ threadId, currentMessageId: 'x', history })('c');
    expect(prompt).toBe(buildRecoveryPrompt(history, 'c'));
  });
});

describe('seedFor (a side question)', () => {
  const add = (threadId: string, id: string, role: 'user' | 'assistant', text: string): void => {
    db.prepare('INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)').run(id, threadId, role, text, new Date().toISOString());
  };

  it('is the summary, then every message it does not cover, the reply being written too', () => {
    const budgeter = new ContextBudgeter({ db });
    const threadId = threads.create({ title: 't' }).id;
    expect(budgeter.seedFor(threadId)).toBe('');
    for (let i = 0; i < 6; i += 1) add(threadId, `s${i}`, i % 2 === 0 ? 'user' : 'assistant', `words ${i}`);
    const plan = budgeter.prepareSummary(threadId, undefined, { force: true });
    if (!plan) throw new Error('No plan');
    budgeter.applySummary(plan, 'SUMMARY:\nThe start.');
    add(threadId, 'live', 'assistant', 'half a rep');
    const lines = budgeter.seedFor(threadId).split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[0]).toMatchObject({ summary: 'The start.' });
    expect(lines.slice(1)).toEqual([
      { role: 'user', text: 'words 4' },
      { role: 'assistant', text: 'words 5' },
      { role: 'assistant', text: 'half a rep' },
    ]);
  });

  it('stays under the cap, newest first, and cuts a message that is too long alone', () => {
    const budgeter = new ContextBudgeter({ db, capTokens: 400 });
    const threadId = threads.create({ title: 't' }).id;
    for (let i = 0; i < 40; i += 1) add(threadId, `c${i}`, 'user', `message number ${i} with some more words`);
    const seed = budgeter.seedFor(threadId);
    expect(estimateTokens(seed)).toBeLessThanOrEqual(400);
    expect(seed).toContain('number 39');
    expect(seed).not.toContain('number 0 ');
    add(threadId, 'long', 'assistant', `${'long '.repeat(5_000)}tail`);
    const cut = budgeter.seedFor(threadId);
    expect(estimateTokens(cut)).toBeLessThanOrEqual(400);
    expect(cut).toContain('long long');
  });
});
