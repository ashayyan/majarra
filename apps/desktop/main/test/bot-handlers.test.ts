/** P2-B1: bot.* handlers, and thread.create with a bot. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { MAX_BOTS, type Bot, type EngineEvent } from '@majarra/shared';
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
    const created = await handlers['bot.create']({ name: 'الباحث', avatar: 'oasis', rolePrompt: 'Research.' });
    expect(created).toMatchObject({ name: 'الباحث', avatar: 'oasis', rolePrompt: 'Research.', engine: 'claude' });
    await expect(handlers['bot.list']({})).resolves.toEqual({ bots: [created] });
    await expect(handlers['bot.get']({ botId: created.id })).resolves.toEqual(created);
    await expect(handlers['bot.get']({ botId: UNKNOWN })).resolves.toBeNull();

    const updated = await handlers['bot.update']({ botId: created.id, tone: 'khaleeji' });
    expect(updated).toMatchObject({ id: created.id, tone: 'khaleeji' });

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
    for (let i = 1; i < MAX_BOTS; i += 1) await dispatch('bot.create', { name: `b${i}`, avatar: 'sky' });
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
    engine: 'claude',
    model: null,
    approvalLevel: 'ask_risky',
    budgetDaily: null,
    tone: null,
    createdAt: '2026-12-11T08:00:00.000Z',
    updatedAt: '2026-12-11T08:00:00.000Z',
  };
}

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
