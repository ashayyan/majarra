/**
 * P11-F1: job.* handlers, the job.updated push and the kill switch, through the real store,
 * orchestrator and job runner. A scripted engine plays the bot.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  EvidenceChecker,
  JobRunner,
  Orchestrator,
  ThreadStore,
  openDatabase,
  runMigrations,
  type EngineAdapter,
  type EngineRunRequest,
  type Job,
} from '@majarra/core';
import { jobViewSchema, type EngineEvent, type EngineEventBody, type JobView } from '@majarra/shared';
import { createDefaultHandlers, toJobView } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';
import { createJobUpdatedSender, type PushTarget } from '../src/run-events.js';

type Reply = { readonly text: string; readonly hang?: boolean };

class ScriptEngine implements EngineAdapter {
  readonly id = 'script';
  readonly prompts: string[] = [];
  constructor(readonly handler: (prompt: string) => Reply) {}
  detect = () => Promise.resolve({ state: 'ready' as const });
  send = (): Promise<void> => Promise.resolve();
  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.prompts.push(request.prompt);
    const reply = this.handler(request.prompt);
    let seq = 0;
    const ev = (body: EngineEventBody): EngineEvent => ({ runId: request.runId, seq: seq++, ...body }) as EngineEvent;
    if (reply.hang) {
      await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }));
      yield ev({ type: 'result', status: 'cancelled' });
      return;
    }
    yield ev({ type: 'text_delta', text: reply.text });
    yield ev({ type: 'result', status: 'completed' });
  }
}

const fence = (kind: string, body: unknown): string => `\n\`\`\`majarra-${kind}\n${JSON.stringify(body)}\n\`\`\``;
const PLAN = fence('plan', [
  { title: 'Write the home page', evidence: { kind: 'file', path: 'site/index.html' } },
  { title: 'Write the about page', evidence: { kind: 'file', path: 'site/about.html' } },
]);

let db: DatabaseSync;
let threads: ThreadStore;
let work: string;
let threadId: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  threadId = threads.create({ title: 'Website' }).id;
  work = mkdtempSync(path.join(tmpdir(), 'majarra-job-ipc-'));
});
afterEach(() => db.close());

function setup(engine: ScriptEngine) {
  const orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined });
  const sent: unknown[] = [];
  const target: PushTarget = { isDestroyed: () => false, send: (_channel, payload) => sent.push(payload) };
  const push = createJobUpdatedSender(() => [target]);
  const runner = new JobRunner({
    db,
    orchestrator,
    checker: new EvidenceChecker({ workspaceDirs: [work] }),
    onChange: (job) => {
      const view = toJobView(job);
      if (view) push(view);
    },
  });
  const dispatch = createIpcDispatcher(
    createDefaultHandlers({
      appVersion: 't',
      threads,
      orchestrator,
      jobs: {
        start: (input) => runner.start(input),
        answer: (jobId, text, options) => runner.answer(jobId, text, options),
        cancel: (jobId) => runner.cancel(jobId),
        cancelAll: () => runner.cancelAll(),
        latestFor: (id) => runner.store.latestFor(id),
      },
    }),
  );
  return { runner, dispatch, sent };
}

const ok = <T>(res: unknown): T => {
  expect(res).toMatchObject({ ok: true });
  return (res as { data: T }).data;
};

describe('job.* (P11-F1)', () => {
  it('starts a job, pushes each change, and job.get shows it done with proof per step', async () => {
    mkdirSync(path.join(work, 'site'));
    const writer = new ScriptEngine((prompt) => {
      if (/Step 1 of/.test(prompt)) writeFileSync(path.join(work, 'site', 'index.html'), '<h1>Home</h1>');
      if (/Step 2 of/.test(prompt)) writeFileSync(path.join(work, 'site', 'about.html'), '<h1>About</h1>');
      return { text: /Step \d of/.test(prompt) ? 'Done.' : PLAN };
    });
    const { runner, dispatch, sent } = setup(writer);

    const started = ok<JobView>(await dispatch('job.start', { threadId, goal: 'Build me a two-page website', budgetUsd: 5 }));
    expect(started).toMatchObject({ threadId, goal: 'Build me a two-page website', status: 'planning', budgetUsd: 5, items: [] });
    await runner.idle();

    const view = ok<JobView>(await dispatch('job.get', { threadId }));
    expect(view.status).toBe('done');
    expect(view.items.map((i) => [i.title, i.status, i.attempts])).toEqual([
      ['Write the home page', 'done', 1],
      ['Write the about page', 'done', 1],
    ]);
    expect(view.items.every((i) => i.proof !== null)).toBe(true);
    // Every push passed the shared schema, and the last one is the finished job.
    expect(sent.length).toBeGreaterThanOrEqual(4);
    for (const p of sent) expect(jobViewSchema.safeParse(p).success).toBe(true);
    expect((sent.at(-1) as JobView).status).toBe('done');
    // A finished job does not block a new one on the same thread.
    ok<JobView>(await dispatch('job.start', { threadId, goal: 'Add a contact page' }));
    runner.cancelAll();
    await runner.idle();
  });

  it('refuses a second open job (JOB_OPEN) and an unknown thread (NOT_FOUND)', async () => {
    const { runner, dispatch } = setup(new ScriptEngine(() => ({ text: '', hang: true })));
    ok<JobView>(await dispatch('job.start', { threadId, goal: 'First' }));
    await expect(dispatch('job.start', { threadId, goal: 'Second' })).resolves.toMatchObject({ ok: false, error: { code: 'JOB_OPEN' } });
    await expect(dispatch('job.start', { threadId: '00000000-0000-4000-8000-00000000ffff', goal: 'x' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    await expect(dispatch('job.get', { threadId: '00000000-0000-4000-8000-00000000ffff' })).resolves.toEqual({ ok: true, data: null });
    runner.cancelAll();
    await runner.idle();
  });

  it('asks once on a payment block, and goes on after job.answer', async () => {
    let paid = false;
    const engine = new ScriptEngine((prompt) => {
      if (!/Step \d of/.test(prompt)) return { text: fence('plan', [{ title: 'Buy the domain', evidence: { kind: 'file', path: 'domain.txt' } }]) };
      if (!paid && !/I paid in the browser/.test(prompt)) {
        return { text: fence('blocked', { kind: 'payment', question: 'Buy example.com for $12 a year?', prepared: 'Cart ready at the registrar.' }) };
      }
      paid = true;
      writeFileSync(path.join(work, 'domain.txt'), 'example.com');
      return { text: 'Bought.' };
    });
    const { runner, dispatch } = setup(engine);
    const job = ok<JobView>(await dispatch('job.start', { threadId, goal: 'Get a domain for the site' }));
    await runner.idle();
    const blocked = ok<JobView>(await dispatch('job.get', { threadId }));
    expect(blocked.status).toBe('blocked');
    expect(blocked.block).toMatchObject({ kind: 'payment', question: 'Buy example.com for $12 a year?', position: 0 });

    expect(ok(await dispatch('job.answer', { jobId: job.id, text: 'Yes, I paid in the browser' }))).toEqual({ answered: true });
    await runner.idle();
    expect(ok<JobView>(await dispatch('job.get', { threadId })).status).toBe('done');
    // A finished job no longer waits on an answer.
    expect(ok(await dispatch('job.answer', { jobId: job.id, text: 'again' }))).toEqual({ answered: false });
    expect(ok(await dispatch('job.cancel', { jobId: job.id }))).toEqual({ cancelled: false });
  });

  it('a cap block is answered with a new budget', async () => {
    const engine = new ScriptEngine(() => ({ text: PLAN }));
    const { runner, dispatch } = setup(engine);
    const job = ok<JobView>(await dispatch('job.start', { threadId, goal: 'x', budgetUsd: 1 }));
    await runner.idle();
    // Force the cap: the job's runs are said to have used its budget.
    db.prepare("UPDATE goal_job SET status = 'blocked', block_json = ? WHERE id = ?").run(
      JSON.stringify({ kind: 'cap', question: 'More budget?' }),
      job.id,
    );
    expect(ok(await dispatch('job.answer', { jobId: job.id, text: 'Go on with $20', budgetUsd: 20 }))).toEqual({ answered: true });
    expect(ok<JobView>(await dispatch('job.get', { threadId })).budgetUsd).toBe(20);
    runner.cancelAll();
    await runner.idle();
  });

  it('run.stopAll stops blocked and working jobs too', async () => {
    const other = threads.create({ title: 'Other' }).id;
    const engine = new ScriptEngine((prompt) =>
      /domain/.test(prompt) ? { text: fence('blocked', { kind: 'decision', question: 'Which name?' }) } : { text: '', hang: true },
    );
    const { runner, dispatch } = setup(engine);
    ok<JobView>(await dispatch('job.start', { threadId, goal: 'Pick a domain' }));
    ok<JobView>(await dispatch('job.start', { threadId: other, goal: 'Long build' }));
    await new Promise((r) => setTimeout(r, 50));
    expect(ok<JobView>(await dispatch('job.get', { threadId })).status).toBe('blocked');
    await dispatch('run.stopAll', {});
    await runner.idle();
    expect(ok<JobView>(await dispatch('job.get', { threadId })).status).toBe('cancelled');
    expect(ok<JobView>(await dispatch('job.get', { threadId: other })).status).toBe('cancelled');
  });

  it('cuts long failure text for the view, and drops a row of the wrong shape', () => {
    const job: Job = {
      id: 'j',
      threadId,
      goal: 'g',
      status: 'running',
      budgetUsd: null,
      planAttempts: 0,
      clarified: false,
      persist: false,
      block: null,
      answer: null,
      items: [{ position: 0, title: 't', evidence: { kind: 'check', name: 'tests' }, status: 'open', attempts: 1, lastFailure: 'x'.repeat(900), proof: null, needs: [], pays: false, waitSince: null, parent: null, by: null }],
      spentUsd: 0,
      spentEstimated: true,
      usage: { inputTokens: 900, outputTokens: 120, workMs: 4000, runs: 1 },
      helpers: [{ title: 'Compare prices', status: 'done', threadId: 'c6c0f6d4-6f2e-4a4e-9d43-2f3f7c1e9b10', costUsd: 0.02, step: null, depth: 1 }],
      createdAt: 'a',
      updatedAt: 'b',
    };
    expect(toJobView(job)?.items[0]?.lastFailure).toHaveLength(500);
    // P11-F4: the usage goes to the view as it is.
    expect(toJobView(job)?.usage).toEqual({ inputTokens: 900, outputTokens: 120, workMs: 4000, runs: 1 });
    // P11-F4: so does whether part of the spend is an estimate.
    expect(toJobView(job)?.spentEstimated).toBe(true);
    // P11-B11: and the helpers, each with its title, state, chat and cost.
    expect(toJobView(job)?.helpers).toEqual([{ title: 'Compare prices', status: 'done', threadId: 'c6c0f6d4-6f2e-4a4e-9d43-2f3f7c1e9b10', costUsd: 0.02, depth: 1 }]);
    // Agents (2026-12-19): a subtask names its task and who it is planned for; a helper its step; Goal mode shows.
    const tree: Job = {
      ...job,
      persist: true,
      items: [
        { ...(job.items[0] as Job['items'][number]), evidence: null, by: 'helpers' },
        { ...(job.items[0] as Job['items'][number]), position: 1, parent: 0, by: 'self' },
      ],
      helpers: [{ ...(job.helpers[0] as Job['helpers'][number]), step: 1, depth: 2 }],
    };
    const treeView = toJobView(tree);
    expect(treeView?.persist).toBe(true);
    expect(treeView?.items.map((i) => [i.evidence, i.parent, i.by])).toEqual([
      [null, undefined, 'helpers'],
      [{ kind: 'check', name: 'tests' }, 0, 'self'],
    ]);
    expect(treeView?.helpers[0]).toMatchObject({ step: 1, depth: 2 });
    expect(toJobView(job)).not.toHaveProperty('persist');
    expect(toJobView({ ...job, goal: '' })).toBeNull();
    // P12-D1: a waiting step shows only that it waits, never since when.
    expect(toJobView(job)?.items[0]).not.toHaveProperty('waiting');
    const first = job.items[0];
    if (!first) throw new Error('no item');
    const waiting = { ...job, items: [{ ...first, waitSince: '2026-12-12T08:00:00.000Z' }] };
    expect(toJobView(waiting)?.items[0]?.waiting).toBe(true);
    expect(toJobView(waiting)?.items[0]).not.toHaveProperty('waitSince');
    expect(toJobView({ ...waiting, items: [{ ...first, status: 'done' as const, waitSince: 'x' }] })?.items[0]).not.toHaveProperty('waiting');
  });
});
