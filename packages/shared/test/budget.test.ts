import { describe, expect, it } from 'vitest';
import { BOT_BUDGET_REACHED, botBudgetSchema, parseEngineEvent, runStopSchema } from '../src/index.js';

const budget = { botId: 'b1', capUsd: 0.05, spentUsd: 0.06 };

describe('per-bot daily budget (P2-B5)', () => {
  it('names the refusal code', () => {
    expect(BOT_BUDGET_REACHED).toBe('BOT_BUDGET_REACHED');
  });

  it('budget figures are strict: bot id, cap and spent, non-negative', () => {
    expect(botBudgetSchema.parse(budget)).toEqual(budget);
    expect(botBudgetSchema.safeParse({ ...budget, extra: 1 }).success).toBe(false);
    expect(botBudgetSchema.safeParse({ ...budget, capUsd: -1 }).success).toBe(false);
    expect(botBudgetSchema.safeParse({ ...budget, spentUsd: Number.NaN }).success).toBe(false);
    expect(botBudgetSchema.safeParse({ ...budget, botId: '' }).success).toBe(false);
  });

  it("a stop says why: 'budget' (a bot) or 'cap' (P2-B7)", () => {
    expect(runStopSchema.parse({ reason: 'budget', ...budget })).toEqual({ reason: 'budget', ...budget });
    expect(runStopSchema.safeParse({ reason: 'other', ...budget }).success).toBe(false);
    expect(runStopSchema.safeParse({ reason: 'cap', ...budget }).success).toBe(false);
  });

  it('a cancelled result may carry the stop; a plain result still parses', () => {
    const base = { type: 'result', runId: 'r', seq: 3 } as const;
    const stopped = parseEngineEvent({ ...base, status: 'cancelled', stop: { reason: 'budget', ...budget } });
    expect(stopped.ok && stopped.event).toMatchObject({ stop: { reason: 'budget', capUsd: 0.05 } });
    expect(parseEngineEvent({ ...base, status: 'completed' }).ok).toBe(true);
    expect(parseEngineEvent({ ...base, status: 'cancelled', stop: { reason: 'budget' } }).ok).toBe(false);
    // Only a cancelled run was stopped.
    expect(parseEngineEvent({ ...base, status: 'completed', stop: { reason: 'budget', ...budget } }).ok).toBe(false);
  });
});
