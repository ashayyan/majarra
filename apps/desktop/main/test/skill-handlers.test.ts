import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SkillCurator, SkillStore } from '@majarra/core';
import { createDefaultHandlers, NotImplementedError } from '../src/handlers.js';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function handlersWithSkills() {
  const root = mkdtempSync(path.join(tmpdir(), 'majarra-skill-ipc-'));
  roots.push(root);
  const store = new SkillStore({ root });
  const handlers = createDefaultHandlers({ appVersion: '0.0.0', skills: { store, botExists: (id) => id === 'suhail' } });
  return { handlers, store };
}

describe('skills.* (P8-B3, P12-S3)', () => {
  it('drafts without keeping anything, then saves on the person\'s own save', async () => {
    const { handlers, store } = handlersWithSkills();
    const { draft } = await handlers['skills.draft']({ instructions: 'Weekly report\nCollect the numbers.' });
    expect(draft).toEqual({ name: 'weekly-report', description: 'Weekly report: Collect the numbers.', body: 'Collect the numbers.' });
    expect(store.list(null)).toEqual([]);
    if (draft === null) throw new Error('no draft');
    const saved = await handlers['skills.save']({ ...draft, botId: null });
    expect(saved).toMatchObject({ problem: null, skill: { name: 'weekly-report', origin: 'user', version: 1, botId: null } });
    expect((await handlers['skills.list']({ botId: null })).skills.map((s) => s.name)).toEqual(['weekly-report']);
    expect((await handlers['skills.get']({ name: 'weekly-report', botId: null })).skill?.body).toBe('Collect the numbers.');
  });

  it('answers a refused save with its reason and keeps nothing', async () => {
    const { handlers, store } = handlersWithSkills();
    await expect(
      handlers['skills.save']({ name: 'pay', description: 'Pay', body: 'Card 4242 4242 4242 4242', botId: null }),
    ).resolves.toEqual({ skill: null, problem: 'secret' });
    await expect(handlers['skills.save']({ name: 'x', description: 'd', body: 'b', botId: 'gone' })).resolves.toEqual({
      skill: null,
      problem: 'bot',
    });
    expect(store.list(null)).toEqual([]);
  });

  it('keeps one bot\'s skill to that bot, and removes it', async () => {
    const { handlers } = handlersWithSkills();
    await handlers['skills.save']({ name: 'greet', description: 'Greet', body: 'Say marhaba.', botId: 'suhail' });
    expect((await handlers['skills.list']({ botId: 'suhail' })).skills).toHaveLength(1);
    expect((await handlers['skills.list']({ botId: null })).skills).toHaveLength(0);
    await expect(handlers['skills.remove']({ name: 'greet', botId: 'suhail' })).resolves.toEqual({ removed: true });
  });

  it('without a store, skills.* other than draft are not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['skills.list']({ botId: null })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('P8-B4: lists how idle each skill is, suggests the 30-day ones, and archives only on the person\'s press', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'majarra-skill-ipc-'));
    roots.push(root);
    let t = Date.UTC(2026, 10, 1);
    const now = () => new Date(t);
    const store = new SkillStore({ root, now });
    const botExists = (id: string) => id === 'suhail';
    const curator = new SkillCurator({ store, bots: () => ['suhail'], now });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', skills: { store, botExists, curator } });
    await handlers['skills.save']({ name: 'old-report', description: 'Old report', body: 'Steps.', botId: 'suhail' });
    t += 31 * 86_400_000;
    await handlers['skills.save']({ name: 'new-report', description: 'New report', body: 'Steps.', botId: null });
    expect((await handlers['skills.list']({ botId: 'suhail' })).skills.map((s) => [s.name, s.idle])).toEqual([
      ['old-report', 'due'],
      ['new-report', 'active'],
    ]);
    const { suggestions } = await handlers['skills.curator']({});
    expect(suggestions.map((s) => [s.name, s.botId])).toEqual([['old-report', 'suhail']]);
    // Listing suggestions moved nothing.
    expect(store.read('old-report', 'suhail')).not.toBeNull();

    await expect(handlers['skills.archive']({ name: 'old-report', botId: 'suhail' })).resolves.toEqual({ archived: true });
    expect((await handlers['skills.list']({ botId: 'suhail' })).skills.map((s) => s.name)).toEqual(['new-report']);
    expect((await handlers['skills.list']({ botId: 'suhail', archived: true })).skills.map((s) => s.name)).toEqual(['old-report']);
    expect((await handlers['skills.curator']({})).suggestions).toEqual([]);
    await expect(handlers['skills.unarchive']({ name: 'old-report', botId: 'suhail' })).resolves.toEqual({ restored: true });
    await expect(handlers['skills.keepActive']({ name: 'old-report', botId: 'suhail' })).resolves.toEqual({ kept: true });
    expect((await handlers['skills.curator']({})).suggestions).toEqual([]);
    // A gone bot changes nothing.
    await expect(handlers['skills.archive']({ name: 'old-report', botId: 'gone' })).resolves.toEqual({ archived: false });
    await expect(handlers['skills.unarchive']({ name: 'old-report', botId: 'gone' })).resolves.toEqual({ restored: false });
    await expect(handlers['skills.keepActive']({ name: 'old-report', botId: 'gone' })).resolves.toEqual({ kept: false });
  });

  it('S4: undo goes back one version; a version that cannot be kept is not restored', async () => {
    const { handlers } = handlersWithSkills();
    await handlers['skills.save']({ name: 'invoice', description: 'Invoice', body: 'First steps.', botId: null });
    await handlers['skills.save']({ name: 'invoice', description: 'Invoice', body: 'Second steps.', botId: null });
    const { skill } = await handlers['skills.undo']({ name: 'invoice', botId: null });
    expect(skill).toMatchObject({ name: 'invoice', version: 1 });
    expect((await handlers['skills.get']({ name: 'invoice', botId: null })).skill?.body).toBe('First steps.');
    await expect(handlers['skills.undo']({ name: 'invoice', botId: null })).resolves.toEqual({ skill: null });
    await expect(handlers['skills.undo']({ name: 'invoice', botId: 'gone' })).resolves.toEqual({ skill: null });
  });
});
