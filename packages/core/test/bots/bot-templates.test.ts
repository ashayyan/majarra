import { describe, expect, it } from 'vitest';
import { APP_KEY, BOT_NAME_MAX, BOT_TEMPLATE_ID, BOT_TEMPLATES_MAX } from '@majarra/shared';
import { botTemplates, importInputs, readPack } from '../../src/index.js';

describe('job and industry templates (P12-B14)', () => {
  const templates = botTemplates();

  it('ships the eight templates the roadmap names, each with a unique id', () => {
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
    expect(templates.length).toBeLessThanOrEqual(BOT_TEMPLATES_MAX);
    for (const t of templates) expect(t.id).toMatch(BOT_TEMPLATE_ID);
  });

  it('every template validates as a pack, holds no secret, reads back as checked, and lists the apps it needs', () => {
    const builtin = templates.map((t) => t.pack);
    for (const t of templates) {
      const { pack, tier } = readPack(JSON.stringify(t.pack), { builtin });
      expect(tier).toBe('checked');
      expect(pack).toEqual(t.pack);
      for (const bot of pack.bots) {
        expect(bot.apps.length).toBeGreaterThan(0);
        for (const app of bot.apps) expect(app).toMatch(APP_KEY);
        expect(bot.name.length).toBeLessThanOrEqual(BOT_NAME_MAX);
        expect(bot.description).not.toBe('');
        // Every template bot asks before it acts in the world.
        expect(bot.rolePrompt).toContain('stop and ask me');
      }
    }
  });

  it('a template imports at Ask every time with no budget, like any pack', () => {
    for (const t of templates) {
      for (const input of importInputs(t.pack, [])) expect(input).toMatchObject({ approvalLevel: 'ask_always', budgetDaily: null });
    }
  });

  it('only an unchanged template is checked', () => {
    const builtin = templates.map((t) => t.pack);
    const first = templates[0]?.pack;
    if (!first) throw new Error('no template');
    expect(readPack(JSON.stringify({ ...first, title: 'Mine' }), { builtin }).tier).toBe('community');
    expect(readPack(JSON.stringify(first)).tier).toBe('community');
  });
});
