/**
 * P3-B7 / P9-B8: the light/heavy router. A bot on an API engine with a light model sends short
 * chat turns, and every turn near its budget, to the light model; everything else stays on the
 * bot's own model. Subscription CLIs are never rerouted and a model picked for the chat is kept.
 */
import { describe, expect, it } from 'vitest';
import { LIGHT_ROUTE_SHORT_CHARS, isShortTurn, routeTurn, type RouteTurnInput } from '../../src/engines/light-router.js';

const base: RouteTurnInput = {
  engine: 'openai',
  model: 'gpt-5',
  lightModel: 'gpt-5-mini',
  pinned: false,
  kind: 'chat',
  text: 'What time is it in Riyadh?',
  attached: false,
  budgetShare: null,
};
const heavy = { model: 'gpt-5', light: null };

describe('light/heavy router (P3-B7, P9-B8)', () => {
  it('routes by task type', () => {
    const table: [Partial<RouteTurnInput>, ReturnType<typeof routeTurn>][] = [
      [{}, { model: 'gpt-5-mini', light: 'short' }],
      [{ text: 'x'.repeat(LIGHT_ROUTE_SHORT_CHARS + 1) }, heavy],
      [{ text: 'fix this\n```\ncode\n```' }, heavy],
      [{ text: 'a\nb\nc\nd' }, heavy],
      [{ kind: 'goal' }, heavy],
      [{ kind: 'routine' }, heavy],
      [{ attached: true }, heavy],
      [{ lightModel: undefined }, heavy],
      [{ lightModel: 'gpt-5' }, heavy],
      [{ model: undefined }, { model: 'gpt-5-mini', light: 'short' }],
      [{ engine: 'ollama', model: 'qwen3:32b', lightModel: 'qwen3:4b' }, { model: 'qwen3:4b', light: 'short' }],
    ];
    for (const [over, want] of table) expect(routeTurn({ ...base, ...over }), JSON.stringify(over)).toEqual(want);
  });

  it('sends every turn to the light model once a budget or cap is nearly spent', () => {
    expect(routeTurn({ ...base, budgetShare: 0.79, kind: 'goal' })).toEqual(heavy);
    expect(routeTurn({ ...base, budgetShare: 0.8, kind: 'goal' })).toEqual({ model: 'gpt-5-mini', light: 'budget' });
    expect(routeTurn({ ...base, budgetShare: 0.95, text: 'x'.repeat(2000), attached: true })).toEqual({ model: 'gpt-5-mini', light: 'budget' });
    expect(routeTurn({ ...base, budgetShare: 0.95 }).light).toBe('budget');
  });

  it('never reroutes a subscription CLI, whatever the bot row says', () => {
    for (const engine of ['claude', 'codex', 'copilot', 'recording']) {
      expect(routeTurn({ ...base, engine })).toEqual(heavy);
      expect(routeTurn({ ...base, engine, budgetShare: 1 })).toEqual(heavy);
    }
  });

  it('keeps a model the person picked for the chat', () => {
    expect(routeTurn({ ...base, pinned: true })).toEqual(heavy);
    expect(routeTurn({ ...base, pinned: true, budgetShare: 1 })).toEqual(heavy);
  });

  it('counts only short, plain messages as short', () => {
    expect(isShortTurn('  hi  ')).toBe(true);
    expect(isShortTurn('   ')).toBe(false);
    expect(isShortTurn('x'.repeat(LIGHT_ROUTE_SHORT_CHARS))).toBe(true);
    expect(isShortTurn('one\ntwo\nthree')).toBe(true);
  });
});
