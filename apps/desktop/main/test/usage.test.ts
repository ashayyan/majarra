import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { USAGE_UPDATED_CHANNEL, type UsageToday } from '@majarra/shared';
import { PlanHeadroom, UsageLedger, openDatabase, runMigrations } from '@majarra/core';
import { createDefaultHandlers, NotImplementedError } from '../src/handlers.js';
import { createRendererApi } from '../src/preload-api.js';
import { createUsageUpdatedSender, type PushTarget } from '../src/run-events.js';
import { createUsageNotifier } from '../src/usage.js';

/** P1-B5: the usage ledger over IPC, and the usage.updated push after each rollup. */
const THREAD_ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';
const NOW = new Date();
const TODAY: UsageToday = {
  tokens: 30,
  costUsd: 0.1,
  backgroundCostUsd: 0,
  capUsd: null,
  costEstimated: false,
  uncostedRuns: 0,
  planUnits: [],
};

let db: DatabaseSync;
let ledger: UsageLedger;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  ledger = new UsageLedger({ db, now: () => NOW });
  db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, 'x', 'a', 'a')").run(THREAD_ID);
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r1', ?, 'claude', 'done', ?)").run(
    THREAD_ID,
    NOW.toISOString(),
  );
});
afterEach(() => db.close());

const addResult = (cost: number | null = 0.1): void => {
  db.prepare(
    `INSERT INTO usage_event (id, run_id, engine, source, input_tokens, output_tokens, cost_usd, created_at)
     VALUES (?, 'r1', 'claude', 'result', 10, 20, ?, ?)`,
  ).run(crypto.randomUUID(), cost, NOW.toISOString());
};

function target(destroyed = false) {
  const send = vi.fn<(channel: string, payload: unknown) => void>();
  const t: PushTarget = { isDestroyed: () => destroyed, send };
  return { ...t, send };
}

describe('usage.* handlers', () => {
  it('are not implemented without a ledger', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['usage.today']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['usage.runs']({ threadId: THREAD_ID })).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['usage.daily']({ days: 7 })).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['usage.bots']({ days: 7 })).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['usage.week']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['usage.engines']({ days: 30 })).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['usage.plans']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['usage.series']({ days: 30 })).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['usage.threads']({ days: 30 })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('answer the cache share per thread from the ledger (P9-F1)', async () => {
    addResult(0.1);
    db.prepare(
      "UPDATE usage_event SET input_tokens = 20, cache_read_tokens = 60, cache_write_tokens = 20 WHERE run_id = 'r1'",
    ).run();
    ledger.runChanged('r1');
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: ledger });
    await expect(handlers['usage.threads']({ days: 7 })).resolves.toEqual({
      threads: [
        { threadId: THREAD_ID, title: 'x', runs: 1, tokens: 120, inputTokens: 20, cacheReadTokens: 60, cacheWriteTokens: 20, cacheShare: 0.6 },
      ],
    });
  });

  it('cut a long thread title, drop a thread row off the schema and pass no extra fields (P9-F1)', async () => {
    const row = { threadId: THREAD_ID, title: 'x', runs: 1, tokens: 1, inputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheShare: 0 };
    const leaky = {
      threads: () => [{ ...row, text: 'secret' }, { ...row, cacheShare: 2 }, { ...row, runs: -1 }, { ...row, title: 'y'.repeat(500) }],
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: leaky as unknown as UsageLedger });
    await expect(handlers['usage.threads']({ days: 7 })).resolves.toEqual({ threads: [row, { ...row, title: 'y'.repeat(200) }] });
  });

  it("answer each plan's last known room, and nothing the tool did not report (P3-B12)", async () => {
    const plans = new PlanHeadroom(db, { now: () => NOW.getTime() });
    plans.record('claude', { usedPercent: 27, windowMins: 300, resetsAt: NOW.getTime() + 60_000, limited: false });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', plans });
    // Claude ran today (beforeEach), so it is listed even without the report; nothing else ran.
    await expect(handlers['usage.plans']({})).resolves.toEqual({
      plans: [
        {
          engine: 'claude',
          usedPercent: 27,
          windowMins: 300,
          resetsAt: NOW.getTime() + 60_000,
          reportedAt: NOW.getTime(),
          limitedAt: null,
          limitedUntil: null,
          full: false,
        },
      ],
    });
  });

  it('drop a plan row off the schema and pass no extra fields (P3-B12)', async () => {
    const row = { engine: 'codex', usedPercent: 62, windowMins: 300, resetsAt: 1, reportedAt: 1, limitedAt: null, limitedUntil: null, full: false };
    const leaky = { list: () => [{ ...row, account: 'me@example.com' }, { ...row, engine: 'openai' }, { ...row, usedPercent: Number.NaN }] };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', plans: leaky as unknown as PlanHeadroom });
    await expect(handlers['usage.plans']({})).resolves.toEqual({ plans: [row] });
  });

  it('answer the dashboard series with failed runs and the cache share (P5-F1)', async () => {
    addResult(0.1);
    db.prepare(
      "UPDATE usage_event SET input_tokens = 20, cache_read_tokens = 60, cache_write_tokens = 20 WHERE run_id = 'r1'",
    ).run();
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r2', ?, 'claude', 'error', ?)").run(
      THREAD_ID,
      NOW.toISOString(),
    );
    ledger.runChanged('r1');
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: ledger });
    const { days } = await handlers['usage.series']({ days: 7 });
    expect(days).toHaveLength(7);
    expect(days.at(-1)).toEqual({
      day: days.at(-1)?.day,
      tokens: 120,
      inputTokens: 20,
      outputTokens: 20,
      cacheReadTokens: 60,
      cacheWriteTokens: 20,
      costUsd: 0.1,
      costEstimated: false,
      uncostedRuns: 0,
      runs: 1,
      failedRuns: 1,
      cacheShare: 0.6,
    });
    expect(days[0]).toMatchObject({ runs: 0, failedRuns: 0, cacheShare: null });
  });

  it('drop a series day off the schema and pass no extra fields (P5-F1)', async () => {
    const row = {
      day: '2026-12-12', tokens: 1, inputTokens: 1, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      costUsd: 0, costEstimated: false, uncostedRuns: 0, runs: 1, failedRuns: 0, cacheShare: 0,
    };
    const leaky = { series: () => [{ ...row, errorText: 'secret' }, { ...row, cacheShare: 2 }, { ...row, failedRuns: -1 }] };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: leaky as unknown as UsageLedger });
    await expect(handlers['usage.series']({ days: 7 })).resolves.toEqual({ days: [row] });
  });

  it("answer today's totals, the thread's runs and a day series from the ledger", async () => {
    addResult();
    ledger.runChanged('r1');
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: ledger });
    await expect(handlers['usage.today']({})).resolves.toEqual(TODAY);
    const { runs } = await handlers['usage.runs']({ threadId: THREAD_ID });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      runId: 'r1',
      botId: null,
      tokens: 30,
      costUsd: 0.1,
      reconciliation: 'result_only',
      costStatus: 'reported',
      planUnits: [],
    });
    const { days } = await handlers['usage.daily']({ days: 7 });
    expect(days).toHaveLength(7);
    expect(days.at(-1)).toMatchObject({ tokens: 30 });
  });

  it('pass on the list price of a run with no cost, for the run and for today (P5-B5)', async () => {
    db.prepare(
      `INSERT INTO usage_event (id, run_id, engine, model, source, input_tokens, output_tokens, cost_usd, created_at)
       VALUES (?, 'r1', 'codex', 'gpt-5.1-codex', 'result', 1000000, 100000, NULL, ?)`,
    ).run(crypto.randomUUID(), NOW.toISOString());
    ledger.runChanged('r1');
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: ledger });
    await expect(handlers['usage.today']({})).resolves.toMatchObject({ costUsd: 0, listPriceUsd: 2.25, listPricedRuns: 1 });
    const { runs } = await handlers['usage.runs']({ threadId: THREAD_ID });
    expect(runs[0]).toMatchObject({ costUsd: null, costStatus: 'unknown', listPriceUsd: 2.25 });
  });

  it('answer a day series from the ledger', async () => {
    addResult();
    ledger.runChanged('r1');
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: ledger });
    const { days } = await handlers['usage.daily']({ days: 7 });
    expect(days).toHaveLength(7);
    expect(days.at(-1)).toMatchObject({ tokens: 30, costUsd: 0.1, runs: 1, costEstimated: false, uncostedRuns: 0 });
  });

  it('answer per-bot totals and the weekly meter from the same ledger (P12-O4)', async () => {
    addResult();
    ledger.runChanged('r1');
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: ledger });
    const { bots } = await handlers['usage.bots']({ days: 7 });
    expect(bots).toEqual([
      {
        botId: null,
        runs: 1,
        tokens: 30,
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0.1,
        backgroundCostUsd: 0,
        costEstimated: false,
        uncostedRuns: 0,
      },
    ]);
    await expect(handlers['usage.week']({})).resolves.toMatchObject({ costUsd: 0.1, tokens: 30, runs: 1, previousCostUsd: 0, capUsd: null });
  });

  it('answer runs and cost per engine and model (P3-F1)', async () => {
    addResult();
    ledger.runChanged('r1');
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: ledger });
    await expect(handlers['usage.engines']({ days: 30 })).resolves.toEqual({
      engines: [{ engine: 'claude', model: '', runs: 1, costedRuns: 1, costUsd: 0.1, costEstimated: false }],
    });
  });

  it('drop an engine row off the schema and pass no extra fields (P3-F1)', async () => {
    const row = { engine: 'openai', model: 'gpt-5-mini', runs: 2, costedRuns: 2, costUsd: 0.02, costEstimated: true };
    const leaky = {
      today: () => TODAY,
      runs: () => [],
      daily: () => [],
      bots: () => [],
      week: () => ({}),
      engines: () => [{ ...row, botId: 'b1' }, { ...row, engine: '' }, { ...row, costUsd: Number.NaN }],
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: leaky as unknown as UsageLedger });
    await expect(handlers['usage.engines']({ days: 30 })).resolves.toEqual({ engines: [row] });
  });

  it('drop a bot row off the schema and pass no extra fields (P12-O4)', async () => {
    const row = { botId: 'b1', runs: 1, tokens: 3, inputTokens: 3, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.1, backgroundCostUsd: 0, costEstimated: false, uncostedRuns: 0 };
    const leaky = {
      today: () => TODAY,
      runs: () => [],
      daily: () => [],
      bots: () => [{ ...row, name: 'secret name' }, { ...row, tokens: -1 }],
      week: () => ({ from: '2026-12-06', to: '2026-12-12', costUsd: 0, tokens: 0, runs: 0, costEstimated: false, uncostedRuns: 0, previousCostUsd: 0, previousTokens: 0, capUsd: null, note: 'x' }),
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: leaky as unknown as UsageLedger });
    await expect(handlers['usage.bots']({ days: 7 })).resolves.toEqual({ bots: [row] });
    await expect(handlers['usage.week']({})).resolves.not.toHaveProperty('note');
  });

  it('pass on only the schema fields, whatever the ledger returns', async () => {
    const leaky = {
      today: () => ({ ...TODAY, prompt: 'secret prompt' }),
      runs: () => [{ runId: 'r1', prompt: 'secret prompt' }],
      daily: () => [],
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: leaky as unknown as UsageLedger });
    await expect(handlers['usage.today']({})).resolves.toEqual(TODAY);
    await expect(handlers['usage.runs']({ threadId: THREAD_ID })).resolves.toEqual({ runs: [] });
  });

  it('pass on plan units field by field (P3-B11)', async () => {
    const leaky = {
      today: () => ({ ...TODAY, planUnits: [{ engine: 'copilot', unit: 'premium_request', amount: 2, note: 'x' }] }),
      runs: () => [],
      daily: () => [],
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', usage: leaky as unknown as UsageLedger });
    await expect(handlers['usage.today']({})).resolves.toEqual({
      ...TODAY,
      planUnits: [{ engine: 'copilot', unit: 'premium_request', amount: 2 }],
    });
  });
});

describe('createUsageUpdatedSender', () => {
  it("pushes today's totals on usage.updated to every live window", () => {
    const a = target();
    const gone = target(true);
    createUsageUpdatedSender(() => [a, gone])(TODAY);
    expect(a.send.mock.calls).toEqual([[USAGE_UPDATED_CHANNEL, TODAY]]);
    expect(gone.send).not.toHaveBeenCalled();
  });

  it('drops a payload off the schema and reports issue codes only', () => {
    const a = target();
    const onDrop = vi.fn();
    createUsageUpdatedSender(() => [a], { onDrop })({ ...TODAY, tokens: -1, note: 'secret' } as unknown as UsageToday);
    expect(a.send).not.toHaveBeenCalled();
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(onDrop.mock.calls)).not.toContain('secret');
  });
});

describe('createUsageNotifier', () => {
  it("rolls the run's day up, then pushes today's totals", () => {
    addResult();
    const sent: UsageToday[] = [];
    const notify = createUsageNotifier({ ledger, send: (p) => sent.push(p), log: () => undefined });
    notify('r1');
    expect(sent).toEqual([TODAY]);
    addResult(0.05);
    notify(null);
    expect(sent.at(-1)).toMatchObject({ tokens: 60, costUsd: 0.15 });
  });

  it('never throws: a failed rollup is logged by code and nothing is pushed', () => {
    const log = vi.fn();
    const send = vi.fn();
    const broken = {
      runChanged: () => {
        throw new Error('SQLITE_BUSY /home/someone/secret.db');
      },
      today: () => TODAY,
    };
    const notify = createUsageNotifier({ ledger: broken as unknown as UsageLedger, send, log });
    expect(() => notify('r1')).not.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith({ event: 'usage-rollup-failed' });
  });
});

describe('preload onUsageUpdated', () => {
  it('subscribes on usage.updated only and hands the listener just the payload', () => {
    let handler: ((payload: unknown) => void) | undefined;
    const unsubscribe = vi.fn();
    const subscribe = vi.fn((_channel: string, h: (payload: unknown) => void) => {
      handler = h;
      return unsubscribe;
    });
    const api = createRendererApi(vi.fn(), subscribe);
    const listener = vi.fn();
    const off = api.onUsageUpdated(listener);
    expect(subscribe).toHaveBeenCalledWith('usage.updated', expect.any(Function));
    handler?.(TODAY);
    expect(listener).toHaveBeenCalledWith(TODAY);
    expect(listener.mock.calls[0]).toHaveLength(1);
    off();
    off();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('refuses a listener that is not a function', () => {
    const api = createRendererApi(vi.fn(), () => () => undefined);
    expect(() => api.onUsageUpdated(42 as never)).toThrow(TypeError);
  });
});
