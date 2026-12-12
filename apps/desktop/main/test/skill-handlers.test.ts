import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SkillStore } from '@majarra/core';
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
});
