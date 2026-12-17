import { describe, expect, it } from 'vitest';
import { MIN_SAMPLES, PERF_BUDGET, evaluatePerf, formatPerfMarkdown, perfFailures, type PerfMeasures } from '../perf-budget.js';

const many = (n: number, ms: number) => Array.from({ length: n }, () => ms);

const healthy: PerfMeasures = {
  coldStartMs: 1_500,
  threadSwitchMs: many(MIN_SAMPLES.threadSwitch, 60),
  streamFramesMs: many(120, 17),
  typingMs: many(MIN_SAMPLES.typing, 20),
  screenOpenMs: many(MIN_SAMPLES.screenOpen, 80),
};

describe('P7-Q1 UI performance budget', () => {
  it('passes healthy numbers, one line per measure', () => {
    const lines = evaluatePerf(healthy);
    expect(lines).toHaveLength(6);
    expect(perfFailures(lines)).toEqual([]);
    expect(formatPerfMarkdown(lines, 'linux x64')).toContain('PASS');
  });

  it('fails a slow thread switch, a janky stream, slow typing, a slow screen and a slow start', () => {
    const lines = evaluatePerf({
      coldStartMs: PERF_BUDGET.coldStartMs,
      threadSwitchMs: many(MIN_SAMPLES.threadSwitch, PERF_BUDGET.threadSwitchP95Ms + 1),
      streamFramesMs: [...many(100, 17), ...many(10, PERF_BUDGET.streamFrameP95Ms * 2), PERF_BUDGET.streamFrameMaxMs],
      typingMs: many(MIN_SAMPLES.typing, PERF_BUDGET.typingP95Ms),
      screenOpenMs: [...many(MIN_SAMPLES.screenOpen - 1, 50), PERF_BUDGET.screenOpenMaxMs + 5],
    });
    const failures = perfFailures(lines);
    expect(failures).toHaveLength(6);
    expect(failures[1]).toMatch(/^thread switch .*not under 600 ms/);
    expect(failures[2]).toMatch(/^frame time, 3 chats streaming: .*not under 100 ms/);
    expect(formatPerfMarkdown(lines, 'win32 x64')).toContain('FAIL');
  });

  it('one outlier frame does not fail the p95, only the worst-frame line when it is huge', () => {
    const lines = evaluatePerf({ ...healthy, streamFramesMs: [...many(119, 17), 300] });
    expect(perfFailures(lines)).toEqual([]);
  });

  it('too few samples, or none, fail instead of passing quietly', () => {
    const lines = evaluatePerf({ ...healthy, coldStartMs: Number.NaN, typingMs: many(3, 10), threadSwitchMs: [] });
    const failures = perfFailures(lines);
    expect(failures).toHaveLength(3);
    expect(failures.join('\n')).toContain('cold start to shell paint: not measured');
    expect(failures.join('\n')).toContain('typing latency');
  });
});
