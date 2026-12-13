/**
 * P8-B2: main's side of the learning loop: the switch in settings.json (on by default), the
 * proposals as the renderer sees them, and keep / discard on the person's press only.
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LearnReview, MemoryStore, SkillStore, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
import { createDefaultHandlers, NotImplementedError } from '../src/handlers.js';
import { createLearnService, openLearnSettings } from '../src/learning.js';

const dirs: string[] = [];
const tempDir = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-learn-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date(2026, 11, 12, 15, 0, 0);
const ASK = 'Please draft the weekly marketing update. I like short bullet points with the numbers first, always.';
const ANSWER = 'Here is the weekly update with the numbers first and short bullets. '.repeat(3);
const OUT = JSON.stringify({
  memories: [{ about: 'person', text: 'Likes the numbers first.' }, { about: 'bot', text: 'Opens with a one-line summary.' }],
  skill: { name: 'weekly-update', description: 'Draft the weekly update.', steps: '1. Numbers.\n2. Bullets.' },
});

function setup() {
  const dataDir = tempDir();
  const db = openDatabase(':memory:');
  runMigrations(db);
  const threads = new ThreadStore(db);
  const memory = new MemoryStore(db, { now: () => NOW });
  const skillsRoot = path.join(dataDir, 'skills');
  mkdirSync(skillsRoot);
  const skills = new SkillStore({ root: skillsRoot, now: () => NOW });
  db.prepare("INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('b1', 'Writer', 'sky', 'claude', 'x', 'x')").run();
  const threadId = threads.create({ title: 'Update' }).id;
  db.prepare("INSERT INTO run (id, thread_id, bot_id, engine, status, started_at) VALUES ('r1', ?, 'b1', 'fake', 'done', ?)").run(
    threadId,
    NOW.toISOString(),
  );
  const msg = db.prepare('INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  msg.run('m1', threadId, null, 'user', ASK, new Date(NOW.getTime() - 1000).toISOString());
  msg.run('m2', threadId, 'r1', 'assistant', ANSWER, NOW.toISOString());
  const settings = openLearnSettings(dataDir);
  const review = new LearnReview({ db, memory, skills, enabled: () => settings.review(), now: () => NOW });
  const logs: unknown[] = [];
  const service = createLearnService({
    review,
    settings,
    botName: (id) => (id === 'b1' ? 'Writer' : null),
    skillExists: (name, botId) => skills.read(name, botId) !== null,
    factText: (id) => memory.get(id)?.text ?? null,
    log: (e) => logs.push(e),
  });
  const propose = () => {
    const plan = review.prepareReview({ threadId, runId: 'r1' });
    return plan === null ? 0 : review.applyReview(plan, OUT);
  };
  return { dataDir, db, memory, skills, settings, service, review, propose, logs, threadId };
}

describe('learning settings (P8-B2)', () => {
  it('reviews by default and keeps the switch across restarts', () => {
    const dir = tempDir();
    expect(openLearnSettings(dir).review()).toBe(true);
    openLearnSettings(dir).setReview(false);
    expect(openLearnSettings(dir).review()).toBe(false);
    const saved = JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>;
    expect(saved.learning).toEqual({ review: false });
  });
});

describe('learn service and handlers (P8-B2)', () => {
  it('without the service, learn.* answer not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['learn.list']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['learn.keep']({ id: 'x' })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('lists proposals with the bot by name and nothing applied until kept', async () => {
    const h = setup();
    expect(h.propose()).toBe(3);
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', learn: h.service });
    const state = await handlers['learn.list']({});
    expect(state.review).toBe(true);
    expect(state.proposals.map((p) => [p.kind, p.scope, p.botName, p.text])).toEqual([
      ['memory', 'user', 'Writer', 'Likes the numbers first.'],
      ['memory', 'bot', 'Writer', 'Opens with a one-line summary.'],
      ['skill', null, 'Writer', 'Draft the weekly update.'],
    ]);
    expect(state.proposals[2]).toMatchObject({ skillName: 'weekly-update', skillSteps: '1. Numbers.\n2. Bullets.', updatesSkill: false });
    expect(h.memory.list({ scope: 'user' })).toEqual([]);

    const [userFact, botFact, skill] = state.proposals;
    expect(await handlers['learn.keep']({ id: userFact?.id ?? '', text: 'Wants numbers first.' })).toEqual({ kept: true, problem: null });
    expect(h.memory.list({ scope: 'user' }).map((f) => f.text)).toEqual(['Wants numbers first.']);
    expect(await handlers['learn.discard']({ id: botFact?.id ?? '' })).toEqual({ discarded: true });
    expect(h.memory.list({ scope: 'bot', botId: 'b1' })).toEqual([]);
    expect(await handlers['learn.keep']({ id: skill?.id ?? '' })).toEqual({ kept: true, problem: null });
    expect(h.skills.read('weekly-update', 'b1')?.origin).toBe('learned');
    expect(await handlers['learn.keep']({ id: skill?.id ?? '' })).toEqual({ kept: false, problem: 'gone' });
    expect((await handlers['learn.list']({})).proposals).toEqual([]);
    // Logs carry codes only, never the text.
    expect(h.logs).toEqual([
      { event: 'learn-kept', kind: 'memory' },
      { event: 'learn-discarded' },
      { event: 'learn-kept', kind: 'skill' },
    ]);
  });

  it('marks a skill that would replace one already kept', () => {
    const h = setup();
    h.skills.save({ name: 'weekly-update', description: 'Old.', body: '1. Old.', botId: 'b1' });
    h.propose();
    expect(h.service.state().proposals.find((p) => p.kind === 'skill')?.updatesSkill).toBe(true);
  });

  it('turning the review off stops new proposals', async () => {
    const h = setup();
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', learn: h.service });
    expect((await handlers['learn.setReview']({ review: false })).review).toBe(false);
    expect(h.propose()).toBe(0);
    expect(h.service.state().proposals).toEqual([]);
  });

  it("shows a bot's memory-tool suggestion with what it changes and whether it came from outside content (P8-B1)", async () => {
    const h = setup();
    const old = h.memory.add({ scope: 'user', text: 'Works at Aramco', pinned: true });
    h.review.propose({ threadId: h.threadId, runId: 'r1', botId: 'b1', scope: 'user', action: 'replace', text: 'Works at SABIC', targetId: old.id, pinned: true, outside: true });
    const [p] = h.service.state().proposals;
    expect(p).toMatchObject({ action: 'replace', before: 'Works at Aramco', text: 'Works at SABIC', outside: true });
    expect(await h.service.keep(p?.id ?? '')).toEqual({ kept: true, problem: null });
    expect(h.memory.pinned({ scope: 'user' })).toMatchObject([{ text: 'Works at SABIC', outside: true }]);
  });

  it('lists the chat\'s tools again before a skill is kept, and a skill naming a tool gone since is dropped (P8-B3)', async () => {
    const dataDir = tempDir();
    const db = openDatabase(':memory:');
    runMigrations(db);
    const threadId = new ThreadStore(db).create({ title: 'Notes' }).id;
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r1', ?, 'fake', 'done', ?)").run(threadId, NOW.toISOString());
    const msg = db.prepare('INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    msg.run('m1', threadId, null, 'user', ASK, new Date(NOW.getTime() - 1000).toISOString());
    msg.run('m2', threadId, 'r1', 'assistant', ANSWER, NOW.toISOString());
    let offered: ReadonlySet<string> | null = new Set(['mcp__majarra__notion__search']);
    const skills = new SkillStore({ root: path.join(dataDir, 'skills'), now: () => NOW });
    const review = new LearnReview({ db, memory: new MemoryStore(db), skills, now: () => NOW, availableTools: () => offered });
    const refreshed: string[] = [];
    const service = createLearnService({
      review,
      settings: openLearnSettings(dataDir),
      botName: () => null,
      skillExists: () => false,
      refreshTools: (id) => {
        refreshed.push(id);
        offered = new Set();
        return Promise.resolve();
      },
    });
    const plan = review.prepareReview({ threadId, runId: 'r1' });
    if (plan === null) throw new Error('no plan');
    // The steps name a connected app's tool this chat was offered when the skill was proposed.
    const out = JSON.stringify({ memories: [], skill: { name: 'notes-digest', description: 'Digest the notes.', steps: '1. Search `notion__search` for this week.' } });
    expect(review.applyReview(plan, out)).toBe(1);
    const skill = service.state().proposals.find((p) => p.kind === 'skill');
    expect(skill).toBeDefined();
    expect(await service.keep(skill?.id ?? '')).toEqual({ kept: false, problem: 'replay' });
    expect(refreshed).toEqual([threadId]);
    expect(service.state().proposals.some((p) => p.kind === 'skill')).toBe(false);
    expect(skills.list(null)).toEqual([]);
  });
});
