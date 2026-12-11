/**
 * P3-B11: what an engine says about a turn's cost reaches the ledger as it said it. A marked
 * estimate stays an estimate, plan units are kept without dollars, and a turn with no cost stays
 * unknown rather than $0.
 */
import type { DatabaseSync } from 'node:sqlite';
import { parseEngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import { UsageLedger } from '../../src/ledger/usage-ledger.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let ledger: UsageLedger;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  ledger = new UsageLedger({ db });
});
afterEach(() => {
  db.close();
});

const done = { kind: 'emit', event: { type: 'result', status: 'completed' } } as const;
const SCRIPTS: Record<string, FakeScript> = {
  estimated: [{ kind: 'emit', event: { type: 'usage', inputTokens: 10, outputTokens: 5, costUsd: 0.04, costEstimated: true } }, done],
  units: [
    { kind: 'emit', event: { type: 'usage', inputTokens: 10, outputTokens: 5, planUnits: { unit: 'premium_request', amount: 1 } } },
    { kind: 'emit', event: { type: 'usage', inputTokens: 3, outputTokens: 2, planUnits: { unit: 'premium_request', amount: 1 } } },
    done,
  ],
  silent: [{ kind: 'emit', event: { type: 'usage', inputTokens: 10, outputTokens: 5 } }, done],
};

const orchestrator = (script: string): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine: new FakeEngine({ scripts: { plain: SCRIPTS[script] ?? [] } }),
    onEvent: () => {},
    onRunEnded: ({ runId }) => ledger.runChanged(runId),
  });

async function runOnce(script: string): Promise<string> {
  const threadId = threads.create({ title: script }).id;
  const run = orchestrator(script).send({ threadId, text: 'go' });
  expect(await run.done).toBe('done');
  return threadId;
}

describe('engine cost marks reach the ledger (P3-B11)', () => {
  it('keeps an estimate marked as one', async () => {
    const [run] = ledger.runs(await runOnce('estimated'));
    expect(run).toMatchObject({ costUsd: 0.04, costStatus: 'estimated', planUnits: [] });
    expect(ledger.today().costEstimated).toBe(true);
  });

  it('sums plan units and leaves the dollars unknown', async () => {
    const [run] = ledger.runs(await runOnce('units'));
    expect(run).toMatchObject({ costUsd: null, costStatus: 'unknown', planUnits: [{ unit: 'premium_request', amount: 2 }] });
    expect(ledger.today()).toMatchObject({ costUsd: 0, uncostedRuns: 1, planUnits: [{ engine: 'fake', unit: 'premium_request', amount: 2 }] });
  });

  it('a turn with no cost is unknown, never $0', async () => {
    const [run] = ledger.runs(await runOnce('silent'));
    expect(run).toMatchObject({ costUsd: null, costStatus: 'unknown' });
  });

  it('the event contract refuses an estimate with no cost, and units it does not know', () => {
    const base = { runId: 'r', seq: 0, type: 'usage', inputTokens: 1, outputTokens: 1 };
    expect(parseEngineEvent({ ...base, costEstimated: true }).ok).toBe(false);
    expect(parseEngineEvent({ ...base, costEstimated: false, costUsd: 1 }).ok).toBe(false);
    expect(parseEngineEvent({ ...base, planUnits: { unit: 'tokens', amount: 1 } }).ok).toBe(false);
    expect(parseEngineEvent({ ...base, planUnits: { unit: 'acu', amount: -1 } }).ok).toBe(false);
    expect(parseEngineEvent({ ...base, costUsd: 0.1, costEstimated: true, planUnits: { unit: 'acu', amount: 0.25 } }).ok).toBe(true);
  });
});
