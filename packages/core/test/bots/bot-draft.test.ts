/** P12-B10: a bot drafted from the person's words. */
import { describe, expect, it, vi } from 'vitest';
import { BOT_NAME_MAX, BOT_ROLE_PROMPT_MAX, botDraftSchema } from '@majarra/shared';
import { botDraftFromWords, botDraftRequest, capLevel, draftBot, parseBotDraft } from '../../src/bots/bot-draft.js';

const json = (v: Record<string, unknown>) => `Here it is:\n${JSON.stringify(v)}\nDone.`;

describe('capLevel', () => {
  it('keeps the lower of the two levels', () => {
    expect(capLevel('just_do_it', 'ask_risky')).toBe('ask_risky');
    expect(capLevel('ask_always', 'ask_risky')).toBe('ask_always');
    expect(capLevel('just_do_it', 'just_do_it')).toBe('just_do_it');
    expect(capLevel('ask_risky', 'ask_always')).toBe('ask_always');
  });
});

describe('botDraftRequest', () => {
  it('puts the words in the prompt and asks for one JSON object, in Arabic for Arabic words', () => {
    const en = botDraftRequest('Books my dentist');
    expect(en.prompt).toContain('Books my dentist');
    expect(en.instructions).toContain('one JSON object');
    expect(en.instructions).not.toContain('Write the name and role in Arabic.');
    expect(botDraftRequest('يحجز موعد طبيب الأسنان').instructions).toContain('Write the name and role in Arabic.');
  });
});

describe('parseBotDraft', () => {
  it('reads the model answer around any extra text and fits the schema', () => {
    const draft = parseBotDraft(
      json({ name: 'Dentist helper', role: 'You book dental visits.', engine: 'codex', approval: 'ask_always', budget: 5.555, tone: 'brief' }),
    );
    expect(draft).toMatchObject({
      name: 'Dentist helper',
      rolePrompt: 'You book dental visits.',
      engine: 'codex',
      approvalLevel: 'ask_always',
      budgetDaily: 5.56,
      tone: 'brief',
      source: 'model',
    });
    expect(botDraftSchema.safeParse(draft).success).toBe(true);
  });

  it('never asks for more freedom than the default level', () => {
    expect(parseBotDraft(json({ name: 'A', role: 'r', approval: 'just_do_it' }))?.approvalLevel).toBe('ask_risky');
    expect(parseBotDraft(json({ name: 'A', role: 'r', approval: 'ask_risky' }), { defaultLevel: 'ask_always' })?.approvalLevel).toBe(
      'ask_always',
    );
  });

  it('drops what it cannot use: unknown engine, tone and level, bad budgets, control characters, long fields', () => {
    const draft = parseBotDraft(
      json({ name: `A‮${'n'.repeat(60)}`, role: 'x'.repeat(5000), engine: 'devin', approval: 'yes', budget: -3, tone: 'loud' }),
      { engines: ['claude'] },
    );
    expect(draft).toMatchObject({ engine: 'claude', approvalLevel: 'ask_risky', budgetDaily: null, tone: null });
    expect(draft?.name).not.toContain('‮');
    expect(draft?.name.length).toBeLessThanOrEqual(BOT_NAME_MAX);
    expect(draft?.rolePrompt).toHaveLength(BOT_ROLE_PROMPT_MAX);
    expect(parseBotDraft(json({ name: 'A', role: 'r', budget: 5000 }))?.budgetDaily).toBe(1000);
  });

  it('is null without a usable name and role', () => {
    expect(parseBotDraft('no json here')).toBeNull();
    expect(parseBotDraft('{not json}')).toBeNull();
    expect(parseBotDraft('[1, 2]')).toBeNull();
    expect(parseBotDraft(json({ name: '  ', role: 'r' }))).toBeNull();
    expect(parseBotDraft(json({ name: 'A', role: '' }))).toBeNull();
  });

  it('picks a name no live bot has', () => {
    expect(parseBotDraft(json({ name: 'Helper', role: 'r' }), { takenNames: ['helper', 'Helper 2'] })?.name).toBe('Helper 3');
  });
});

describe('draftBot', () => {
  it("uses the model's draft when it makes sense", async () => {
    const ask = vi.fn(async () => json({ name: 'Trip planner', role: 'You plan trips.' }));
    const draft = await draftBot('  plans my trips  ', {}, ask);
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ prompt: expect.stringContaining('plans my trips') }));
    expect(draft).toMatchObject({ name: 'Trip planner', source: 'model' });
  });

  it('falls back to the words when there is no model, it says nothing, makes no sense or throws', async () => {
    const words = 'Watch my inbox for invoices, please!';
    for (const ask of [null, async () => null, async () => 'sure!', async () => Promise.reject(new Error('x'))]) {
      const draft = await draftBot(words, { takenNames: [] }, ask);
      expect(draft).toMatchObject({
        name: 'Watch my inbox',
        rolePrompt: words,
        engine: 'claude',
        approvalLevel: 'ask_risky',
        budgetDaily: null,
        tone: null,
        source: 'words',
      });
    }
  });
});

describe('botDraftFromWords', () => {
  it('names an Arabic bot from its first words and keeps the level at or below the default', () => {
    const draft = botDraftFromWords('«يحجز» موعد طبيب الأسنان كل شهر', { defaultLevel: 'ask_always' });
    expect(draft.name).toBe('يحجز موعد طبيب');
    expect(draft.approvalLevel).toBe('ask_always');
    expect(botDraftSchema.safeParse(draft).success).toBe(true);
  });

  it('is never nameless', () => {
    expect(botDraftFromWords('!!! ???').name).toBe('Bot');
  });
});
