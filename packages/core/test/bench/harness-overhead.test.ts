/**
 * D27 / P11-Q2, first part: Majarra's own cost per turn, measured with an engine that takes no
 * time, so everything left is the harness (orchestrator, rows, event fan-out, history). Real
 * engines (P9-B1) and the comparison with T3 Code and Hermes Agent build on this.
 *
 * Ceilings are generous so CI on any runner stays green; the numbers printed are the result.
 * `MAJARRA_BENCH_TURNS` raises the turn count for a longer local run.
 */
import { performance } from 'node:perf_hooks';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { HISTORY_MESSAGE_LIMIT, Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const TURNS = Number(process.env['MAJARRA_BENCH_TURNS'] ?? 300);
/** Text chunks per reply, like a short streamed answer. */
const CHUNKS = 40;
const REPLY_CHUNK = 'some word ';

/** Answers at once: every event is ready, so the measured time is the harness's own. */
class InstantEngine implements EngineAdapter {
  readonly id = 'instant';
  /** Characters of prompt plus history each turn handed the engine. */
  readonly contextChars: number[] = [];
  readonly historyTurns: number[] = [];
  detect = () => Promise.resolve({ state: 'ready' as const, version: 'instant' });
  send = (): Promise<void> => Promise.resolve();
  async *start(request: EngineRunRequest): AsyncGenerator<EngineEvent> {
    const history = request.history ?? [];
    this.historyTurns.push(history.length);
    this.contextChars.push(request.prompt.length + history.reduce((n, h) => n + h.text.length, 0));
    const runId = request.runId;
    for (let i = 0; i < CHUNKS; i++) yield { runId, seq: i, type: 'text_delta', text: REPLY_CHUNK };
    yield { runId, seq: CHUNKS, type: 'usage', inputTokens: 100, outputTokens: 40 };
    yield { runId, seq: CHUNKS + 1, type: 'result', status: 'completed' };
  }
}

function quantile(sorted: readonly number[], q: number): number {
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[i] ?? 0;
}

const ms = (n: number): string => n.toFixed(2);

let db: DatabaseSync;
let threads: ThreadStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
});
afterEach(() => db.close());

describe('harness overhead (D27)', () => {
  it('a warm turn costs the harness a few milliseconds, and the context it sends stays bounded', async () => {
    const engine = new InstantEngine();
    let events = 0;
    const orch = new Orchestrator({ db, threads, engine, onEvent: () => (events += 1) });
    const threadId = threads.create({ title: 'bench' }).id;
    const prompt = 'Summarise the report, then suggest three next steps. '.repeat(10);

    const times: number[] = [];
    for (let i = 0; i < TURNS; i++) {
      const t0 = performance.now();
      const outcome = await orch.send({ threadId, text: prompt }).done;
      times.push(performance.now() - t0);
      expect(outcome).toBe('done');
    }

    const warm = times.slice(1).sort((a, b) => a - b);
    const p50 = quantile(warm, 0.5);
    const p95 = quantile(warm, 0.95);
    const rows = (table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    const replyChars = REPLY_CHUNK.length * CHUNKS;
    const turnChars = prompt.length + replyChars;
    const lastContext = engine.contextChars.at(-1) ?? 0;

    // The printed table is the benchmark's output (docs/bench/harness-overhead.md).
    // eslint-disable-next-line no-console
    console.log(
      [
        `harness overhead, ${TURNS} turns on one thread (${process.platform} ${process.arch}, node ${process.versions.node})`,
        `| metric | value |`,
        `|---|---|`,
        `| first turn | ${ms(times[0] ?? 0)} ms |`,
        `| warm turn p50 | ${ms(p50)} ms |`,
        `| warm turn p95 | ${ms(p95)} ms |`,
        `| warm turn max | ${ms(warm.at(-1) ?? 0)} ms |`,
        `| events to the window per turn | ${(events / TURNS).toFixed(1)} (engine sent ${CHUNKS + 2}) |`,
        `| rows per turn: message / run / usage_event | ${rows('message') / TURNS} / ${rows('run') / TURNS} / ${rows('usage_event') / TURNS} |`,
        `| history turns sent on the last turn | ${engine.historyTurns.at(-1) ?? 0} (cap ${HISTORY_MESSAGE_LIMIT}) |`,
        `| context chars on the last turn | ${lastContext} (${(lastContext / turnChars).toFixed(1)} turns' worth) |`,
      ].join('\n'),
    );

    // Deltas are merged into frames: the window gets far fewer events than the engine sent.
    expect(events / TURNS).toBeLessThan(CHUNKS);
    expect(rows('run')).toBe(TURNS);
    // History is capped, so a long thread does not grow every request without end.
    expect(Math.max(...engine.historyTurns)).toBeLessThanOrEqual(HISTORY_MESSAGE_LIMIT);
    expect(lastContext).toBeLessThanOrEqual(prompt.length + HISTORY_MESSAGE_LIMIT * Math.max(prompt.length, replyChars));
    // Generous ceiling for shared CI runners; the printed numbers are the measurement.
    expect(p95).toBeLessThan(50);
  }, 120_000);
});
