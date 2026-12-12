import { describe, expect, it } from 'vitest';
import {
  parseIpcRequest,
  usageBotSchema,
  usageEngineSchema,
  usageResponseSchemas,
  usageWeekSchema,
  USAGE_BOTS_MAX,
  USAGE_ENGINES_MAX,
} from '../src/index.js';

const BOT = {
  botId: 'bot-1',
  runs: 3,
  tokens: 1500,
  inputTokens: 1000,
  outputTokens: 300,
  cacheReadTokens: 150,
  cacheWriteTokens: 50,
  costUsd: 0.12,
  backgroundCostUsd: 0,
  costEstimated: false,
  uncostedRuns: 0,
};

const WEEK = {
  from: '2026-12-06',
  to: '2026-12-12',
  costUsd: 1.5,
  tokens: 20000,
  runs: 12,
  costEstimated: true,
  uncostedRuns: 1,
  previousCostUsd: 0.75,
  previousTokens: 9000,
  capUsd: 35,
};

describe('per-bot usage and the weekly meter (P12-O4)', () => {
  it('takes a day count of 1 to 90 for usage.bots and nothing for usage.week', () => {
    expect(parseIpcRequest('usage.bots', { days: 7 }).ok).toBe(true);
    expect(parseIpcRequest('usage.bots', { days: 0 }).ok).toBe(false);
    expect(parseIpcRequest('usage.bots', { days: 91 }).ok).toBe(false);
    expect(parseIpcRequest('usage.bots', { days: 7, botId: 'x' }).ok).toBe(false);
    expect(parseIpcRequest('usage.week', {}).ok).toBe(true);
    expect(parseIpcRequest('usage.week', { days: 7 }).ok).toBe(false);
  });

  it('carries whole token counts, a null bot for plain chats and nothing more', () => {
    expect(usageBotSchema.safeParse(BOT).success).toBe(true);
    expect(usageBotSchema.safeParse({ ...BOT, botId: null }).success).toBe(true);
    expect(usageBotSchema.safeParse({ ...BOT, botId: '' }).success).toBe(false);
    expect(usageBotSchema.safeParse({ ...BOT, tokens: 1.5 }).success).toBe(false);
    expect(usageBotSchema.safeParse({ ...BOT, costUsd: -1 }).success).toBe(false);
    expect(usageBotSchema.safeParse({ ...BOT, name: 'Sara' }).success).toBe(false);
    const many = Array.from({ length: USAGE_BOTS_MAX + 1 }, () => BOT);
    expect(usageResponseSchemas['usage.bots'].safeParse({ bots: many }).success).toBe(false);
  });

  it('carries a week of local days with an optional cap guide', () => {
    expect(usageWeekSchema.safeParse(WEEK).success).toBe(true);
    expect(usageWeekSchema.safeParse({ ...WEEK, capUsd: null }).success).toBe(true);
    expect(usageWeekSchema.safeParse({ ...WEEK, from: '12/06/2026' }).success).toBe(false);
    expect(usageWeekSchema.safeParse({ ...WEEK, extra: 1 }).success).toBe(false);
  });
});

const ENGINE = { engine: 'openai', model: 'gpt-5-mini', runs: 4, costedRuns: 3, costUsd: 0.09, costEstimated: true };

describe('runs and cost per engine and model (P3-F1)', () => {
  it('takes a day count of 1 to 90 and nothing more', () => {
    expect(parseIpcRequest('usage.engines', { days: 30 }).ok).toBe(true);
    expect(parseIpcRequest('usage.engines', { days: 0 }).ok).toBe(false);
    expect(parseIpcRequest('usage.engines', { days: 91 }).ok).toBe(false);
    expect(parseIpcRequest('usage.engines', { days: 30, engine: 'openai' }).ok).toBe(false);
  });

  it('carries counts, a cost over the costed runs only, and no other field', () => {
    expect(usageEngineSchema.safeParse(ENGINE).success).toBe(true);
    expect(usageEngineSchema.safeParse({ ...ENGINE, model: '' }).success).toBe(true);
    expect(usageEngineSchema.safeParse({ ...ENGINE, engine: '' }).success).toBe(false);
    expect(usageEngineSchema.safeParse({ ...ENGINE, costedRuns: 1.5 }).success).toBe(false);
    expect(usageEngineSchema.safeParse({ ...ENGINE, costUsd: -0.01 }).success).toBe(false);
    expect(usageEngineSchema.safeParse({ ...ENGINE, botId: 'bot-1' }).success).toBe(false);
    const many = Array.from({ length: USAGE_ENGINES_MAX + 1 }, () => ENGINE);
    expect(usageResponseSchemas['usage.engines'].safeParse({ engines: many }).success).toBe(false);
  });
});
