import { describe, expect, it } from 'vitest';
import {
  budgetUse,
  EMPTY_GALAXY,
  fillTemplate,
  formatTokens,
  formatUsd,
  planetColorFor,
  roomMembers,
} from '../src/galaxy/model';
import { SAMPLE_GALAXY } from '../src/mockBridge';

describe('galaxy view-model (UX-1, real data in Phase 2)', () => {
  it('is empty by default: no bots, no rooms, nothing spent, no cap', () => {
    expect(EMPTY_GALAXY.bots).toEqual([]);
    expect(EMPTY_GALAXY.rooms).toEqual([]);
    expect(EMPTY_GALAXY.today).toEqual({ tokens: 0, costUsd: 0, capUsd: null });
  });

  it('gives planets the brand order sky, oasis, rose, gold, ember, then wraps', () => {
    expect([0, 1, 2, 3, 4, 5].map(planetColorFor)).toEqual(['sky', 'oasis', 'rose', 'gold', 'ember', 'sky']);
  });

  it('mock galaxy has General, Researcher and Computer operator in planet order', () => {
    expect(SAMPLE_GALAXY.bots.map((b) => b.color)).toEqual(['sky', 'oasis', 'rose']);
    expect(SAMPLE_GALAXY.bots).toHaveLength(3);
    expect(SAMPLE_GALAXY.rooms.length).toBeGreaterThan(0);
  });

  it('resolves room members in room order and skips unknown ids', () => {
    const room = { id: 'r', name: 'Ops', botIds: ['b3', 'nope', 'b2'] };
    const bots = [
      { id: 'b2', name: 'Two', color: 'oasis' as const, state: 'idle' as const },
      { id: 'b3', name: 'Three', color: 'rose' as const, state: 'idle' as const },
    ];
    expect(roomMembers(room, bots).map((b) => b.id)).toEqual(['b3', 'b2']);
  });
});

describe('KPI number formats (Latin digits: Jersey 10 has no Arabic-Indic digits)', () => {
  it('shortens tokens above a thousand to one decimal', () => {
    expect(formatTokens(950)).toBe('950');
    expect(formatTokens(12_400)).toBe('12.4K');
    expect(formatTokens(128_450)).toBe('128.5K');
    expect(formatTokens(2_300_000)).toBe('2.3M');
  });

  it('writes cost as US dollars with cents', () => {
    expect(formatUsd(0.31)).toBe('$0.31');
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(2)).toBe('$2.00');
  });

  it('never shows NaN', () => {
    expect(formatTokens(Number.NaN)).toBe('0');
    expect(formatUsd(Number.NaN)).toBe('$0.00');
  });
});

describe('budgetUse', () => {
  it('is null without a cap', () => {
    expect(budgetUse({ tokens: 0, costUsd: 1, capUsd: null })).toBeNull();
  });

  it('gives the used share in whole percent, filled cells out of 10, and near-cap from 80%', () => {
    expect(budgetUse({ tokens: 0, costUsd: 0.31, capUsd: 2 })).toEqual({ percent: 16, cells: 2, nearCap: false });
    expect(budgetUse({ tokens: 0, costUsd: 1.6, capUsd: 2 })).toEqual({ percent: 80, cells: 8, nearCap: true });
  });

  it('clamps above the cap and treats a zero cap as full', () => {
    expect(budgetUse({ tokens: 0, costUsd: 5, capUsd: 2 })).toEqual({ percent: 100, cells: 10, nearCap: true });
    expect(budgetUse({ tokens: 0, costUsd: 0, capUsd: 0 })).toEqual({ percent: 100, cells: 10, nearCap: true });
  });

  it('shows one cell as soon as anything is spent', () => {
    expect(budgetUse({ tokens: 0, costUsd: 0.01, capUsd: 2 })?.cells).toBe(1);
    expect(budgetUse({ tokens: 0, costUsd: 0, capUsd: 2 })?.cells).toBe(0);
  });
});

describe('fillTemplate', () => {
  it('fills {named} slots and leaves unknown ones', () => {
    expect(fillTemplate('{percent}% of {cap}', { percent: '16', cap: '$2.00' })).toBe('16% of $2.00');
    expect(fillTemplate('{x}', {})).toBe('{x}');
  });
});
