import { describe, expect, it } from 'vitest';
import { freePlanet } from '../src/bots/BotEditor';
import { BOT_AVATARS } from '../src/bridge';
import { createPayload, draftFor, draftProblems, modelChoicesFor, parseBudget, patchFor, withEngine } from '../src/bots/draft';
import { FULL_SKY_BOTS, SAMPLE_BOTS } from '../src/mockBridge';

const must = <T,>(v: T | undefined): T => {
  if (v === undefined) throw new Error('missing test value');
  return v;
};
const RESEARCHER = must(SAMPLE_BOTS[1]);

describe('P2-F2 bot draft', () => {
  it('starts a new bot with the schema defaults and the planet asked for', () => {
    const d = draftFor(null, 'gold');
    expect(d).toMatchObject({ name: '', avatar: 'gold', model: 'default', approvalLevel: 'ask_risky', noCap: true, tone: 'default' });
    expect(draftProblems(d)).toEqual({ name: 'nameBlank' });
  });

  it('turns a draft into bot.create with the stored shapes (null model, budget and tone)', () => {
    const d = { ...draftFor(null), name: '  Translator  ', rolePrompt: 'Translate' };
    expect(createPayload(d)).toEqual({
      name: 'Translator',
      avatar: 'sky',
      rolePrompt: 'Translate',
      description: '',
      engine: 'claude',
      model: null,
      approvalLevel: 'ask_risky',
      budgetDaily: null,
      tone: null,
      fallbacks: [],
      lightModel: null,
      skipFullPlan: false,
    });
    // P3-B12: the option goes only with a backup.
    expect(createPayload({ ...d, skipFullPlan: true }).skipFullPlan).toBe(false);
    expect(createPayload({ ...d, skipFullPlan: true, fallbacks: [{ engine: 'codex', model: '' }] }).skipFullPlan).toBe(true);
    expect(createPayload({ ...d, model: 'other', modelOther: ' claude-opus-4-1 ', noCap: false, budget: '2.5', tone: 'brief' }))
      .toMatchObject({ model: 'claude-opus-4-1', budgetDaily: 2.5, tone: 'brief' });
  });

  it('keeps a light model only on an API engine, checked like a model id (P3-B7)', () => {
    const d = { ...draftFor(null), name: 'x', engine: 'openai' as const, model: 'other' as const, modelOther: 'gpt-5' };
    expect(createPayload({ ...d, lightModel: ' gpt-5-mini ' }).lightModel).toBe('gpt-5-mini');
    expect(createPayload({ ...d, lightModel: '' }).lightModel).toBeNull();
    expect(draftProblems({ ...d, lightModel: '--x' }).light).toBe('lightInvalid');
    expect(draftProblems({ ...d, lightModel: 'gpt-5' }).light).toBe('lightSame');
    // A Claude Code bot sends none, whatever is typed.
    expect(createPayload({ ...d, engine: 'claude', model: 'default', lightModel: 'haiku' }).lightModel).toBeNull();
    expect(withEngine({ ...d, lightModel: 'gpt-5-mini' }, 'copilot').lightModel).toBe('');
    expect(withEngine({ ...d, lightModel: 'gpt-5-mini' }, 'groq').lightModel).toBe('gpt-5-mini');
    const stored = { ...RESEARCHER, engine: 'openai' as const, model: 'gpt-5', lightModel: 'gpt-5-mini' };
    expect(draftFor(stored).lightModel).toBe('gpt-5-mini');
    expect(patchFor(stored, { ...draftFor(stored), lightModel: '' })).toEqual({ lightModel: null });
  });

  it('checks the name, model id and budget like the shared schema', () => {
    const d = draftFor(null);
    expect(draftProblems({ ...d, name: 'a‮b' }).name).toBe('nameUnsafe');
    expect(draftProblems({ ...d, name: 'x', model: 'other', modelOther: '--dangerously-skip' }).model).toBe('modelInvalid');
    expect(draftProblems({ ...d, name: 'x', model: 'other', modelOther: 'sonnet[1m]' })).toEqual({});
    expect(draftProblems({ ...d, name: 'x', noCap: false, budget: '1001' }).budget).toBe('budgetInvalid');
    expect(draftProblems({ ...d, name: 'x', noCap: false, budget: '' }).budget).toBe('budgetInvalid');
  });

  it('reads budgets in Latin digits, 0 to 1000, two decimals at most', () => {
    expect(parseBudget('0')).toBe(0);
    expect(parseBudget('1000')).toBe(1000);
    expect(parseBudget('2,5')).toBe(2.5);
    expect(parseBudget('-1')).toBeNull();
    expect(parseBudget('1.234')).toBeNull();
    expect(parseBudget('abc')).toBeNull();
  });

  it('edits send only what changed, and nothing when nothing did', () => {
    const d = draftFor(RESEARCHER);
    expect(d).toMatchObject({ name: 'Researcher', avatar: 'oasis', noCap: false, budget: '2', tone: 'brief', model: 'default' });
    expect(patchFor(RESEARCHER, d)).toBeNull();
    expect(patchFor(RESEARCHER, { ...d, noCap: true, approvalLevel: 'just_do_it' })).toEqual({
      budgetDaily: null,
      approvalLevel: 'just_do_it',
    });
    expect(draftFor({ ...RESEARCHER, model: 'haiku' }).model).toBe('haiku');
    expect(draftFor({ ...RESEARCHER, model: 'claude-x' })).toMatchObject({ model: 'other', modelOther: 'claude-x' });
  });

  it('a bot may run on Copilot (D26): Claude aliases do not carry over, and the engine is part of the patch', () => {
    const d = { ...draftFor(RESEARCHER), model: 'sonnet' as const };
    expect(modelChoicesFor('copilot')).toEqual(['default', 'other']);
    const copilot = withEngine(d, 'copilot');
    expect(copilot).toMatchObject({ engine: 'copilot', model: 'default' });
    expect(withEngine({ ...d, model: 'other', modelOther: 'gpt-5' }, 'copilot')).toMatchObject({ model: 'other', modelOther: 'gpt-5' });
    expect(patchFor(RESEARCHER, copilot)).toEqual({ engine: 'copilot' });
    expect(draftFor({ ...RESEARCHER, engine: 'copilot', model: 'haiku' })).toMatchObject({ engine: 'copilot', model: 'other', modelOther: 'haiku' });
    expect(draftFor({ ...RESEARCHER, engine: 'codex', model: 'gpt-5.1-codex' })).toMatchObject({ engine: 'codex', model: 'other', modelOther: 'gpt-5.1-codex' });
    expect(modelChoicesFor('codex')).toEqual(['default', 'other']);
  });

  it('backups (P3-B7): a blank model is the default, repeats and bad ids are problems, and they are part of the patch', () => {
    const d = { ...draftFor(RESEARCHER), fallbacks: [{ engine: 'codex' as const, model: ' gpt-5-mini ' }, { engine: 'openai' as const, model: '' }] };
    expect(draftProblems(d)).toEqual({});
    expect(createPayload(d).fallbacks).toEqual([
      { engine: 'codex', model: 'gpt-5-mini' },
      { engine: 'openai', model: null },
    ]);
    expect(patchFor(RESEARCHER, d)).toEqual({ fallbacks: createPayload(d).fallbacks });
    expect(draftProblems({ ...d, fallbacks: [{ engine: 'codex', model: '--yolo' }] }).fallbacks).toBe('fallbackInvalid');
    expect(draftProblems({ ...d, fallbacks: [{ engine: 'openrouter', model: 'openai/gpt-5' }] })).toEqual({});
    // The bot's own engine and model, and a backup twice, are repeats.
    expect(draftProblems({ ...d, fallbacks: [{ engine: 'claude', model: '' }] }).fallbacks).toBe('fallbackRepeat');
    expect(
      draftProblems({ ...d, fallbacks: [{ engine: 'codex', model: 'x' }, { engine: 'codex', model: ' x ' }] }).fallbacks,
    ).toBe('fallbackRepeat');
    expect(draftFor({ ...RESEARCHER, fallbacks: [{ engine: 'codex', model: null }] }).fallbacks).toEqual([{ engine: 'codex', model: '' }]);
  });

  it('gives a new bot the first planet colour no bot wears yet', () => {
    expect(freePlanet([])).toBe('sky');
    expect(freePlanet(SAMPLE_BOTS)).toBe('gold');
    // Eight bots, eight planets: only a full sky has none left.
    expect(freePlanet(FULL_SKY_BOTS.slice(0, 7))).toBe('sulphur');
    expect(BOT_AVATARS).toContain(freePlanet(FULL_SKY_BOTS));
  });
});
