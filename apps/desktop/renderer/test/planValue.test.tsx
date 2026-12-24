/**
 * Plan value (2026-12-17): main's answers about plan usage, price refreshes and typed prices are
 * read field by field. What a plan did shows in planTokens.test.tsx, without money.
 */
import { describe, expect, it } from 'vitest';
import { SAMPLE_PLAN_VALUE_ACCOUNTS } from '../src/mockBridge';
import { parseMonthlyPrice, readPlanValue, readRefresh } from '../src/usage/planValue';

describe('plan value readers', () => {
  const answer = {
    month: '2026-12',
    from: '2026-12-01',
    to: '2026-12-17',
    source: { kind: 'pinned', name: 'litellm 1.113.3', date: '2026-12-12' },
    accounts: SAMPLE_PLAN_VALUE_ACCOUNTS,
  };

  it('read the month field by field and drop anything off it', () => {
    expect(readPlanValue(answer)?.accounts).toHaveLength(2);
    const [first] = SAMPLE_PLAN_VALUE_ACCOUNTS as Record<string, unknown>[];
    const model = (first?.models as Record<string, unknown>[])[0];
    for (const bad of [
      { ...answer, extra: 1 },
      { ...answer, source: { ...answer.source, kind: 'web' } },
      { ...answer, accounts: [{ ...first, listUsd: -1 }] },
      { ...answer, accounts: [{ ...first, engine: 'Claude Code' }] },
      // A model half priced is neither priced nor unpriced: refused, never read as $0.
      { ...answer, accounts: [{ ...first, models: [{ ...model, inputUsd: null }] }] },
      null,
    ]) {
      expect(readPlanValue(bad)).toBeNull();
    }
  });

  it('read a refresh answer, success or reason', () => {
    expect(readRefresh({ ok: false, reason: 'tooLarge' })).toEqual({ ok: false, reason: 'tooLarge' });
    expect(readRefresh({ ok: false, reason: 'boom' })).toBeNull();
    expect(readRefresh({ ok: true, source: answer.source, changes: [], changedCount: 0, addedCount: 0, modelCount: 3, url: 'x' })).toBeNull();
  });

  it('take a typed monthly price as a plain amount only', () => {
    expect(parseMonthlyPrice('')).toBeNull();
    expect(parseMonthlyPrice(' $200 ')).toBe(200);
    expect(parseMonthlyPrice('19.99')).toBe(19.99);
    expect(parseMonthlyPrice('1,000')).toBe(1000);
    for (const bad of ['abc', '-5', '1.234', '1e3', '200000']) expect(parseMonthlyPrice(bad)).toBeUndefined();
  });
});
