/**
 * Sample usage ledger for the dev page and tests (P1-F3): two weeks of runs over the sample
 * threads, and the days rolled up from those same runs, so the bars, the table and the header
 * agree the way the real ledger does. Only mockBridge imports this (dev page and tests).
 */
import type { UsageBotView, UsageDayView, UsageEngineView, UsageRun, UsageSeriesDayView, UsageThreadView, UsageWeekView } from './api';
import { localDay } from './format';
import type { UsagePlanView } from './plans';

export interface SampleUsage {
  /** Runs per thread id, oldest first (usage.runs). */
  runs: Readonly<Record<string, readonly UsageRun[]>>;
  /** usage.daily for `count` days ending today, oldest first. */
  daily: (count: number) => UsageDayView[];
  /** P12-O4: usage.bots over the same runs, most spent first. */
  bots?: (count: number) => UsageBotView[];
  /** P12-O4: usage.week over the same runs; no cap. */
  week?: () => UsageWeekView;
  /** P3-F1: usage.engines over the same runs. */
  engines?: (count: number) => UsageEngineView[];
  /** P3-B12: usage.plans, each subscription plan as its tool last reported it. */
  plans?: () => UsagePlanView[];
  /** P5-F1: usage.series over the same days, with a few failed runs. */
  series?: (count: number) => UsageSeriesDayView[];
  /** P9-F1: usage.threads over the same runs, most tokens first; the title is the thread id (mockBridge names it). */
  threads?: (count: number) => UsageThreadView[];
}

/**
 * P5-F1: runs that ended in error, per day back from today (index 0 is today). A failed run often
 * reports no usage, so these stand apart from the sample's runs.
 */
const FAILED_BACK = [0, 1, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1] as const;

/** Runs per day, oldest (13 days ago) to today. Two quiet days on the weekend. */
const RUNS_PER_DAY = [2, 0, 3, 1, 4, 0, 0, 2, 5, 3, 1, 6, 4, 3] as const;

const MODELS = ['claude-sonnet-4-5', 'claude-opus-4-5', 'claude-sonnet-4-5', 'claude-sonnet-4-5'] as const;

/** The sample's API keys, and a model for each. */
const KEYED = ['openai', 'gemini'] as const;
const KEYED_MODELS = ['gpt-5.2', 'gemini-3-pro'] as const;

/** A small fixed-seed generator: the same sample on every load. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    return s / 2_147_483_648;
  };
}

const between = (r: () => number, lo: number, hi: number) => Math.round(lo + r() * (hi - lo));
/** Sonnet-like list prices per token, in dollars. */
const costOf = (input: number, output: number, read: number, write: number) =>
  Math.round(((input * 3 + output * 15 + read * 0.3 + write * 3.75) / 1e6) * 1e6) / 1e6;

/**
 * `botIds`: bots the sample's runs are spread over (P12-O4), with every fourth run a plain chat.
 * Default none, so every run is a plain chat as before.
 */
export function sampleUsage(threadIds: readonly string[], now: Date = new Date(), botIds: readonly string[] = []): SampleUsage {
  const r = random(7);
  const byThread: Record<string, UsageRun[]> = {};
  const all: UsageRun[] = [];
  let n = 0;
  RUNS_PER_DAY.forEach((count, i) => {
    const back = RUNS_PER_DAY.length - 1 - i;
    for (let k = 0; k < count; k++) {
      n += 1;
      const threadId = threadIds[n % Math.max(1, threadIds.length)] ?? 'none';
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, 0, 0, 0);
      // Today's runs stay in the past: spread them over the hours already gone.
      const lastHour = back === 0 ? Math.max(1, now.getHours()) : 22;
      at.setHours(Math.min(lastHour, 8 + Math.round(((lastHour - 8) * (k + 1)) / (count + 1))), between(r, 0, 59));
      const background = n % 9 === 0;
      const input = background ? between(r, 120, 400) : between(r, 600, 3_200);
      const output = background ? between(r, 8, 24) : between(r, 180, 1_400);
      const read = background ? 0 : between(r, 4_000, 42_000);
      const write = background ? 0 : between(r, 0, 3_600);
      const cancelled = n % 13 === 0;
      // Every third run is on an API key, so the money section has something to show.
      const keyed = !background && !cancelled && n % 3 === 0;
      const cost = costOf(input, output, read, write) / (background ? 4 : 1);
      const reconciliation = cancelled ? 'otel_only' : n % 11 === 0 ? 'mismatch' : n % 5 === 0 ? 'result_only' : 'match';
      const run: UsageRun = {
        runId: `sample-run-${n}`,
        startedAt: at.toISOString(),
        endedAt: new Date(at.getTime() + between(r, 4, 90) * 1000).toISOString(),
        status: cancelled ? 'cancelled' : 'done',
        engine: keyed ? KEYED[n % 2] ?? 'openai' : 'claude',
        model: keyed ? KEYED_MODELS[n % 2] ?? null : background ? 'claude-haiku-4-5' : cancelled ? null : (MODELS[n % MODELS.length] ?? null),
        purpose: background ? 'background' : 'foreground',
        botId: botIds.length === 0 || n % 4 === 0 ? null : (botIds[n % botIds.length] ?? null),
        inputTokens: input,
        outputTokens: output,
        cacheReadTokens: read,
        cacheWriteTokens: write,
        tokens: input + output + read + write,
        costUsd: cost,
        costSource: cancelled ? 'otel' : 'result',
        otelCostUsd:
          reconciliation === 'result_only'
            ? null
            : reconciliation === 'mismatch'
              ? Math.round(cost * 1.07 * 1e6) / 1e6
              : cost,
        reconciliation,
        costStatus: cancelled ? 'estimated' : 'reported',
        planUnits: [],
        listPriceUsd: null,
      };
      (byThread[threadId] ??= []).push(run);
      all.push(run);
    }
  });

  const daily = (count: number): UsageDayView[] =>
    Array.from({ length: count }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (count - 1 - i), 12);
      const day = localDay(d.toISOString()) ?? '';
      const runs = all.filter((x) => localDay(x.startedAt) === day);
      const sum = (pick: (x: UsageRun) => number) => runs.reduce((s, x) => s + pick(x), 0);
      const nano = (pick: (x: UsageRun) => number) => Math.round(sum((x) => Math.round(pick(x) * 1e9))) / 1e9;
      return {
        day,
        tokens: sum((x) => x.tokens),
        inputTokens: sum((x) => x.inputTokens),
        outputTokens: sum((x) => x.outputTokens),
        cacheReadTokens: sum((x) => x.cacheReadTokens),
        cacheWriteTokens: sum((x) => x.cacheWriteTokens),
        costUsd: nano((x) => x.costUsd ?? 0),
        backgroundCostUsd: nano((x) => (x.purpose === 'background' ? (x.costUsd ?? 0) : 0)),
        runs: runs.length,
        costEstimated: runs.some((x) => x.costStatus === 'estimated'),
        uncostedRuns: runs.filter((x) => x.costStatus === 'unknown').length,
      };
    });

  const nanoSum = (xs: readonly UsageRun[], pick: (x: UsageRun) => number) =>
    Math.round(xs.reduce((s, x) => s + Math.round(pick(x) * 1e9), 0)) / 1e9;
  const inDays = (count: number, endBack = 0) => {
    const days = new Set(
      Array.from({ length: count }, (_, i) =>
        localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - endBack - i, 12).toISOString()),
      ),
    );
    return all.filter((x) => days.has(localDay(x.startedAt)));
  };

  const bots = (count: number): UsageBotView[] => {
    const groups = new Map<string, UsageRun[]>();
    for (const x of inDays(count)) groups.set(x.botId ?? '', [...(groups.get(x.botId ?? '') ?? []), x]);
    return [...groups.entries()]
      .map(([id, xs]) => ({
        botId: id === '' ? null : id,
        runs: xs.length,
        tokens: xs.reduce((s, x) => s + x.tokens, 0),
        inputTokens: xs.reduce((s, x) => s + x.inputTokens, 0),
        outputTokens: xs.reduce((s, x) => s + x.outputTokens, 0),
        cacheReadTokens: xs.reduce((s, x) => s + x.cacheReadTokens, 0),
        cacheWriteTokens: xs.reduce((s, x) => s + x.cacheWriteTokens, 0),
        costUsd: nanoSum(xs, (x) => x.costUsd ?? 0),
        backgroundCostUsd: nanoSum(xs, (x) => (x.purpose === 'background' ? (x.costUsd ?? 0) : 0)),
        costEstimated: xs.some((x) => x.costStatus === 'estimated'),
        uncostedRuns: xs.filter((x) => x.costStatus === 'unknown').length,
      }))
      .sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens);
  };

  const week = (): UsageWeekView => {
    const current = inDays(7);
    const previous = inDays(7, 7);
    const day = (back: number) =>
      localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, 12).toISOString()) ?? '';
    return {
      from: day(6),
      to: day(0),
      costUsd: nanoSum(current, (x) => x.costUsd ?? 0),
      tokens: current.reduce((s, x) => s + x.tokens, 0),
      runs: current.length,
      costEstimated: current.some((x) => x.costStatus === 'estimated'),
      uncostedRuns: current.filter((x) => x.costStatus === 'unknown').length,
      previousCostUsd: nanoSum(previous, (x) => x.costUsd ?? 0),
      previousTokens: previous.reduce((s, x) => s + x.tokens, 0),
      capUsd: null,
    };
  };

  const engines = (count: number): UsageEngineView[] => {
    const groups = new Map<string, UsageRun[]>();
    for (const x of inDays(count)) {
      const key = JSON.stringify([x.engine, x.model ?? '']);
      groups.set(key, [...(groups.get(key) ?? []), x]);
    }
    return [...groups.values()]
      .map((xs) => ({
        engine: xs[0]?.engine ?? '',
        model: xs[0]?.model ?? '',
        runs: xs.length,
        costedRuns: xs.filter((x) => x.costStatus !== 'unknown').length,
        costUsd: nanoSum(xs, (x) => x.costUsd ?? 0),
        costEstimated: xs.some((x) => x.costStatus === 'estimated'),
      }))
      .sort((a, b) => (a.engine === b.engine ? (a.model < b.model ? -1 : 1) : a.engine < b.engine ? -1 : 1));
  };

  // P3-B12: one plan with room and one that hit its limit, as their tools last reported.
  const at = now.getTime();
  const plans = (): UsagePlanView[] => [
    { engine: 'claude', usedPercent: 62, windowMins: 300, resetsAt: at + 120 * 60_000, reportedAt: at - 20 * 60_000, limitedAt: null, limitedUntil: null, full: false },
    { engine: 'codex', usedPercent: 100, windowMins: 300, resetsAt: at + 70 * 60_000, reportedAt: at - 50 * 60_000, limitedAt: at - 50 * 60_000, limitedUntil: at + 70 * 60_000, full: true },
  ];

  const series = (count: number): UsageSeriesDayView[] =>
    daily(count).map((d, i) => {
      const prompt = d.inputTokens + d.cacheReadTokens + d.cacheWriteTokens;
      return {
        day: d.day,
        tokens: d.tokens,
        inputTokens: d.inputTokens,
        outputTokens: d.outputTokens,
        cacheReadTokens: d.cacheReadTokens,
        cacheWriteTokens: d.cacheWriteTokens,
        costUsd: d.costUsd,
        costEstimated: d.costEstimated,
        uncostedRuns: d.uncostedRuns,
        runs: d.runs,
        failedRuns: FAILED_BACK[count - 1 - i] ?? 0,
        cacheShare: prompt > 0 ? d.cacheReadTokens / prompt : null,
      };
    });

  const threads = (count: number): UsageThreadView[] => {
    const window = new Set(inDays(count).map((x) => x.runId));
    return Object.entries(byThread)
      .map(([threadId, xs]) => {
        const rows = xs.filter((x) => window.has(x.runId));
        const sum = (pick: (x: UsageRun) => number) => rows.reduce((s, x) => s + pick(x), 0);
        const input = sum((x) => x.inputTokens);
        const read = sum((x) => x.cacheReadTokens);
        const write = sum((x) => x.cacheWriteTokens);
        return {
          threadId,
          title: threadId,
          runs: rows.length,
          tokens: sum((x) => x.tokens),
          inputTokens: input,
          cacheReadTokens: read,
          cacheWriteTokens: write,
          cacheShare: input + read + write > 0 ? read / (input + read + write) : null,
        };
      })
      .filter((t) => t.runs > 0)
      .sort((a, b) => b.tokens - a.tokens || (a.threadId < b.threadId ? -1 : 1))
      .slice(0, 20);
  };

  return { runs: byThread, daily, bots, week, engines, plans, series, threads };
}
