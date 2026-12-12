import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES, parseIpcRequest, usageResponseSchemas, usageSeriesDaySchema, USAGE_DAILY_MAX_DAYS } from '../src/index.js';

/** P5-F1: the usage dashboard's per-day series (usage.series). */
const DAY = {
  day: '2026-12-12',
  tokens: 1500,
  inputTokens: 200,
  outputTokens: 300,
  cacheReadTokens: 900,
  cacheWriteTokens: 100,
  costUsd: 0.12,
  costEstimated: false,
  uncostedRuns: 0,
  runs: 3,
  failedRuns: 1,
  cacheShare: 0.75,
};

describe('usage.series (P5-F1)', () => {
  it('is allowlisted and takes a day count of 1 to 90 and nothing else', () => {
    expect(IPC_CHANNEL_NAMES).toContain('usage.series');
    expect(parseIpcRequest('usage.series', { days: 7 })).toEqual({ ok: true, channel: 'usage.series', payload: { days: 7 } });
    expect(parseIpcRequest('usage.series', { days: USAGE_DAILY_MAX_DAYS }).ok).toBe(true);
    expect(parseIpcRequest('usage.series', { days: 0 }).ok).toBe(false);
    expect(parseIpcRequest('usage.series', { days: 91 }).ok).toBe(false);
    expect(parseIpcRequest('usage.series', { days: 7.5 }).ok).toBe(false);
    expect(parseIpcRequest('usage.series', {}).ok).toBe(false);
    expect(parseIpcRequest('usage.series', { days: 7, botId: 'x' }).ok).toBe(false);
  });

  it('carries whole counts, a share from 0 to 1 or null, and nothing more', () => {
    expect(usageSeriesDaySchema.safeParse(DAY).success).toBe(true);
    expect(usageSeriesDaySchema.safeParse({ ...DAY, cacheShare: null }).success).toBe(true);
    expect(usageSeriesDaySchema.safeParse({ ...DAY, cacheShare: 1.2 }).success).toBe(false);
    expect(usageSeriesDaySchema.safeParse({ ...DAY, cacheShare: -0.1 }).success).toBe(false);
    expect(usageSeriesDaySchema.safeParse({ ...DAY, failedRuns: -1 }).success).toBe(false);
    expect(usageSeriesDaySchema.safeParse({ ...DAY, failedRuns: 1.5 }).success).toBe(false);
    expect(usageSeriesDaySchema.safeParse({ ...DAY, day: '12/12/2026' }).success).toBe(false);
    expect(usageSeriesDaySchema.safeParse({ ...DAY, errorCode: 'x' }).success).toBe(false);
    const noFailures: Partial<typeof DAY> = { ...DAY };
    delete noFailures.failedRuns;
    expect(usageSeriesDaySchema.safeParse(noFailures).success).toBe(false);
  });

  it('answers at most 90 days', () => {
    const list = (n: number) => ({ days: Array.from({ length: n }, () => DAY) });
    expect(usageResponseSchemas['usage.series'].safeParse(list(90)).success).toBe(true);
    expect(usageResponseSchemas['usage.series'].safeParse(list(91)).success).toBe(false);
  });
});
