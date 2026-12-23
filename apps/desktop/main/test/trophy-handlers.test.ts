import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, runMigrations, TrophyStore } from '@majarra/core';
import { createDefaultHandlers, NotFoundError, NotImplementedError } from '../src/handlers.js';

// Trophies and the season pass (2026-12-17): read, mark seen, wear an owned reward.

const dbs: DatabaseSync[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

const BOT = '00000000-0000-4000-8000-000000000001';
const NOW = '2026-12-17T12:00:00.000Z';

function setup() {
  const db = openDatabase(':memory:');
  runMigrations(db);
  dbs.push(db);
  db.prepare(`INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES (?, 'Writer', 'sky', 'claude', ?, ?)`).run(BOT, NOW, NOW);
  const store = new TrophyStore(db, { now: () => new Date(NOW) });
  return { db, store, handlers: createDefaultHandlers({ appVersion: '0.0.0', trophies: store }) };
}

function finishJob(db: DatabaseSync, goal: string): void {
  const thread = crypto.randomUUID();
  db.prepare(`INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, 't', ?, ?)`).run(thread, NOW, NOW);
  db.prepare(`INSERT INTO goal_job (id, thread_id, goal, status, budget_usd, created_at, updated_at) VALUES (?, ?, ?, 'done', 1, ?, ?)`).run(
    crypto.randomUUID(),
    thread,
    goal,
    NOW,
    NOW,
  );
}

describe('trophies.* (2026-12-17)', () => {
  it('lights a trophy from a real record, marks it seen once, and keeps partners empty', async () => {
    const { db, handlers } = setup();
    finishJob(db, 'Sort the mail');
    const state = await handlers['trophies.get']({});
    expect(state.trophies.find((t) => t.id === 'caravan_first_job')).toMatchObject({ earnedAt: NOW, seen: false });
    expect(state.partnerRewards).toEqual([]);
    expect(await handlers['trophies.seen']({ ids: ['caravan_first_job'] })).toEqual({ seen: 1 });
    expect((await handlers['trophies.get']({})).trophies.find((t) => t.id === 'caravan_first_job')?.seen).toBe(true);
  });

  it('wears only what is owned; anything else is NOT_FOUND', async () => {
    const { db, handlers } = setup();
    await expect(handlers['trophies.equip']({ kind: 'badge', botId: BOT, item: 'badge_comet' })).rejects.toBeInstanceOf(NotFoundError);
    finishJob(db, 'Sort the mail');
    await handlers['trophies.get']({});
    expect(await handlers['trophies.equip']({ kind: 'badge', botId: BOT, item: 'badge_comet' })).toEqual({
      equipped: { theme: null, skins: {}, badges: { [BOT]: 'badge_comet' } },
    });
    await expect(handlers['trophies.equip']({ kind: 'theme', item: 'badge_comet' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('notes a recorded skill when the next skill is saved', async () => {
    const note = vi.fn();
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      trophies: { state: vi.fn(), markSeen: vi.fn(), equip: vi.fn(), noteRecordedSkillSaved: note },
      recording: { start: vi.fn(), stop: vi.fn(async () => ({ steps: [{ action: 'open', where: 'example.com', secret: null }] })) } as never,
      skills: {
        store: { save: vi.fn((s: { name: string; description: string; body: string }) => ({ ...s, botId: null, origin: 'user' })) },
        botExists: () => true,
      } as never,
    });
    await handlers['skills.save']({ name: 'plain', description: 'd', body: '1. Do it.', botId: null }).catch(() => undefined);
    expect(note).not.toHaveBeenCalled();
    await handlers['recording.stop']({ title: 'Book' }).catch(() => undefined);
    await handlers['skills.save']({ name: 'book', description: 'd', body: '1. Open example.com.', botId: null }).catch(() => undefined);
    expect(note).toHaveBeenCalledTimes(1);
  });

  it('without a trophy store, trophies.* are not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['trophies.get']({})).rejects.toBeInstanceOf(NotImplementedError);
  });
});
