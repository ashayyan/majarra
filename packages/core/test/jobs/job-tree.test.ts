/**
 * Agents (owner, 2026-12-19): goal mode plans a multi-part ask as one task with subtasks, works the
 * subtasks before the task they make up, records who does each, and with Goal mode on keeps a
 * failing step going much longer before it asks.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EngineEvent, EngineEventBody } from '@majarra/shared';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { EvidenceChecker } from '../../src/jobs/evidence.js';
import { itemPrompt, planPrompt, readSignal } from '../../src/jobs/job-protocol.js';
import { GOAL_MODE_ATTEMPTS, JobRunner, nextItem } from '../../src/jobs/job-runner.js';
import type { JobItem } from '../../src/jobs/job-store.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

class ScriptEngine implements EngineAdapter {
  readonly id = 'script';
  readonly prompts: string[] = [];
  constructor(readonly handler: (prompt: string) => string) {}
  detect = () => Promise.resolve({ state: 'ready' as const });
  send = (): Promise<void> => Promise.resolve();
  async *start(request: EngineRunRequest): AsyncIterable<EngineEvent> {
    this.prompts.push(request.prompt);
    let seq = 0;
    const ev = (body: EngineEventBody): EngineEvent => ({ runId: request.runId, seq: seq++, ...body }) as EngineEvent;
    yield ev({ type: 'text_delta', text: this.handler(request.prompt) });
    yield ev({ type: 'result', status: 'completed' });
  }
}

const fence = (kind: string, body: unknown): string => `\n\`\`\`majarra-${kind}\n${JSON.stringify(body)}\n\`\`\``;
const stepOf = (prompt: string): number | null => {
  const m = /^Step (\d+) of/m.exec(prompt);
  return m ? Number(m[1]) - 1 : null;
};

/** "Do 1 to 8": one task for the whole (proved by its subtasks), eight subtasks, each with a file. */
const EIGHT = [
  { title: 'Do the eight things', by: 'helpers' },
  ...Array.from({ length: 8 }, (_, i) => ({ title: `Thing ${String(i + 1)}`, evidence: { kind: 'file', path: `out/${String(i + 1)}.md` }, parent: 0, by: 'self' })),
  { title: 'Write the summary', evidence: { kind: 'file', path: 'out/summary.md' } },
];

let db: DatabaseSync;
let threads: ThreadStore;
let threadId: string;
let work: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  threadId = threads.create({ title: 'tree' }).id;
  work = mkdtempSync(path.join(tmpdir(), 'majarra-tree-'));
});
afterEach(() => db.close());

function runnerFor(engine: ScriptEngine) {
  const orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined });
  return new JobRunner({ db, orchestrator, checker: new EvidenceChecker({ workspaceDirs: [work], fetch: () => Promise.resolve({ status: 200 }) }), busyWaitMs: 1 });
}

const item = (position: number, over: Partial<JobItem> = {}): JobItem => ({
  position,
  title: `S${String(position)}`,
  evidence: { kind: 'file', path: 'x' },
  status: 'open',
  attempts: 0,
  lastFailure: null,
  proof: null,
  needs: [],
  pays: false,
  waitSince: null,
  parent: null,
  by: null,
  ...over,
});

describe('plans as trees (agents)', () => {
  it('reads a nested plan, and refuses a subtask before its task', () => {
    const signal = readSignal(`Plan:${fence('plan', EIGHT)}`);
    expect(signal.kind).toBe('plan');
    if (signal.kind !== 'plan') return;
    expect(signal.plan).toHaveLength(10);
    expect(signal.plan.filter((s) => s.parent === 0)).toHaveLength(8);
    expect(signal.plan[0]?.evidence).toBeUndefined();
    expect(readSignal(fence('plan', [{ title: 'Sub', evidence: { kind: 'file', path: 'a' }, parent: 1 }, { title: 'Task' }]))).toEqual({ kind: 'none' });
  });

  it('works the subtasks first, then the task they prove, then the rest', () => {
    const items = [item(0, { evidence: null }), item(1, { parent: 0 }), item(2, { parent: 0 }), item(3)];
    expect(nextItem(items)?.position).toBe(1);
    expect(nextItem([items[0] as JobItem, item(1, { parent: 0, status: 'done' }), item(2, { parent: 0, status: 'done' }), items[3] as JobItem])?.position).toBe(0);
    // A failed subtask holds its task back; nothing else can go on before it.
    expect(nextItem([item(0, { evidence: null }), item(1, { parent: 0, status: 'failed' })])).toBeUndefined();
  });

  it('"do 1 to 8" runs as one task with eight subtasks, each checked, and the task passes once they all did', async () => {
    mkdirSync(path.join(work, 'out'), { recursive: true });
    // Each step writes the file its check looks for.
    const writing = new ScriptEngine((prompt) => {
      const step = stepOf(prompt);
      if (step === null) return `Plan:${fence('plan', EIGHT)}`;
      writeFileSync(path.join(work, step === 9 ? 'out/summary.md' : `out/${String(step)}.md`), 'x');
      return `Done.${fence('done', {})}`;
    });
    const runner = runnerFor(writing);
    const job = runner.start({ threadId, goal: 'Do 1, 2, 3, 4, 5, 6, 7 and 8, then sum up' });
    await runner.idle();
    const end = runner.store.get(job.id);
    expect(end?.status).toBe('done');
    expect(end?.items).toHaveLength(10);
    expect(end?.items[0]).toMatchObject({ evidence: null, parent: null, by: 'helpers', status: 'done', proof: 'all 8 subtasks passed' });
    expect(end?.items.slice(1, 9).every((i) => i.parent === 0 && i.by === 'self' && i.status === 'done')).toBe(true);
    // The task proved by its subtasks takes no turn of its own: 1 planning turn and 9 step turns.
    expect(writing.prompts).toHaveLength(10);
    const order = writing.prompts.map(stepOf).filter((s): s is number => s !== null);
    expect(order).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // A subtask's turn names its task; a step planned for helpers says how to hand it out.
    expect(writing.prompts[1]).toMatch(/It is a subtask of: Do the eight things/);
  });

  it('tells the plan how to make subtasks, and a helpers step how to use them', () => {
    const plan = planPrompt('Do 1 to 8', []);
    expect(plan).toMatch(/one task for the whole and a subtask for each part/);
    expect(plan).toMatch(/"by": "helpers"/);
    expect(plan).toMatch(/at most 60 steps/);
    const step = itemPrompt({ goal: 'g', title: 't', evidence: { kind: 'file', path: 'a' }, position: 1, total: 3, task: 'Big task', by: 'helpers', persist: true });
    expect(step).toMatch(/subtask of: Big task/);
    expect(step).toMatch(/team__delegate/);
    expect(step).toMatch(/Goal mode is on/);
    expect(itemPrompt({ goal: 'g', title: 't', evidence: { kind: 'file', path: 'a' }, position: 0, total: 1 })).not.toMatch(/Goal mode|subtask of|team__delegate/);
  });

  it('keeps a plan tree across a restart of the store, and the migration goes down and up', () => {
    const runner = runnerFor(new ScriptEngine(() => ''));
    const job = runner.store.create({ threadId, goal: 'g', persist: true });
    runner.store.setPlan(job.id, [
      { title: 'Task' },
      { title: 'Sub', evidence: { kind: 'file', path: 'a' }, parent: 0, by: 'helpers' },
    ]);
    const read = runner.store.get(job.id);
    expect(read?.persist).toBe(true);
    expect(read?.items.map((i) => [i.evidence, i.parent, i.by])).toEqual([
      [null, null, null],
      [{ kind: 'file', path: 'a' }, 0, 'helpers'],
    ]);
    migrateDown(db, 54);
    const cols = (db.prepare('PRAGMA table_info(goal_item)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).not.toContain('parent');
    runMigrations(db);
    expect((db.prepare('PRAGMA table_info(thread)').all() as { name: string }[]).map((c) => c.name)).toContain('helpers_per_task');
  });
});

describe('Goal mode (agents)', () => {
  const failing = () =>
    new ScriptEngine((prompt) => {
      if (stepOf(prompt) === null) return `Plan:${fence('plan', [{ title: 'Never there', evidence: { kind: 'file', path: 'never.md' } }])}`;
      return `Done.${fence('done', {})}`;
    });

  it('without it, a step that keeps failing asks the person after 3 tries', async () => {
    const runner = runnerFor(failing());
    const job = runner.start({ threadId, goal: 'g' });
    await runner.idle();
    expect(runner.store.get(job.id)).toMatchObject({ status: 'blocked', persist: false, block: { kind: 'stuck' } });
    expect(runner.store.get(job.id)?.items[0]?.attempts).toBe(3);
  });

  it(`with it, the step gets ${String(GOAL_MODE_ATTEMPTS)} tries with a new approach each, and every try says goal mode is on`, async () => {
    const engine = failing();
    const runner = runnerFor(engine);
    const job = runner.start({ threadId, goal: 'g', persist: true });
    await runner.idle();
    const end = runner.store.get(job.id);
    expect(end).toMatchObject({ status: 'blocked', persist: true, block: { kind: 'stuck' } });
    expect(end?.items[0]?.attempts).toBe(GOAL_MODE_ATTEMPTS);
    expect(end?.block?.question).toMatch(new RegExp(`after ${String(GOAL_MODE_ATTEMPTS)} tries`));
    const steps = engine.prompts.filter((p) => stepOf(p) !== null);
    expect(steps).toHaveLength(GOAL_MODE_ATTEMPTS);
    expect(steps.every((p) => /Goal mode is on/.test(p))).toBe(true);
  });

  it('with it, a step that needs the person still stops and asks', async () => {
    const engine = new ScriptEngine((prompt) => {
      if (stepOf(prompt) === null) return `Plan:${fence('plan', [{ title: 'Sign in', evidence: { kind: 'file', path: 'x.md' } }])}`;
      return `I need you.${fence('blocked', { kind: 'login', question: 'Please sign in to the shop.' })}`;
    });
    const runner = runnerFor(engine);
    const job = runner.start({ threadId, goal: 'g', persist: true });
    await runner.idle();
    expect(runner.store.get(job.id)).toMatchObject({ status: 'blocked', block: { kind: 'login' } });
  });
});
