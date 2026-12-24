/** P2-B1: bot CRUD in the local database. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { BOT_ABOUT_MAX, BOT_AVATARS, MAX_BOTS } from '@majarra/shared';
import { BotStore, BotStoreError, ThreadStore, botInstructions, openDatabase, readFallbacks, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let bots: BotStore;
let clock: number;
let ids: number;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  clock = Date.parse('2026-12-11T08:00:00.000Z');
  ids = 0;
  bots = new BotStore(db, {
    now: () => new Date((clock += 1000)),
    newId: () => `00000000-0000-4000-8000-${String((ids += 1)).padStart(12, '0')}`,
  });
});
afterEach(() => db.close());

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return error instanceof BotStoreError ? error.code : `not a BotStoreError: ${String(error)}`;
  }
  return undefined;
};

describe('BotStore.create', () => {
  it('stores a bot with defaults for what was left out', () => {
    const bot = bots.create({ name: '  الباحث ', avatar: 'oasis' });
    expect(bot).toEqual({
      id: '00000000-0000-4000-8000-000000000001',
      name: 'الباحث',
      avatar: 'oasis',
      rolePrompt: '',
      description: '',
      engine: 'claude',
      model: null,
      fallbacks: [],
      lightModel: null,
      skipFullPlan: false,
      approvalLevel: 'ask_risky',
      budgetDaily: null,
      tone: null,
      createdAt: '2026-12-11T08:00:01.000Z',
      updatedAt: '2026-12-11T08:00:01.000Z',
    });
    expect(bots.get(bot.id)).toEqual(bot);
    expect(bots.list()).toEqual([bot]);
  });

  it('keeps every field it is given', () => {
    const bot = bots.create({
      name: 'Computer operator',
      avatar: 'rose',
      rolePrompt: 'You operate the computer.',
      engine: 'claude',
      model: 'sonnet',
      approvalLevel: 'ask_always',
      budgetDaily: 1.5,
      tone: 'brief',
    });
    expect(bots.get(bot.id)).toMatchObject({
      rolePrompt: 'You operate the computer.',
      model: 'sonnet',
      approvalLevel: 'ask_always',
      budgetDaily: 1.5,
      tone: 'brief',
    });
  });

  it('stores each of the eight planets, one per bot of a full sky', () => {
    for (const avatar of BOT_AVATARS) bots.create({ name: avatar, avatar });
    expect(bots.list().map((b) => b.avatar).sort()).toEqual([...BOT_AVATARS].sort());
    expect(bots.list()).toHaveLength(MAX_BOTS);
  });

  it('validates with the shared zod schema, writing nothing on a bad bot', () => {
    expect(codeOf(() => bots.create({ name: '', avatar: 'sky' }))).toBe('BOT_INVALID');
    expect(codeOf(() => bots.create({ name: 'x'.repeat(41), avatar: 'sky' }))).toBe('BOT_INVALID');
    expect(codeOf(() => bots.create({ name: 'x', avatar: 'moon' as 'sky' }))).toBe('BOT_INVALID');
    expect(codeOf(() => bots.create({ name: 'x', avatar: 'sky', model: '--bare' }))).toBe('BOT_INVALID');
    expect(codeOf(() => bots.create({ name: 'x', avatar: 'sky', budgetDaily: -1 }))).toBe('BOT_INVALID');
    expect(codeOf(() => bots.create({ name: 'x', avatar: 'sky', rolePrompt: 'r'.repeat(4001) }))).toBe('BOT_INVALID');
    expect(bots.list()).toEqual([]);
  });

  it(`rejects bot ${MAX_BOTS + 1} with BOT_LIMIT`, () => {
    for (let i = 0; i < MAX_BOTS; i += 1) bots.create({ name: `bot ${i}`, avatar: 'sky' });
    expect(codeOf(() => bots.create({ name: 'one too many', avatar: 'gold' }))).toBe('BOT_LIMIT');
    expect(bots.list()).toHaveLength(MAX_BOTS);
  });

  it('names are unique ignoring case and surrounding spaces', () => {
    bots.create({ name: 'General', avatar: 'sky' });
    expect(codeOf(() => bots.create({ name: 'general', avatar: 'oasis' }))).toBe('BOT_NAME_TAKEN');
    expect(codeOf(() => bots.create({ name: ' GENERAL ', avatar: 'oasis' }))).toBe('BOT_NAME_TAKEN');
    bots.create({ name: 'الباحث', avatar: 'oasis' });
    expect(codeOf(() => bots.create({ name: 'الباحث', avatar: 'rose' }))).toBe('BOT_NAME_TAKEN');
    // Same letters in another Unicode form are the same name.
    bots.create({ name: 'Café', avatar: 'rose' });
    expect(codeOf(() => bots.create({ name: 'Café', avatar: 'gold' }))).toBe('BOT_NAME_TAKEN');
  });
});

describe('BotStore.update', () => {
  it('changes only the given fields and stamps updatedAt', () => {
    const bot = bots.create({ name: 'General', avatar: 'sky', rolePrompt: 'old', budgetDaily: 2 });
    const updated = bots.update(bot.id, { rolePrompt: 'new', budgetDaily: null, name: ' Generalist ' });
    expect(updated).toEqual({
      ...bot,
      name: 'Generalist',
      rolePrompt: 'new',
      budgetDaily: null,
      updatedAt: '2026-12-11T08:00:02.000Z',
    });
    expect(bots.get(bot.id)).toEqual(updated);
  });

  it('keeps names unique, but a bot may keep or recase its own name', () => {
    const a = bots.create({ name: 'Alpha', avatar: 'sky' });
    bots.create({ name: 'Beta', avatar: 'oasis' });
    expect(codeOf(() => bots.update(a.id, { name: 'beta' }))).toBe('BOT_NAME_TAKEN');
    expect(bots.update(a.id, { name: 'ALPHA' }).name).toBe('ALPHA');
  });

  it('unknown or archived bot: BOT_NOT_FOUND; invalid patch: BOT_INVALID', () => {
    expect(codeOf(() => bots.update('00000000-0000-4000-8000-00000000ffff', { rolePrompt: 'x' }))).toBe('BOT_NOT_FOUND');
    const bot = bots.create({ name: 'x', avatar: 'sky' });
    expect(codeOf(() => bots.update(bot.id, {}))).toBe('BOT_INVALID');
    expect(codeOf(() => bots.update(bot.id, { approvalLevel: 'yolo' as 'ask_risky' }))).toBe('BOT_INVALID');
  });
});

describe('BotStore.delete', () => {
  it('removes a bot without history', () => {
    const bot = bots.create({ name: 'x', avatar: 'sky' });
    expect(bots.delete(bot.id)).toEqual({ archived: false });
    expect(bots.get(bot.id)).toBeNull();
    expect(db.prepare('SELECT COUNT(*) AS n FROM bot').get()).toEqual({ n: 0 });
  });

  it('archives a bot with threads or runs, keeping its history, and frees its name and slot', () => {
    const bot = bots.create({ name: 'Researcher', avatar: 'oasis' });
    const threads = new ThreadStore(db);
    const thread = threads.create({ title: 't', botId: bot.id });
    db.prepare(
      "INSERT INTO run (id, thread_id, bot_id, engine, status, started_at) VALUES ('r1', ?, ?, 'claude', 'done', 'x')",
    ).run(thread.id, bot.id);
    db.prepare(
      "INSERT INTO message (id, thread_id, run_id, bot_id, role, text, created_at) VALUES ('m1', ?, 'r1', ?, 'assistant', 'hi', 'x')",
    ).run(thread.id, bot.id);

    expect(bots.delete(bot.id)).toEqual({ archived: true });
    expect(bots.get(bot.id)).toBeNull();
    expect(bots.list()).toEqual([]);
    // History stays tied to the bot.
    expect(db.prepare('SELECT bot_id FROM run').get()).toEqual({ bot_id: bot.id });
    expect(db.prepare('SELECT bot_id FROM message').get()).toEqual({ bot_id: bot.id });
    expect(threads.get(thread.id)).toMatchObject({ botId: bot.id, messages: [{ text: 'hi' }] });
    // Its name and its slot are free again.
    bots.create({ name: 'researcher', avatar: 'oasis' });
    for (let i = 1; i < MAX_BOTS; i += 1) bots.create({ name: `b${i}`, avatar: 'sky' });
    expect(bots.list()).toHaveLength(MAX_BOTS);
    // Deleting again: it is gone.
    expect(codeOf(() => bots.delete(bot.id))).toBe('BOT_NOT_FOUND');
  });

  it('archiving takes the bot out of its rooms and pauses its jobs', () => {
    const bot = bots.create({ name: 'x', avatar: 'sky' });
    new ThreadStore(db).create({ title: 't', botId: bot.id });
    db.prepare("INSERT INTO room (id, name, created_at) VALUES ('room1', 'r', 'x')").run();
    db.prepare("INSERT INTO room_member (room_id, bot_id) VALUES ('room1', ?)").run(bot.id);
    db.prepare(
      "INSERT INTO job (id, bot_id, schedule, instructions, enabled, created_at, updated_at) VALUES ('j1', ?, 'daily', 'x', 1, 'x', 'x')",
    ).run(bot.id);
    expect(bots.delete(bot.id)).toEqual({ archived: true });
    expect(db.prepare('SELECT COUNT(*) AS n FROM room_member').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT enabled FROM job').get()).toEqual({ enabled: 0 });
  });
});

describe('BotStore engines (D26, P3-B9)', () => {
  it('a bot may run on Copilot or Codex; an unknown engine is refused', () => {
    const copilot = bots.create({ name: 'c', avatar: 'sky', engine: 'copilot', model: 'gpt-5' });
    expect(copilot.engine).toBe('copilot');
    expect(new ThreadStore(db).create({ title: 't', botId: copilot.id }) && bots.get(copilot.id)?.engine).toBe('copilot');
    expect(codeOf(() => bots.create({ name: 'x', avatar: 'sky', engine: 'qwen' as 'claude' }))).toBe('BOT_INVALID');
    expect(bots.update(copilot.id, { engine: 'codex' }).engine).toBe('codex');
    expect(bots.update(copilot.id, { engine: 'claude' }).engine).toBe('claude');
  });
});

describe('BotStore backups (P3-B7)', () => {
  it('keeps backups in order, refuses one the bot repeats or an engine it may not use, and gives them to its threads', () => {
    const bot = bots.create({
      name: 'b',
      avatar: 'sky',
      model: 'sonnet',
      fallbacks: [
        { engine: 'openai', model: 'gpt-5-mini' },
        { engine: 'ollama', model: null },
      ],
    });
    expect(bots.get(bot.id)?.fallbacks).toEqual([
      { engine: 'openai', model: 'gpt-5-mini' },
      { engine: 'ollama', model: null },
    ]);
    const thread = new ThreadStore(db).create({ title: 't', botId: bot.id });
    expect(bots.threadConfig(thread.id)?.fallbacks).toEqual(bots.get(bot.id)?.fallbacks);

    expect(codeOf(() => bots.update(bot.id, { fallbacks: [{ engine: 'claude', model: 'sonnet' }] }))).toBe('BOT_INVALID');
    expect(codeOf(() => bots.update(bot.id, { fallbacks: [{ engine: 'qwen' as 'claude', model: null }] }))).toBe('BOT_INVALID');
    // The bot moving onto a backup's engine and model is refused too, until that backup goes.
    expect(codeOf(() => bots.update(bot.id, { engine: 'ollama', model: null }))).toBe('BOT_INVALID');
    expect(bots.update(bot.id, { fallbacks: [] }).fallbacks).toEqual([]);
    expect(bots.threadConfig(thread.id)).not.toHaveProperty('fallbacks');
  });

  it('a stored list that no longer reads, or none at all, is no backups', () => {
    expect(readFallbacks('[{"engine":"gone","model":null}]')).toEqual([]);
    expect(readFallbacks('not json')).toEqual([]);
    expect(readFallbacks(null)).toEqual([]);
    expect(readFallbacks('[]')).toEqual([]);
  });
});

describe('BotStore plan spread (P3-B12)', () => {
  it('keeps "use a backup at once when the plan is out of room", off by default, and gives it to its threads', () => {
    const bot = bots.create({ name: 'p', avatar: 'sky', fallbacks: [{ engine: 'codex', model: null }], skipFullPlan: true });
    expect(bots.get(bot.id)?.skipFullPlan).toBe(true);
    const thread = new ThreadStore(db).create({ title: 't', botId: bot.id });
    expect(bots.threadConfig(thread.id)?.skipFullPlan).toBe(true);
    expect(bots.update(bot.id, { skipFullPlan: false }).skipFullPlan).toBe(false);
    expect(bots.threadConfig(thread.id)).not.toHaveProperty('skipFullPlan');
    expect(bots.create({ name: 'n', avatar: 'sky' }).skipFullPlan).toBe(false);
  });
});

describe('BotStore light model (P3-B7, P9-B8)', () => {
  it('keeps a light model on an API engine and gives it to its threads', () => {
    const bot = bots.create({ name: 'l', avatar: 'sky', engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5-mini' });
    expect(bots.get(bot.id)?.lightModel).toBe('gpt-5-mini');
    const thread = new ThreadStore(db).create({ title: 't', botId: bot.id });
    expect(bots.threadConfig(thread.id)?.lightModel).toBe('gpt-5-mini');
    expect(bots.update(bot.id, { lightModel: null }).lightModel).toBeNull();
    expect(bots.threadConfig(thread.id)).not.toHaveProperty('lightModel');
    expect(bots.create({ name: 'n', avatar: 'sky' }).lightModel).toBeNull();
  });

  it('refuses a light model on a subscription CLI or the same as the bot model', () => {
    expect(codeOf(() => bots.create({ name: 'c', avatar: 'sky', lightModel: 'haiku' }))).toBe('BOT_INVALID');
    expect(codeOf(() => bots.create({ name: 'x', avatar: 'sky', engine: 'codex', lightModel: 'gpt-5-mini' }))).toBe('BOT_INVALID');
    expect(codeOf(() => bots.create({ name: 's', avatar: 'sky', engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5' }))).toBe('BOT_INVALID');
    const bot = bots.create({ name: 'o', avatar: 'sky', engine: 'openai', model: 'gpt-5' });
    expect(codeOf(() => bots.update(bot.id, { lightModel: 'gpt-5' }))).toBe('BOT_INVALID');
    expect(codeOf(() => bots.update(bot.id, { engine: 'claude', lightModel: 'haiku' }))).toBe('BOT_INVALID');
  });

  it('a move to a subscription CLI drops the light model; a move between API engines keeps it', () => {
    const bot = bots.create({ name: 'm', avatar: 'sky', engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5-mini' });
    expect(bots.update(bot.id, { engine: 'openrouter', model: 'openai/gpt-5' }).lightModel).toBe('gpt-5-mini');
    expect(bots.update(bot.id, { engine: 'claude', model: null }).lightModel).toBeNull();
    expect(bots.get(bot.id)?.lightModel).toBeNull();
  });
});

describe('BotStore.threadConfig', () => {
  it("gives a bot thread its bot's role prompt, model and approval level", () => {
    const bot = bots.create({ name: 'x', avatar: 'sky', rolePrompt: 'Be brief.', model: 'haiku', approvalLevel: 'ask_always' });
    const threads = new ThreadStore(db);
    const thread = threads.create({ title: 't', botId: bot.id });
    expect(bots.threadConfig(thread.id)).toEqual({
      botId: bot.id,
      instructions: 'Be brief.',
      model: 'haiku',
      engine: 'claude',
      approvalLevel: 'ask_always',
    });
  });

  it('leaves out an empty role prompt and a default model', () => {
    const bot = bots.create({ name: 'x', avatar: 'sky' });
    const thread = new ThreadStore(db).create({ title: 't', botId: bot.id });
    expect(bots.threadConfig(thread.id)).toEqual({ botId: bot.id, engine: 'claude', approvalLevel: 'ask_risky' });
  });

  it('none for a plain thread, an unknown thread, or a thread whose bot was archived', () => {
    const threads = new ThreadStore(db);
    expect(bots.threadConfig(threads.create({ title: 'plain' }).id)).toBeUndefined();
    expect(bots.threadConfig('nope')).toBeUndefined();
    const bot = bots.create({ name: 'x', avatar: 'sky', rolePrompt: 'r' });
    const thread = threads.create({ title: 't', botId: bot.id });
    bots.delete(bot.id);
    expect(bots.threadConfig(thread.id)).toBeUndefined();
  });
});

describe('ThreadStore with bots', () => {
  it('a thread may belong to a live bot; its summary says which', () => {
    const threads = new ThreadStore(db);
    const bot = bots.create({ name: 'x', avatar: 'sky' });
    const thread = threads.create({ title: 't', botId: bot.id });
    expect(thread.botId).toBe(bot.id);
    expect(threads.list()[0]?.botId).toBe(bot.id);
    const plain = threads.create({ title: 'p' });
    expect(plain).not.toHaveProperty('botId');
  });

  it('refuses an unknown or archived bot, writing nothing', () => {
    const threads = new ThreadStore(db);
    expect(() => threads.create({ title: 't', botId: '00000000-0000-4000-8000-00000000ffff' })).toThrow(BotStoreError);
    const bot = bots.create({ name: 'x', avatar: 'sky' });
    threads.create({ title: 'keep', botId: bot.id });
    bots.delete(bot.id);
    expect(() => threads.create({ title: 't', botId: bot.id })).toThrow(BotStoreError);
    expect(threads.list().map((t) => t.title)).toEqual(['keep']);
  });
});

describe('a bot describes itself (P12-B12)', () => {
  it('stores a description apart from the role prompt, trimmed, and changes it alone', () => {
    const bot = bots.create({ name: 'Researcher', avatar: 'sky', rolePrompt: 'Cite sources.', description: '  I look things up.  ' });
    expect(bot).toMatchObject({ rolePrompt: 'Cite sources.', description: 'I look things up.' });
    expect(bots.get(bot.id)?.description).toBe('I look things up.');
    const updated = bots.update(bot.id, { description: 'I research and cite.' });
    expect(updated).toMatchObject({ rolePrompt: 'Cite sources.', description: 'I research and cite.' });
    expect(bots.list()[0]?.description).toBe('I research and cite.');
    expect(codeOf(() => bots.update(bot.id, { description: 'x'.repeat(BOT_ABOUT_MAX + 1) }))).toBe('BOT_INVALID');
  });

  it('answers "who are you" from it: the description joins the role in the instructions', () => {
    const bot = bots.create({ name: 'R', avatar: 'sky', rolePrompt: 'Cite sources.', description: 'I look things up.' });
    const thread = new ThreadStore(db).create({ title: 't', botId: bot.id });
    const instructions = bots.threadConfig(thread.id)?.instructions ?? '';
    expect(instructions.startsWith('Cite sources.\n\n')).toBe(true);
    expect(instructions).toContain('"I look things up."');
    expect(instructions).toContain('When someone asks who you are or what you do, answer from this description');
  });

  it('a description alone still gives instructions; neither gives none', () => {
    expect(botInstructions('', 'I plan trips.')).toMatch(/^About you, .*"I plan trips\."/);
    expect(botInstructions('Be brief.', '   ')).toBe('Be brief.');
    expect(botInstructions('', '')).toBeUndefined();
  });

  it('existing bots get an empty description from the migration', () => {
    const cols = db.prepare('PRAGMA table_info(bot)').all() as { name: string; dflt_value: string | null }[];
    expect(cols.find((c) => c.name === 'description')?.dflt_value).toBe("''");
  });
});
