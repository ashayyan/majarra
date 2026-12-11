/**
 * Sample usage ledger for the dev page and tests (P1-F3): two weeks of runs over the sample
 * threads, and the days rolled up from those same runs, so the bars, the table and the header
 * agree the way the real ledger does. Only mockBridge imports this (dev page and tests).
 */
import type { UsageDayView, UsageRun } from './api';
import { localDay } from './format';

export interface SampleUsage {
  /** Runs per thread id, oldest first (usage.runs). */
  runs: Readonly<Record<string, readonly UsageRun[]>>;
  /** usage.daily for `count` days ending today, oldest first. */
  daily: (count: number) => UsageDayView[];
}

/** Runs per day, oldest (13 days ago) to today. Two quiet days on the weekend. */
const RUNS_PER_DAY = [2, 0, 3, 1, 4, 0, 0, 2, 5, 3, 1, 6, 4, 3] as const;

const MODELS = ['claude-sonnet-4-5', 'claude-opus-4-5', 'claude-sonnet-4-5', 'claude-sonnet-4-5'] as const;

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

export function sampleUsage(threadIds: readonly string[], now: Date = new Date()): SampleUsage {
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
      const cost = costOf(input, output, read, write) / (background ? 4 : 1);
      const reconciliation = cancelled ? 'otel_only' : n % 11 === 0 ? 'mismatch' : n % 5 === 0 ? 'result_only' : 'match';
      const run: UsageRun = {
        runId: `sample-run-${n}`,
        startedAt: at.toISOString(),
        endedAt: new Date(at.getTime() + between(r, 4, 90) * 1000).toISOString(),
        status: cancelled ? 'cancelled' : 'done',
        engine: 'claude',
        model: background ? 'claude-haiku-4-5' : cancelled ? null : (MODELS[n % MODELS.length] ?? null),
        purpose: background ? 'background' : 'foreground',
        botId: null,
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

  return { runs: byThread, daily };
}
