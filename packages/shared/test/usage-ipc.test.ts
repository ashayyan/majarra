import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES, IPC_PUSH_CHANNEL_NAMES, USAGE_UPDATED_CHANNEL } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';
import {
  USAGE_CHANNELS,
  USAGE_DAILY_MAX_DAYS,
  parseUsageUpdatedPayload,
  usageResponseSchemas,
} from '../src/usage.js';

/** P1-B5: the usage ledger over IPC. Requests and responses are strict; nothing extra crosses. */
const THREAD_ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

const today = { tokens: 12_400, costUsd: 0.31, backgroundCostUsd: 0.004, capUsd: null };

const run = {
  runId: 'run-1',
  startedAt: '2026-12-11T08:00:00.000Z',
  endedAt: '2026-12-11T08:00:04.000Z',
  status: 'done',
  engine: 'claude',
  model: null,
  purpose: 'foreground',
  inputTokens: 2,
  outputTokens: 15,
  cacheReadTokens: 649,
  cacheWriteTokens: 2419,
  tokens: 3085,
  costUsd: 0.00049799,
  costSource: 'result',
  otelCostUsd: 0.0005,
  reconciliation: 'match',
};

const day = {
  day: '2026-12-11',
  tokens: 3085,
  inputTokens: 2,
  outputTokens: 15,
  cacheReadTokens: 649,
  cacheWriteTokens: 2419,
  costUsd: 0.00049799,
  backgroundCostUsd: 0,
  runs: 1,
};

describe('usage.* channels (P1-B5)', () => {
  it('are allowlisted', () => {
    expect([...USAGE_CHANNELS].sort()).toEqual(['usage.bots', 'usage.daily', 'usage.engines', 'usage.planValue', 'usage.plans', 'usage.refreshPrices', 'usage.runs', 'usage.series', 'usage.setPlanPrice', 'usage.threads', 'usage.today', 'usage.week']);
    for (const c of USAGE_CHANNELS) expect(IPC_CHANNEL_NAMES).toContain(c);
  });

  it('usage.today takes no arguments', () => {
    expect(parseIpcRequest('usage.today', {})).toEqual({ ok: true, channel: 'usage.today', payload: {} });
    expect(parseIpcRequest('usage.today', { day: '2026-12-11' }).ok).toBe(false);
    expect(parseIpcRequest('usage.today', null).ok).toBe(false);
  });

  it('usage.runs takes a thread id only', () => {
    expect(parseIpcRequest('usage.runs', { threadId: THREAD_ID })).toEqual({
      ok: true,
      channel: 'usage.runs',
      payload: { threadId: THREAD_ID },
    });
    for (const bad of [{}, { threadId: 'x' }, { threadId: THREAD_ID, limit: 5 }, { threadId: 1 }]) {
      expect(parseIpcRequest('usage.runs', bad)).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
  });

  it('usage.daily takes a whole number of days, 1 to 90', () => {
    expect(USAGE_DAILY_MAX_DAYS).toBe(90);
    expect(parseIpcRequest('usage.daily', { days: 1 }).ok).toBe(true);
    expect(parseIpcRequest('usage.daily', { days: 90 }).ok).toBe(true);
    for (const bad of [{}, { days: 0 }, { days: 91 }, { days: 1.5 }, { days: '7' }, { days: 7, from: 'x' }]) {
      expect(parseIpcRequest('usage.daily', bad).ok).toBe(false);
    }
  });
});

describe('usage responses (P1-B5)', () => {
  it('usage.today: tokens, cost, background cost and the cap (null: none set)', () => {
    expect(usageResponseSchemas['usage.today'].parse(today)).toEqual(today);
    expect(usageResponseSchemas['usage.today'].parse({ ...today, capUsd: 2 }).capUsd).toBe(2);
    for (const bad of [
      { ...today, extra: 1 },
      { ...today, tokens: -1 },
      { ...today, tokens: 1.5 },
      { ...today, costUsd: Number.NaN },
      { ...today, costUsd: Number.POSITIVE_INFINITY },
      { tokens: 1, costUsd: 0, capUsd: null },
    ]) {
      expect(usageResponseSchemas['usage.today'].safeParse(bad).success).toBe(false);
    }
  });

  it('usage.runs: one row per run with its reconciliation status', () => {
    expect(usageResponseSchemas['usage.runs'].parse({ runs: [run] })).toEqual({ runs: [run] });
    for (const r of ['match', 'mismatch', 'result_only', 'otel_only']) {
      expect(usageResponseSchemas['usage.runs'].safeParse({ runs: [{ ...run, reconciliation: r }] }).success).toBe(true);
    }
    // P2-Q1: a room member's run names its bot; a plain chat's is null; older mains leave it out.
    for (const botId of ['7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', null]) {
      expect(usageResponseSchemas['usage.runs'].parse({ runs: [{ ...run, botId }] })).toEqual({ runs: [{ ...run, botId }] });
    }
    for (const bad of [
      { ...run, botId: '' },
      { ...run, botId: 7 },
      { ...run, botId: 'x'.repeat(129) },
      { ...run, reconciliation: 'summed' },
      { ...run, costSource: 'api' },
      { ...run, prompt: 'hello' },
      { ...run, status: 'weird' },
    ]) {
      expect(usageResponseSchemas['usage.runs'].safeParse({ runs: [bad] }).success).toBe(false);
    }
  });

  it('usage.daily: one row per local day', () => {
    expect(usageResponseSchemas['usage.daily'].parse({ days: [day] })).toEqual({ days: [day] });
    for (const bad of [{ ...day, day: '11/12/2026' }, { ...day, extra: true }, { ...day, runs: -1 }]) {
      expect(usageResponseSchemas['usage.daily'].safeParse({ days: [bad] }).success).toBe(false);
    }
  });
});

describe('usage.updated push (P1-B5)', () => {
  it('is a push channel, never invoked', () => {
    expect(USAGE_UPDATED_CHANNEL).toBe('usage.updated');
    expect(IPC_PUSH_CHANNEL_NAMES).toContain('usage.updated');
    expect(IPC_CHANNEL_NAMES).not.toContain('usage.updated' as never);
  });

  it("carries today's totals in the usage.today shape", () => {
    expect(parseUsageUpdatedPayload(today)).toEqual({ ok: true, payload: today });
    const bad = parseUsageUpdatedPayload({ ...today, secret: 'sk-never' });
    expect(bad.ok).toBe(false);
    expect(JSON.stringify(bad)).not.toContain('sk-never');
  });
});
