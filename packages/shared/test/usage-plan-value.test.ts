import { describe, expect, it } from 'vitest';
import {
  IPC_CHANNEL_NAMES,
  parseIpcRequest,
  PLAN_VALUE_MODELS_MAX,
  planValueAccountSchema,
  planValueModelSchema,
  PRICE_CHANGES_MAX,
  usageResponseSchemas,
} from '../src/index.js';

/** Plan value (2026-12-17): plan usage at API list prices, the plan's own price, and Refresh prices. */
const MODEL = {
  model: 'claude-opus-5-5',
  inputTokens: 1000,
  outputTokens: 200,
  cacheReadTokens: 50_000,
  cacheWriteTokens: 4000,
  inputUsd: 0.004,
  outputUsd: 0.004,
  cacheReadUsd: 0.01,
  cacheWriteUsd: 0.02,
  listUsd: 0.038,
  priceSource: 'pinned' as const,
};
const ACCOUNT = {
  engine: 'claude',
  planName: 'Max',
  monthlyUsd: 200,
  runs: 12,
  costUsd: 0,
  listUsd: 0.038,
  unpricedTokens: 0,
  models: [MODEL],
};
const SOURCE = { kind: 'pinned' as const, name: 'litellm 1.113.3', date: '2026-12-12' };

describe('usage.planValue', () => {
  it('is allowlisted and takes no arguments', () => {
    for (const c of ['usage.planValue', 'usage.setPlanPrice', 'usage.refreshPrices']) expect(IPC_CHANNEL_NAMES).toContain(c);
    expect(parseIpcRequest('usage.planValue', {}).ok).toBe(true);
    expect(parseIpcRequest('usage.planValue', { month: '2026-12' }).ok).toBe(false);
  });

  it('keeps every dollar figure null together for a model no list names, never $0', () => {
    expect(planValueModelSchema.safeParse(MODEL).success).toBe(true);
    const unpriced = { ...MODEL, inputUsd: null, outputUsd: null, cacheReadUsd: null, cacheWriteUsd: null, listUsd: null, priceSource: null };
    expect(planValueModelSchema.safeParse(unpriced).success).toBe(true);
    expect(planValueModelSchema.safeParse({ ...MODEL, listUsd: -1 }).success).toBe(false);
    expect(planValueModelSchema.safeParse({ ...MODEL, text: 'hi' }).success).toBe(false);
  });

  it('carries an account with an optional plan name and price, and caps its models', () => {
    expect(planValueAccountSchema.safeParse(ACCOUNT).success).toBe(true);
    expect(planValueAccountSchema.safeParse({ ...ACCOUNT, planName: null, monthlyUsd: null }).success).toBe(true);
    expect(planValueAccountSchema.safeParse({ ...ACCOUNT, engine: 'Claude Code' }).success).toBe(false);
    const many = Array.from({ length: PLAN_VALUE_MODELS_MAX + 1 }, () => MODEL);
    expect(planValueAccountSchema.safeParse({ ...ACCOUNT, models: many }).success).toBe(false);
    const answer = { month: '2026-12', from: '2026-12-01', to: '2026-12-17', source: SOURCE, accounts: [ACCOUNT] };
    expect(usageResponseSchemas['usage.planValue'].safeParse(answer).success).toBe(true);
    expect(usageResponseSchemas['usage.planValue'].safeParse({ ...answer, source: { ...SOURCE, kind: 'web' } }).success).toBe(false);
  });
});

describe('usage.setPlanPrice', () => {
  it('takes an engine, a trimmed plan name and a monthly price, each clearable', () => {
    const parsed = parseIpcRequest('usage.setPlanPrice', { engine: 'claude', planName: '  Max 20x ', monthlyUsd: 200 });
    expect(parsed).toEqual({ ok: true, channel: 'usage.setPlanPrice', payload: { engine: 'claude', planName: 'Max 20x', monthlyUsd: 200 } });
    expect(parseIpcRequest('usage.setPlanPrice', { engine: 'claude', planName: null, monthlyUsd: null }).ok).toBe(true);
    expect(parseIpcRequest('usage.setPlanPrice', { engine: 'claude', planName: 'x'.repeat(61), monthlyUsd: 1 }).ok).toBe(false);
    expect(parseIpcRequest('usage.setPlanPrice', { engine: 'claude', planName: null, monthlyUsd: -5 }).ok).toBe(false);
    expect(parseIpcRequest('usage.setPlanPrice', { engine: 'claude', planName: null, monthlyUsd: 100_001 }).ok).toBe(false);
    expect(parseIpcRequest('usage.setPlanPrice', { engine: '../x', planName: null, monthlyUsd: 1 }).ok).toBe(false);
  });
});

describe('usage.refreshPrices', () => {
  it('answers what changed, or why it failed and nothing else', () => {
    const schema = usageResponseSchemas['usage.refreshPrices'];
    const change = { model: 'gpt-5', before: { input: 1.25, output: 10 }, after: { input: 1, output: 8, cacheRead: 0.1 } };
    const ok = { ok: true, source: { ...SOURCE, kind: 'fetched', name: 'models.dev' }, changes: [change], changedCount: 1, addedCount: 3, modelCount: 400 };
    expect(schema.safeParse(ok).success).toBe(true);
    expect(schema.safeParse({ ...ok, changes: Array.from({ length: PRICE_CHANGES_MAX + 1 }, () => change) }).success).toBe(false);
    expect(schema.safeParse({ ok: false, reason: 'tooLarge' }).success).toBe(true);
    expect(schema.safeParse({ ok: false, reason: 'tooLarge', detail: 'x' }).success).toBe(false);
    expect(parseIpcRequest('usage.refreshPrices', { url: 'https://example.com' }).ok).toBe(false);
  });
});
