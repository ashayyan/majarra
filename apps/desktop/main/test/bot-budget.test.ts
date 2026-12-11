/** P2-B5: thread.send on a bot at or over its daily budget answers BOT_BUDGET_REACHED with the figures. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import {
  BotBudget,
  BotStore,
  FakeEngine,
  Orchestrator,
  ThreadStore,
  openDatabase,
  runMigrations,
} from '@majarra/core';
import { BudgetReachedError, createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';
import { createOtlpUsageHandler } from '../src/usage.js';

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

describe('thread.send and the bot daily budget (P2-B5)', () => {
  it('a capped bot at its cap is refused with its id, cap and spend; nothing is stored', async () => {
    const bot = bots.create({ name: 'Zero', avatar: 'sky', budgetDaily: 0 });
    const thread = threads.create({ title: 't', botId: bot.id });
    const orchestrator = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine(),
      onEvent: () => undefined,
      threadConfigFor: (id) => bots.threadConfig(id),
      budget: new BotBudget({ db }),
    });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator, bots });
    await expect(handlers['thread.send']({ threadId: thread.id, text: 'hi' })).rejects.toBeInstanceOf(BudgetReachedError);

    const onError = vi.fn();
    const res = await createIpcDispatcher(handlers, { onError })('thread.send', { threadId: thread.id, text: 'hi' });
    expect(res).toEqual({
      ok: false,
      error: {
        code: 'BOT_BUDGET_REACHED',
        message: 'The bot reached its daily budget',
        budget: { botId: bot.id, capUsd: 0, spentUsd: 0 },
      },
    });
    expect(onError).not.toHaveBeenCalled();
    expect(threads.get(thread.id)?.messages).toEqual([]);
  });
});

describe('createOtlpUsageHandler (P2-B5)', () => {
  it('rolls the day up, then checks the run against its bot budget', () => {
    const calls: string[] = [];
    const handler = createOtlpUsageHandler(
      (runId) => calls.push(`usage:${runId}`),
      () => ({ checkBudget: (runId: string) => (calls.push(`budget:${runId}`), true) }),
    );
    handler('r1');
    handler(null);
    expect(calls).toEqual(['usage:r1', 'budget:r1', 'usage:null']);
  });

  it('never throws, with no orchestrator yet or a failing check', () => {
    expect(() => createOtlpUsageHandler(() => undefined, () => null)('r1')).not.toThrow();
    const failing = createOtlpUsageHandler(
      () => undefined,
      () => ({
        checkBudget: () => {
          throw new Error('boom');
        },
      }),
    );
    expect(() => failing('r1')).not.toThrow();
  });
});
