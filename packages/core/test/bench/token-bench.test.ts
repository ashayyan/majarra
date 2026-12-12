/**
 * P9-B1: the token bench reads its numbers from the usage ledger. Here it runs over recorded
 * Claude Code streams (the replay CLI on the real stdio protocol), and every CSV total must equal
 * the `usage` events those streams produced.
 */
import type { EngineEvent, EngineInput } from '@majarra/shared';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ALL_TECHNIQUES_OFF,
  BENCH_CSV_COLUMNS,
  BENCH_TASKS,
  TOKEN_TECHNIQUES,
  benchCsv,
  finishedBy,
  runTokenBench,
  summarizeBench,
  type BenchRow,
  type BenchTask,
} from '../../src/bench/token-bench.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { closeReplayAdapters, replayAdapter } from '../claude/replay.js';

afterEach(closeReplayAdapters);

/** Passes the engine's stream through and keeps every usage event, per run. */
class TapEngine implements EngineAdapter {
  readonly usage = new Map<string, Extract<EngineEvent, { type: 'usage' }>[]>();
  constructor(readonly inner: EngineAdapter) {}
  get id(): string {
    return this.inner.id;
  }
  detect = () => this.inner.detect();
  send = (runId: string, input: EngineInput) => this.inner.send(runId, input);
  closeAll = () => this.inner.closeAll?.() ?? Promise.resolve();
  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    for await (const event of this.inner.start(request, signal)) {
      if (event.type === 'usage') this.usage.set(request.runId, [...(this.usage.get(request.runId) ?? []), event]);
      yield event;
    }
  }
}

const SCENARIO: Record<string, string> = { a: 'plain', b: 'tool_call', c: 'partial', d: 'approval' };
const task = (id: string, lang: 'en' | 'ar'): BenchTask => ({ id, lang, prompt: `task ${id}`, expect: ['the'] });

async function benchOverReplay(tasks: readonly BenchTask[], repeats = 1) {
  const taps: TapEngine[] = [];
  const approvals: string[] = [];
  const rows = await runTokenBench({
    tasks,
    repeats,
    variants: [
      { name: 'baseline', techniques: ALL_TECHNIQUES_OFF },
      { name: 'trim', techniques: { ...ALL_TECHNIQUES_OFF, outputTrim: true } },
    ],
    promptFor: (t) => `${t.prompt}\n${SCENARIO[t.id] ?? 'plain'}`,
    setup: (_task, _flags, onApproval) => {
      const db = openDatabase(':memory:');
      runMigrations(db);
      const threads = new ThreadStore(db);
      const engine = new TapEngine(replayAdapter());
      taps.push(engine);
      const orchestrator = new Orchestrator({
        db,
        threads,
        engine,
        onEvent: ({ event }) => {
          if (event.type === 'approval_request') {
            approvals.push(event.approvalId);
            onApproval(event.approvalId);
          }
        },
      });
      return Promise.resolve({
        db,
        threads,
        orchestrator,
        engine,
        close: async () => {
          await engine.closeAll();
          db.close();
        },
      });
    },
  });
  return { rows, taps, approvals };
}

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

describe('token bench (P9-B1)', () => {
  it('the CSV totals equal the usage events of the recorded streams, run by run', async () => {
    const { rows, taps } = await benchOverReplay([task('a', 'en'), task('b', 'ar'), task('c', 'en')]);
    expect(rows).toHaveLength(6);

    const streamed = new Map<string, Extract<EngineEvent, { type: 'usage' }>[]>();
    for (const tap of taps) for (const [runId, events] of tap.usage) streamed.set(runId, events);

    for (const row of rows) {
      expect(row.outcome).toBe('done');
      expect(row.runId).not.toBeNull();
      const events = streamed.get(row.runId ?? '') ?? [];
      expect(events.length).toBeGreaterThan(0);
      expect(row.inputTokens).toBe(sum(events.map((e) => e.inputTokens)));
      expect(row.outputTokens).toBe(sum(events.map((e) => e.outputTokens)));
      expect(row.cacheReadTokens).toBe(sum(events.map((e) => e.cacheReadTokens ?? 0)));
      expect(row.cacheWriteTokens).toBe(sum(events.map((e) => e.cacheWriteTokens ?? 0)));
      expect(row.engine).toBe('claude');
    }

    // The recorded plain stream's result line, as Claude Code wrote it.
    const plain = rows.find((r) => r.taskId === 'a');
    expect(plain).toMatchObject({ inputTokens: 2, outputTokens: 15, cacheReadTokens: 649, cacheWriteTokens: 2419 });

    // And the CSV carries the same numbers: parse it back and total each column.
    const csv = benchCsv(rows);
    const [header, ...lines] = csv.trimEnd().split('\n');
    expect(header?.split(',')).toEqual([...BENCH_CSV_COLUMNS]);
    const col = (name: string): number => BENCH_CSV_COLUMNS.indexOf(name as (typeof BENCH_CSV_COLUMNS)[number]);
    const total = (name: string): number => sum(lines.map((l) => Number(l.split(',')[col(name)])));
    const all = [...streamed.values()].flat();
    expect(total('input_tokens')).toBe(sum(all.map((e) => e.inputTokens)));
    expect(total('output_tokens')).toBe(sum(all.map((e) => e.outputTokens)));
    expect(total('cache_read_tokens')).toBe(sum(all.map((e) => e.cacheReadTokens ?? 0)));
    expect(total('cache_write_tokens')).toBe(sum(all.map((e) => e.cacheWriteTokens ?? 0)));
    // Flags are recorded per row as 0/1.
    expect(lines.filter((l) => l.split(',')[col('outputTrim')] === '1')).toHaveLength(3);
  }, 60_000);

  it('denies every approval the engine asks for, and still records the run', async () => {
    const { rows, approvals } = await benchOverReplay([task('d', 'en')]);
    expect(approvals.length).toBe(2);
    // The replay CLI answers a deny with the recorded denied stream (approval-deny.jsonl).
    for (const row of rows) {
      expect(row).toMatchObject({ outcome: 'done', inputTokens: 4, outputTokens: 154, cacheReadTokens: 4843, cacheWriteTokens: 5004 });
    }
  }, 60_000);

  it('summaries add up per variant and give the cache-read share of the input side', () => {
    const base = {
      lang: 'en' as const,
      repeat: 1,
      runId: 'r',
      engine: 'claude',
      model: null,
      techniques: ALL_TECHNIQUES_OFF,
      outcome: 'done',
      costUsd: null,
      ms: 10,
    };
    const rows: BenchRow[] = [
      { ...base, variant: 'v1', taskId: 't1', finished: true, inputTokens: 10, outputTokens: 5, cacheReadTokens: 60, cacheWriteTokens: 30 },
      { ...base, variant: 'v1', taskId: 't2', finished: false, inputTokens: 0, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
      { ...base, variant: 'v2', taskId: 't1', finished: true, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    ];
    expect(summarizeBench(rows)).toEqual([
      { variant: 'v1', runs: 2, finished: 1, inputTokens: 10, outputTokens: 10, cacheReadTokens: 60, cacheWriteTokens: 30, cacheReadShare: 0.6 },
      { variant: 'v2', runs: 1, finished: 1, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheReadShare: 0 },
    ]);
  });

  it('quotes CSV cells that need it and leaves an unknown cost empty', () => {
    const csv = benchCsv([
      {
        variant: 'a,"b"',
        taskId: 't',
        lang: 'ar',
        repeat: 2,
        runId: 'r',
        engine: 'codex',
        model: null,
        techniques: { ...ALL_TECHNIQUES_OFF, cacheStable: true },
        outcome: 'done',
        finished: true,
        inputTokens: 1,
        outputTokens: 2,
        cacheReadTokens: 3,
        cacheWriteTokens: 4,
        costUsd: null,
        ms: 12.6,
      },
    ]);
    expect(csv.split('\n')[1]).toBe('"a,""b""",t,ar,2,codex,,1,0,0,0,done,1,1,2,3,4,,13');
  });

  it('the fixed list has ten tasks, five in Arabic, each with a marker', () => {
    expect(BENCH_TASKS).toHaveLength(10);
    expect(BENCH_TASKS.filter((t) => t.lang === 'ar')).toHaveLength(5);
    expect(new Set(BENCH_TASKS.map((t) => t.id)).size).toBe(10);
    for (const t of BENCH_TASKS) expect(t.expect.length).toBeGreaterThan(0);
    expect(TOKEN_TECHNIQUES).toEqual(Object.keys(ALL_TECHNIQUES_OFF));
    const orders = BENCH_TASKS.find((t) => t.id === 'en-sum-orders');
    expect(orders && finishedBy(orders, 'The Riyadh total is 160.')).toBe(true);
    expect(orders && finishedBy(orders, 'I could not read it.')).toBe(false);
  });
});
