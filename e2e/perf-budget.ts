// P7-Q1: the UI performance budget the Electron perf spec (tests/perf.spec.ts) enforces, kept free
// of Electron and Playwright so its pass and fail paths are unit-tested (unit/perf-budget.test.ts).
//
// Every limit is several times what a CI runner measures (docs/research/speed-pass-2026-12-17.md),
// so runner noise passes and a real regression (a lost virtualizer, a stream that renders per
// event, a screen that blocks on a big read) fails.

import { formatMs, percentile } from './speed-budget.js';

export interface PerfBudget {
  /** Process start of main to the shell's first paint in the renderer, cold, fresh profile. */
  readonly coldStartMs: number;
  /** Click on a chat in the sidebar to its newest message painted, p95; one chat has 1,000 messages. */
  readonly threadSwitchP95Ms: number;
  /** Frame-to-frame time while three chats stream at once, p95 and worst. */
  readonly streamFrameP95Ms: number;
  readonly streamFrameMaxMs: number;
  /** A key typed in the message box while three chats stream, to the frame that shows it, p95. */
  readonly typingP95Ms: number;
  /** Click on Settings or Connected apps to its title painted, worst of the opens (first open included). */
  readonly screenOpenMaxMs: number;
}

export const PERF_BUDGET: PerfBudget = Object.freeze({
  coldStartMs: 8_000,
  threadSwitchP95Ms: 600,
  streamFrameP95Ms: 100,
  streamFrameMaxMs: 1_000,
  typingP95Ms: 200,
  screenOpenMaxMs: 1_000,
});

/** What the spec measured; a missing number (NaN) fails its line. */
export interface PerfMeasures {
  readonly coldStartMs: number;
  readonly threadSwitchMs: readonly number[];
  readonly streamFramesMs: readonly number[];
  readonly typingMs: readonly number[];
  readonly screenOpenMs: readonly number[];
}

export interface PerfLine {
  readonly name: string;
  readonly measured: string;
  readonly value: number;
  readonly budget: number;
  readonly ok: boolean;
}

/** The fewest samples a line needs before its percentile means anything. */
export const MIN_SAMPLES = { threadSwitch: 10, streamFrames: 30, typing: 20, screenOpen: 4 } as const;

function line(name: string, measured: string, value: number, budget: number, enough = true): PerfLine {
  return { name, measured, value, budget, ok: enough && Number.isFinite(value) && value < budget };
}

/** One line per budget, in a fixed order. A line passes only with enough samples and under budget. */
export function evaluatePerf(m: PerfMeasures, budget: PerfBudget = PERF_BUDGET): PerfLine[] {
  const p95 = (s: readonly number[]) => percentile(s, 95);
  const max = (s: readonly number[]) => (s.length === 0 ? Number.NaN : Math.max(...s));
  return [
    line('cold start to shell paint', 'once', m.coldStartMs, budget.coldStartMs),
    line(
      'thread switch (1,000-message chat)',
      `p95 of ${m.threadSwitchMs.length}`,
      p95(m.threadSwitchMs),
      budget.threadSwitchP95Ms,
      m.threadSwitchMs.length >= MIN_SAMPLES.threadSwitch,
    ),
    line(
      'frame time, 3 chats streaming',
      `p95 of ${m.streamFramesMs.length}`,
      p95(m.streamFramesMs),
      budget.streamFrameP95Ms,
      m.streamFramesMs.length >= MIN_SAMPLES.streamFrames,
    ),
    line(
      'worst frame, 3 chats streaming',
      `max of ${m.streamFramesMs.length}`,
      max(m.streamFramesMs),
      budget.streamFrameMaxMs,
      m.streamFramesMs.length >= MIN_SAMPLES.streamFrames,
    ),
    line(
      'typing latency while streaming',
      `p95 of ${m.typingMs.length}`,
      p95(m.typingMs),
      budget.typingP95Ms,
      m.typingMs.length >= MIN_SAMPLES.typing,
    ),
    line(
      'open Settings / Connected apps',
      `max of ${m.screenOpenMs.length}`,
      max(m.screenOpenMs),
      budget.screenOpenMaxMs,
      m.screenOpenMs.length >= MIN_SAMPLES.screenOpen,
    ),
  ];
}

/** The lines that failed, as readable reasons; empty when the budget holds. */
export function perfFailures(lines: readonly PerfLine[]): string[] {
  return lines
    .filter((l) => !l.ok)
    .map((l) =>
      Number.isFinite(l.value)
        ? `${l.name}: ${formatMs(l.value)} (${l.measured}) is not under ${l.budget} ms`
        : `${l.name}: not measured (${l.measured})`,
    );
}

/** Markdown for $GITHUB_STEP_SUMMARY. */
export function formatPerfMarkdown(lines: readonly PerfLine[], platform: string): string {
  const ok = lines.every((l) => l.ok);
  return [
    `### UI performance budget (P7-Q1) on ${platform}: ${ok ? 'PASS' : 'FAIL'}`,
    '',
    '| measure | over | value | budget | |',
    '| --- | --- | ---: | ---: | --- |',
    ...lines.map((l) => `| ${l.name} | ${l.measured} | ${formatMs(l.value)} | < ${l.budget} ms | ${l.ok ? 'ok' : 'FAIL'} |`),
    '',
  ].join('\n');
}
