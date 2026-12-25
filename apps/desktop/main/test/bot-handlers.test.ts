/** P2-B1: bot.* handlers, and thread.create with a bot. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { BOT_AVATARS, MAX_BOTS, type Bot, type EngineEvent } from '@majarra/shared';
import {
  BotStore,
  FakeEngine,
  Orchestrator,
  ThreadStore,
  openDatabase,
  runMigrations,
  type EngineRunRequest,
} from '@majarra/core';
import { BotRuleError, NotFoundError, NotImplementedError, createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

const UNKNOWN = '00000000-0000-4000-8000-00000000ffff';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
});
afterEach(() => db.close());

describe('bot.* without a bot store', () => {
  it('are not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads });
    await expect(handlers['bot.list']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['bot.create']({ name: 'x', avatar: 'sky' })).rejects.toBeInstanceOf(NotImplementedError);
  });
});

describe('bot.* (P2-B1)', () => {
  it('create, list, get, update and delete', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, bots });
    const created = await handlers['bot.create']({ name: 'Researcher', avatar: 'oasis', rolePrompt: 'Research.' });
    expect(created).toMatchObject({ name: 'Researcher', avatar: 'oasis', rolePrompt: 'Research.', engine: 'claude' });
    await expect(handlers['bot.list']({})).resolves.toEqual({ bots: [created] });
    await expect(handlers['bot.get']({ botId: created.id })).resolves.toEqual(created);
    await expect(handlers['bot.get']({ botId: UNKNOWN })).resolves.toBeNull();

    const updated = await handlers['bot.update']({ botId: created.id, tone: 'brief' });
    expect(updated).toMatchObject({ id: created.id, tone: 'brief' });

    // P3-B7: backups travel both ways, in order.
    const backups = [{ engine: 'codex', model: 'gpt-5-mini' }, { engine: 'openai', model: null }] as const;
    const withBackups = await handlers['bot.update']({ botId: created.id, fallbacks: [...backups] });
    expect(withBackups.fallbacks).toEqual(backups);
    await expect(handlers['bot.get']({ botId: created.id })).resolves.toMatchObject({ fallbacks: backups });

    // P3-B12: "use a backup at once when the plan is out of room" travels both ways.
    expect(created.skipFullPlan).toBe(false);
    await expect(handlers['bot.update']({ botId: created.id, skipFullPlan: true })).resolves.toMatchObject({ skipFullPlan: true });
    await expect(handlers['bot.get']({ botId: created.id })).resolves.toMatchObject({ skipFullPlan: true });

    // P3-B7: a light model travels both ways on an API engine.
    const light = await handlers['bot.update']({ botId: created.id, engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5-mini', fallbacks: [] });
    expect(light).toMatchObject({ engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5-mini' });
    await expect(handlers['bot.get']({ botId: created.id })).resolves.toMatchObject({ lightModel: 'gpt-5-mini' });

    await expect(handlers['bot.delete']({ botId: created.id })).resolves.toEqual({ deleted: true, archived: false });
    await expect(handlers['bot.list']({})).resolves.toEqual({ bots: [] });
  });

  it('a bot with a thread is archived on delete', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, bots });
    const bot = await handlers['bot.create']({ name: 'G', avatar: 'sky' });
    await handlers['thread.create']({ title: 't', botId: bot.id });
    await expect(handlers['bot.delete']({ botId: bot.id })).resolves.toEqual({ deleted: true, archived: true });
  });

  it('unknown bots are NOT_FOUND for update and delete', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, bots });
    await expect(handlers['bot.update']({ botId: UNKNOWN, rolePrompt: 'x' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(handlers['bot.delete']({ botId: UNKNOWN })).rejects.toBeInstanceOf(NotFoundError);
  });

  it(`the ${MAX_BOTS + 1}th bot answers BOT_LIMIT and a taken name BOT_NAME_TAKEN, over the dispatcher`, async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads, bots }));
    expect(await dispatch('bot.create', { name: 'Same', avatar: 'sky' })).toMatchObject({ ok: true });
    expect(await dispatch('bot.create', { name: ' same ', avatar: 'oasis' })).toEqual({
      ok: false,
      error: { code: 'BOT_NAME_TAKEN', message: 'Another bot already has that name' },
    });
    // Every planet goes through the router, the ones added after the first five included.
    for (let i = 1; i < MAX_BOTS; i += 1) expect(await dispatch('bot.create', { name: `b${i}`, avatar: BOT_AVATARS[i] })).toMatchObject({ ok: true });
    expect(await dispatch('bot.create', { name: 'ninth', avatar: 'gold' })).toEqual({
      ok: false,
      error: { code: 'BOT_LIMIT', message: `A team has at most ${MAX_BOTS} bots` },
    });
    expect(await dispatch('bot.create', { name: 'x', avatar: 'sky', extra: 1 })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it('BotRuleError carries the code only', () => {
    const error = new BotRuleError('BOT_LIMIT');
    expect(error.code).toBe('BOT_LIMIT');
  });

  it('passes on only schema fields of a bot, whatever else the store returns', async () => {
    const leaky = {
      list: () => [{ ...sample(), secret: 'x' } as Bot],
      get: () => ({ ...sample(), secret: 'x' }) as Bot,
      create: () => sample(),
      update: () => sample(),
      delete: () => ({ archived: false }),
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', bots: leaky });
    await expect(handlers['bot.list']({})).resolves.toEqual({ bots: [sample()] });
    await expect(handlers['bot.get']({ botId: UNKNOWN })).resolves.toEqual(sample());
  });
});

function sample(): Bot {
  return {
    id: UNKNOWN,
    name: 'General',
    avatar: 'sky',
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
    createdAt: '2026-12-11T08:00:00.000Z',
    updatedAt: '2026-12-11T08:00:00.000Z',
  };
}

describe('words with a key, sent as they are', () => {
  const KEY = ['gh', 'p_'].join('') + 'aB3dE5fG7h'.repeat(4).slice(0, 36);

  it('a bot keeps them, and its yes is not one of its fields', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads, bots }));
    const rolePrompt = `Push with ${KEY}`;
    expect(await dispatch('bot.create', { name: 'G', avatar: 'sky', rolePrompt })).toMatchObject({ ok: false, error: { code: 'SECRET_IN_TEXT' } });
    expect(bots.list()).toEqual([]);
    expect(await dispatch('bot.create', { name: 'G', avatar: 'sky', rolePrompt, secretOk: true })).toMatchObject({ ok: true, data: { rolePrompt } });
    const botId = bots.list()[0]?.id;
    expect(await dispatch('bot.update', { botId, rolePrompt: `Now ${rolePrompt}`, secretOk: true })).toMatchObject({ ok: true, data: { rolePrompt: `Now ${rolePrompt}` } });
    expect(await dispatch('bot.update', { botId, secretOk: true })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });

  it("a chat's name leaves the key out", async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads, bots }));
    const words = `Deploy with ${KEY}, then tell me how it went`;
    expect(await dispatch('thread.create', { title: words.slice(0, 40), words })).toMatchObject({ ok: false, error: { code: 'SECRET_IN_TEXT' } });
    expect(threads.list()).toEqual([]);
    await dispatch('thread.create', { title: words.slice(0, 40), words, secretOk: true });
    expect(threads.list().map((t) => t.title)).toEqual(['Deploy with [key], then tell me how it went']);
  });
});

describe('thread.create with a bot (P2-B1)', () => {
  it('ties the thread to the bot; an unknown bot is NOT_FOUND', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, bots });
    const bot = bots.create({ name: 'G', avatar: 'sky' });
    await expect(handlers['thread.create']({ title: 't', botId: bot.id })).resolves.toMatchObject({ botId: bot.id });
    await expect(handlers['thread.create']({ title: 't', botId: UNKNOWN })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("bot.update makes the bot's threads pick up the new role prompt on their next turn", async () => {
    const runs: EngineRunRequest[] = [];
    const inner = new FakeEngine();
    const engine = Object.assign(inner, {
      start: (request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> => {
        runs.push(request);
        return FakeEngine.prototype.start.call(inner, request, signal);
      },
    });
    const orchestrator = new Orchestrator({
      db,
      threads,
      engine,
      onEvent: () => undefined,
      threadConfigFor: (id) => bots.threadConfig(id),
    });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, bots, orchestrator });
    const bot = await handlers['bot.create']({ name: 'G', avatar: 'sky', rolePrompt: 'old' });
    const thread = await handlers['thread.create']({ title: 't', botId: bot.id });
    await orchestrator.send({ threadId: thread.id, text: 'one' }).done;
    await handlers['bot.update']({ botId: bot.id, rolePrompt: 'new' });
    await orchestrator.send({ threadId: thread.id, text: 'two' }).done;
    await handlers['bot.delete']({ botId: bot.id });
    await orchestrator.send({ threadId: thread.id, text: 'three' }).done;
    expect(runs.map((r) => r.instructions)).toEqual(['old', 'new', undefined]);
  });
});

describe('bot.draft (P12-B10)', () => {
  const answer = (v: Record<string, unknown>) => JSON.stringify(v);

  it('drafts from the words and creates nothing until bot.create', async () => {
    const asks: { prompt: string }[] = [];
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      threads,
      bots,
      askSmallModel: async (request) => {
        asks.push(request);
        return answer({ name: 'Invoice watcher', role: 'You watch the inbox for invoices.', approval: 'ask_always', budget: 2 });
      },
    });
    const draft = await handlers['bot.draft']({ description: 'Watch my inbox for invoices' });
    expect(asks[0]?.prompt).toContain('Watch my inbox for invoices');
    expect(draft).toMatchObject({ name: 'Invoice watcher', approvalLevel: 'ask_always', budgetDaily: 2, source: 'model' });
    await expect(handlers['bot.list']({})).resolves.toEqual({ bots: [] });

    const { name, avatar, rolePrompt, description, engine, approvalLevel, budgetDaily, tone } = draft;
    const created = await handlers['bot.create']({ name, avatar, rolePrompt, description, engine, approvalLevel, budgetDaily, tone });
    expect(created).toMatchObject({ name: 'Invoice watcher', approvalLevel: 'ask_always', budgetDaily: 2 });
    await expect(handlers['bot.list']({})).resolves.toEqual({ bots: [created] });
  });

  it('never drafts a level above the default, even when the model asks for full access', async () => {
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      threads,
      bots,
      askSmallModel: async () => answer({ name: 'Free hand', role: 'Do anything.', approval: 'just_do_it' }),
    });
    await expect(handlers['bot.draft']({ description: 'Do anything without asking' })).resolves.toMatchObject({
      approvalLevel: 'ask_risky',
    });
  });

  it('drafts Copilot or OpenCode only once main finds it installed', async () => {
    const asks: { prompt: string }[] = [];
    const ask = async (request: { prompt: string }) => {
      asks.push(request);
      return answer({ name: 'Pilot', role: 'You code.', engine: 'copilot' });
    };
    const missing = createDefaultHandlers({ appVersion: '0.0.0', threads, bots, askSmallModel: ask, installedEngines: () => [] });
    await expect(missing['bot.draft']({ description: 'Code with Copilot' })).resolves.toMatchObject({ engine: 'claude' });
    const found = createDefaultHandlers({ appVersion: '0.0.0', threads, bots, askSmallModel: ask, installedEngines: () => ['copilot'] });
    await expect(found['bot.draft']({ description: 'Code with Copilot' })).resolves.toMatchObject({ engine: 'copilot' });
  });

  it('falls back to the words without a model, and picks a free name', async () => {
    await bots.create({ name: 'Book my', avatar: 'sky' });
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads, bots }));
    const result = await dispatch('bot.draft', { description: 'Book my dentist every month' });
    expect(result).toMatchObject({
      ok: true,
      data: { name: 'Book my dentist', rolePrompt: 'Book my dentist every month', source: 'words', approvalLevel: 'ask_risky' },
    });
    const taken = await dispatch('bot.draft', { description: 'Book my' });
    expect(taken).toMatchObject({ ok: true, data: { name: 'Book my 2' } });
    expect(await dispatch('bot.draft', { description: '   ' })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    expect(await dispatch('bot.draft', { description: 'x'.repeat(2001) })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });
});

describe('bot packs (P12-B13)', () => {
  const dispatchFor = (extra: { known?: string[] } = {}) =>
    createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads, bots, ...(extra.known && { knownSecrets: () => extra.known as string[] }) }));

  it('exports chosen bots, and importing the pack makes them again at Ask every time', async () => {
    const dispatch = dispatchFor();
    const made = bots.create({ name: 'Writer', avatar: 'rose', rolePrompt: 'Write.', description: 'I write.', approvalLevel: 'just_do_it', budgetDaily: 9 });
    const exported = await dispatch('bot.packExport', { botIds: [made.id], title: 'Mine' });
    expect(exported.ok).toBe(true);
    const text = (exported as { ok: true; data: { text: string } }).data.text;

    const preview = await dispatch('bot.packPreview', { text });
    expect(preview).toMatchObject({ ok: true, data: { title: 'Mine', tier: 'community', room: MAX_BOTS - 1, apps: [] } });
    expect(bots.list()).toHaveLength(1);

    const imported = await dispatch('bot.packImport', { text });
    expect(imported).toMatchObject({ ok: true, data: { bots: [{ name: 'Writer 2', approvalLevel: 'ask_always', budgetDaily: null, description: 'I write.' }] } });
    expect(bots.list().map((b) => b.name)).toEqual(['Writer', 'Writer 2']);
  });

  it('a secret in a bot or in a pack is refused, and a pack that does not fit creates nothing', async () => {
    const dispatch = dispatchFor({ known: ['my-vault-value-1'] });
    const leaky = bots.create({ name: 'Leaky', avatar: 'sky', rolePrompt: 'The password is my-vault-value-1' });
    await expect(dispatch('bot.packExport', { botIds: [leaky.id], title: 'x' })).resolves.toMatchObject({ ok: false, error: { code: 'BOT_PACK_SECRET' } });
    await expect(dispatch('bot.packExport', { botIds: [UNKNOWN], title: 'x' })).resolves.toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    await expect(dispatch('bot.packPreview', { text: '{"nope":1}' })).resolves.toMatchObject({ ok: false, error: { code: 'BOT_PACK_INVALID' } });

    const one = { name: 'A', avatar: 'sky', description: '', rolePrompt: '', tone: null, engine: 'claude', model: null, apps: [], approvalLevel: 'ask_risky' };
    const pack = (n: number) => JSON.stringify({ format: 'majarra.bot-pack', version: 1, title: 'Big', bots: Array(n).fill(one) });
    await expect(dispatch('bot.packImport', { text: JSON.stringify({ ...JSON.parse(pack(1)), title: 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' }) })).resolves.toMatchObject({
      ok: false,
      error: { code: 'BOT_PACK_SECRET' },
    });
    await expect(dispatch('bot.packImport', { text: pack(MAX_BOTS) })).resolves.toMatchObject({ ok: false, error: { code: 'BOT_LIMIT' } });
    expect(bots.list()).toHaveLength(1);
    await expect(dispatch('bot.packImport', { text: pack(MAX_BOTS - 1) })).resolves.toMatchObject({ ok: true });
    expect(bots.list().map((b) => b.name)).toEqual(['Leaky', 'A', 'A 2', 'A 3', 'A 4', 'A 5', 'A 6', 'A 7']);
  });
});

describe('job and industry templates (P12-B14)', () => {
  it('lists the templates, each a checked pack that imports at Ask every time; a changed one is community', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads, bots }));
    const listed = await dispatch('bot.templates', {});
    expect(listed.ok).toBe(true);
    const templates = (listed as { ok: true; data: { templates: { id: string; title: string; apps: string[]; bots: number; text: string }[] } }).data.templates;
    expect(templates.map((t) => t.id)).toEqual([
      'sales-outbound',
      'talent-scout',
      'paid-media',
      'expense-manager',
      'bug-reproduction',
      'chief-of-staff',
      'support',
      'finance-ops',
    ]);
    for (const t of templates) expect(t.apps.length).toBeGreaterThan(0);

    const sales = templates[0];
    if (!sales) throw new Error('no template');
    await expect(dispatch('bot.packPreview', { text: sales.text })).resolves.toMatchObject({ ok: true, data: { tier: 'checked', title: 'Sales outbound' } });
    const changed = JSON.stringify({ ...JSON.parse(sales.text), title: 'Sales outbound (mine)' });
    await expect(dispatch('bot.packPreview', { text: changed })).resolves.toMatchObject({ ok: true, data: { tier: 'community' } });

    const imported = await dispatch('bot.packImport', { text: sales.text });
    expect(imported).toMatchObject({ ok: true, data: { bots: [{ name: 'Lead finder', approvalLevel: 'ask_always' }, { name: 'Outreach writer' }] } });
  });
});
