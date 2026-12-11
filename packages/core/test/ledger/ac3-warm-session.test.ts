/**
 * PLAN AC3 (P1-B5): on a multi-turn warm Claude session, the ledger's tokens equal the runs' own
 * stream-json `result` usage exactly, and Claude Code's OTel cost agrees within ±2%. Wired as main
 * wires it: orchestrator → ledger on run end, OTLP receiver → ledger on late OTel rows.
 */
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UsageLedger } from '../../src/ledger/usage-ledger.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { startOtlpReceiver, type OtlpReceiver } from '../../src/telemetry/otlp-receiver.js';
import { closeReplayAdapters, replayAdapter } from '../claude/replay.js';

/** The recorded result line every `plain` turn replays: its usage is the truth for one turn. */
const RESULT = JSON.parse(
  readFileSync(fileURLToPath(new URL('../fixtures/claude/plain.jsonl', import.meta.url)), 'utf8')
    .trim()
    .split('\n')
    .at(-1) ?? '{}',
) as {
  total_cost_usd: number;
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number };
};
const TURNS = 3;

let db: DatabaseSync;
let threads: ThreadStore;
let receiver: OtlpReceiver;
let ledger: UsageLedger;
let otelTold: (string | null)[];
let updates: number;

beforeEach(async () => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  ledger = new UsageLedger({ db });
  otelTold = [];
  updates = 0;
  receiver = await startOtlpReceiver({
    db,
    onUsage: (runId) => {
      otelTold.push(runId);
      ledger.runChanged(runId);
      updates += 1;
    },
  });
});

afterEach(async () => {
  await closeReplayAdapters();
  await receiver.close();
  db.close();
});

async function waitFor(ok: () => boolean, ms = 5_000): Promise<void> {
  const until = Date.now() + ms;
  while (!ok() && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
}

const otelRowsFor = (runId: string): number =>
  (db.prepare("SELECT COUNT(*) AS n FROM usage_event WHERE run_id = ? AND source = 'otel'").get(runId) as { n: number }).n;

describe('AC3: ledger on a warm multi-turn Claude session', () => {
  it('equals the recorded result usage exactly, with OTel within ±2% and never added', async () => {
    const ended: string[] = [];
    const orch = new Orchestrator({
      db,
      threads,
      engine: replayAdapter({ telemetry: receiver }),
      onEvent: () => undefined,
      onRunEnded: ({ runId }) => {
        ended.push(runId);
        ledger.runChanged(runId);
        updates += 1;
      },
    });
    const threadId = threads.create({ title: 'AC3' }).id;
    const runIds: string[] = [];
    for (let i = 0; i < TURNS; i += 1) {
      const started = orch.send({ threadId, text: 'plain' });
      await expect(started.done).resolves.toBe('done');
      runIds.push(started.runId);
      // OTel lands after the result: the ledger rolls the run up again when it does.
      await waitFor(() => otelRowsFor(started.runId) > 0);
    }
    expect(ended).toEqual(runIds);
    expect(otelTold).toEqual(runIds);

    // One warm process served every turn (ADR 0001), so its cost is a running total the mapper
    // turned into per-turn deltas.
    const warm = db.prepare('SELECT warm FROM run ORDER BY started_at, rowid').all() as { warm: number }[];
    expect(warm.map((w) => w.warm)).toEqual([0, 1, 1]);

    const recorded = db
      .prepare(
        `SELECT SUM(input_tokens) AS i, SUM(output_tokens) AS o, SUM(cache_read_tokens) AS cr,
                SUM(cache_write_tokens) AS cw, COUNT(*) AS n
         FROM usage_event WHERE source = 'result'`,
      )
      .get() as { i: number; o: number; cr: number; cw: number; n: number };
    expect(recorded.n).toBe(TURNS);

    const perTurn = RESULT.usage;
    const runs = ledger.runs(threadId);
    expect(runs.map((r) => r.runId)).toEqual(runIds);
    for (const r of runs) {
      expect(r).toMatchObject({
        inputTokens: perTurn.input_tokens,
        outputTokens: perTurn.output_tokens,
        cacheReadTokens: perTurn.cache_read_input_tokens,
        cacheWriteTokens: perTurn.cache_creation_input_tokens,
        costUsd: RESULT.total_cost_usd,
        costSource: 'result',
        reconciliation: 'match',
      });
      expect(Math.abs((r.otelCostUsd ?? 0) - RESULT.total_cost_usd)).toBeLessThanOrEqual(RESULT.total_cost_usd * 0.02);
    }

    const sum = (pick: (r: (typeof runs)[number]) => number): number => runs.reduce((a, r) => a + pick(r), 0);
    expect(sum((r) => r.inputTokens)).toBe(recorded.i);
    expect(sum((r) => r.outputTokens)).toBe(recorded.o);
    expect(sum((r) => r.cacheReadTokens)).toBe(recorded.cr);
    expect(sum((r) => r.cacheWriteTokens)).toBe(recorded.cw);

    const tokens = recorded.i + recorded.o + recorded.cr + recorded.cw;
    expect(tokens).toBe(
      TURNS * (perTurn.input_tokens + perTurn.output_tokens + perTurn.cache_read_input_tokens + perTurn.cache_creation_input_tokens),
    );
    expect(ledger.today()).toEqual({
      tokens,
      costUsd: Math.round(TURNS * RESULT.total_cost_usd * 1e9) / 1e9,
      backgroundCostUsd: 0,
      capUsd: null,
      costEstimated: false,
      uncostedRuns: 0,
      planUnits: [],
    });
    const [day] = ledger.daily(1);
    expect(day).toMatchObject({ tokens, runs: TURNS, inputTokens: recorded.i, outputTokens: recorded.o });
    expect(updates).toBe(2 * TURNS);
  });
});
