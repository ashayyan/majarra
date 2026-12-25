/**
 * P11-B1 / P11-B2: goal mode through the real orchestrator and store, with a scripted engine.
 * The engine plays the bot; the runner checks every item's evidence itself.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EngineEvent, EngineEventBody } from '@majarra/shared';
import { JOB_ITEMS_MAX } from '@majarra/shared';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { AuditLog } from '../../src/audit/audit-log.js';
import { EvidenceChecker, type NamedCheck } from '../../src/jobs/evidence.js';
import { itemPrompt, planPrompt, readSignal } from '../../src/jobs/job-protocol.js';
import type { SitePage } from '../../src/jobs/site-check.js';
import { createScriptChecks } from '../../src/jobs/script-checks.js';
import { JobRunner } from '../../src/jobs/job-runner.js';
import { JobBusyError, type Job } from '../../src/jobs/job-store.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { MIGRATIONS, ThreadNotFoundError, ThreadStore, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

type Reply = { readonly text: string; readonly costUsd?: number; readonly waitFor?: Promise<void> };
type Handler = (prompt: string, turn: number) => Reply;

/** Plays the bot: each turn's reply comes from the handler, given the prompt. */
class ScriptEngine implements EngineAdapter {
  readonly id = 'script';
  readonly prompts: string[] = [];
  /** Each turn's goal objective (EngineRunRequest.goal), null for a plain turn. */
  readonly goals: (string | null)[] = [];
  handler: Handler;
  constructor(handler: Handler) {
    this.handler = handler;
  }
  detect = () => Promise.resolve({ state: 'ready' as const });
  send = (): Promise<void> => Promise.resolve();
  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.prompts.push(request.prompt);
    this.goals.push(request.goal?.objective ?? null);
    const reply = this.handler(request.prompt, this.prompts.length - 1);
    const runId = request.runId;
    let seq = 0;
    const ev = (body: EngineEventBody): EngineEvent => ({ runId, seq: seq++, ...body }) as EngineEvent;
    if (reply.waitFor) {
      await Promise.race([reply.waitFor, new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }))]);
      if (signal.aborted) {
        yield ev({ type: 'result', status: 'cancelled' });
        return;
      }
    }
    yield ev({ type: 'text_delta', text: reply.text });
    yield ev({ type: 'usage', inputTokens: 10, outputTokens: 10, ...(reply.costUsd !== undefined && { costUsd: reply.costUsd }) });
    yield ev({ type: 'result', status: 'completed' });
  }
}

const fence = (kind: string, body: unknown): string => `\n\`\`\`majarra-${kind}\n${JSON.stringify(body)}\n\`\`\``;
const DONE = fence('done', {});
const stepOf = (prompt: string): number | null => {
  const m = /^Step (\d+) of/m.exec(prompt);
  return m ? Number(m[1]) - 1 : null;
};

let db: DatabaseSync;
let threads: ThreadStore;
let work: string;
let threadId: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  threadId = threads.create({ title: 'job' }).id;
  work = mkdtempSync(path.join(tmpdir(), 'majarra-job-'));
});
afterEach(() => db.close());

function setup(
  engine: ScriptEngine,
  extra: { audit?: AuditLog; fetchStatus?: number; checks?: Record<string, NamedCheck>; maxAttempts?: number; site?: () => Promise<SitePage> } = {},
) {
  const orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined });
  const changes: Job[] = [];
  const runner = new JobRunner({
    db,
    orchestrator,
    checker: new EvidenceChecker({
      workspaceDirs: [work],
      fetch: () => Promise.resolve({ status: extra.fetchStatus ?? 200 }),
      ...(extra.checks && { checks: extra.checks }),
      ...(extra.site && { site: extra.site }),
    }),
    ...(extra.maxAttempts !== undefined && { maxAttempts: extra.maxAttempts }),
    ...(extra.audit && { audit: extra.audit }),
    busyWaitMs: 1,
    onChange: (job) => changes.push(job),
  });
  return { runner, changes };
}

const FIVE_STEPS = [
  { title: 'Write the home page', evidence: { kind: 'file', path: 'site/index.html' } },
  { title: 'Write the styles', evidence: { kind: 'file', path: 'site/style.css' } },
  { title: 'Run the tests', evidence: { kind: 'check', name: 'tests' } },
  { title: 'Write the about page', evidence: { kind: 'file', path: 'site/about.html' } },
  { title: 'Deploy', evidence: { kind: 'url', url: 'https://example.test/' } },
];

describe('JobRunner (P11-B1)', () => {
  it('works a 5-step job to the end through 2 injected failures, each retried with a new approach', async () => {
    let testsPass = false;
    const tries = new Map<number, number>();
    const engine = new ScriptEngine((prompt) => {
      const step = stepOf(prompt);
      if (step === null) return { text: `Here is the plan.${fence('plan', FIVE_STEPS)}` };
      const n = (tries.get(step) ?? 0) + 1;
      tries.set(step, n);
      mkdirSync(path.join(work, 'site'), { recursive: true });
      // Failure 1: the styles are claimed on the first try but not written.
      if (step === 0) writeFileSync(path.join(work, 'site/index.html'), '<h1>hi</h1>');
      if (step === 1 && n > 1) writeFileSync(path.join(work, 'site/style.css'), 'h1{}');
      // Failure 2: the tests fail once.
      if (step === 2) testsPass = n > 1;
      if (step === 3) writeFileSync(path.join(work, 'site/about.html'), '<p>about</p>');
      return { text: `Did step ${step + 1}.${DONE}` };
    });
    const { runner } = setup(engine, { checks: { tests: () => Promise.resolve({ ok: testsPass, detail: testsPass ? '12 passed' : '1 failed' }) } });
    const job = runner.start({ threadId, goal: 'Build me a small website' });
    await runner.idle();

    const end = runner.store.get(job.id);
    expect(end?.status).toBe('done');
    expect(end?.items.map((i) => [i.status, i.attempts])).toEqual([
      ['done', 1],
      ['done', 2],
      ['done', 2],
      ['done', 1],
      ['done', 1],
    ]);
    expect(end?.items[4]?.proof).toBe('https://example.test/ answered 200');
    // 1 plan + 5 steps + 2 retries, each a normal run on the thread.
    expect(engine.prompts).toHaveLength(8);
    expect(db.prepare('SELECT COUNT(*) AS n FROM goal_run').get()).toEqual({ n: 8 });
    const retry = engine.prompts.find((p) => stepOf(p) === 1 && /did not pass/.test(p));
    expect(retry).toContain('site/style.css does not exist');
    expect(retry).toContain('Try a different approach');
    // The plan is one plain turn; every step (retries too) may run as the engine's own goal.
    expect(engine.goals[0]).toBeNull();
    expect(engine.goals.slice(1)).toEqual(engine.prompts.slice(1));
  });

  it('an item without evidence stays open whatever the bot says, then the job asks the person', async () => {
    const engine = new ScriptEngine((prompt) =>
      stepOf(prompt) === null
        ? { text: fence('plan', [{ title: 'Write report.md', evidence: { kind: 'file', path: 'report.md' } }]) }
        : { text: `All done!${DONE}` },
    );
    const { runner } = setup(engine, { maxAttempts: 2 });
    const job = runner.start({ threadId, goal: 'Write the report' });
    await runner.idle();
    const blocked = runner.store.get(job.id);
    expect(blocked?.status).toBe('blocked');
    expect(blocked?.items[0]).toMatchObject({ status: 'failed', attempts: 2 });
    expect(blocked?.block).toMatchObject({ kind: 'stuck', position: 0 });
    expect(blocked?.block?.question).toContain('report.md does not exist');

    // The answer reaches the next turn once, and the item gets fresh tries.
    engine.handler = (prompt) => {
      if (/The person answered your question: Put it in report\.md at the top level/.test(prompt)) writeFileSync(path.join(work, 'report.md'), '# Report');
      return { text: DONE };
    };
    expect(runner.answer(job.id, 'Put it in report.md at the top level')).toBe(true);
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
    expect(runner.store.get(job.id)?.answer).toBeNull();
  });

  it('stops at a block with one question and the prepared work, asks nothing more, and goes on after the answer', async () => {
    const engine = new ScriptEngine((prompt) => {
      const step = stepOf(prompt);
      if (step === null)
        return {
          text: fence('plan', [
            { title: 'Pick a domain', evidence: { kind: 'file', path: 'domain.txt' } },
            { title: 'Buy it', evidence: { kind: 'url', url: 'https://shop.test/' } },
          ]),
        };
      if (step === 0) {
        writeFileSync(path.join(work, 'domain.txt'), 'shop.test');
        return { text: DONE };
      }
      return { text: fence('blocked', { kind: 'payment', question: 'Can I buy shop.test for $12 a year?', prepared: 'shop.test is free at the registrar.' }) };
    });
    const { runner, changes } = setup(engine);
    const job = runner.start({ threadId, goal: 'Put my shop online' });
    await runner.idle();
    const blocked = runner.store.get(job.id);
    expect(blocked).toMatchObject({ status: 'blocked', block: { kind: 'payment', position: 1, prepared: 'shop.test is free at the registrar.' } });
    expect(changes.filter((c) => c.status === 'blocked')).toHaveLength(1);
    const turns = engine.prompts.length;
    runner.resume();
    await runner.idle();
    expect(engine.prompts).toHaveLength(turns);

    engine.handler = () => ({ text: DONE });
    runner.answer(job.id, 'Yes, I paid.');
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
    // Step 1 was not done again.
    expect(engine.prompts.slice(turns).map(stepOf)).toEqual([1]);
  });

  it('a restart mid-job resumes at the first open item without planning again', async () => {
    const plan = [
      { title: 'a', evidence: { kind: 'file', path: 'a.txt' } },
      { title: 'b', evidence: { kind: 'file', path: 'b.txt' } },
    ];
    const first = new ScriptEngine((prompt) => {
      const step = stepOf(prompt);
      if (step === null) return { text: fence('plan', plan) };
      if (step === 0) {
        writeFileSync(path.join(work, 'a.txt'), 'a');
        return { text: DONE };
      }
      // The app quits during this turn: it never ends in this process.
      return { text: '', waitFor: new Promise(() => undefined) };
    });
    const a = setup(first);
    const job = a.runner.start({ threadId, goal: 'two files' });
    while (first.prompts.length < 3) await new Promise((r) => setTimeout(r, 5));
    expect(a.runner.store.get(job.id)?.status).toBe('running');

    // The next app start: a new orchestrator and runner on the same database.
    const second = new ScriptEngine(() => {
      writeFileSync(path.join(work, 'b.txt'), 'b');
      return { text: DONE };
    });
    const b = setup(second);
    expect(b.runner.resume()).toBe(1);
    await b.runner.idle();
    expect(second.prompts.map(stepOf)).toEqual([1]);
    expect(b.runner.store.get(job.id)?.status).toBe('done');
  });

  it('stops before a turn that would go past the job budget', async () => {
    const engine = new ScriptEngine((prompt) =>
      stepOf(prompt) === null
        ? { text: fence('plan', [{ title: 'x', evidence: { kind: 'file', path: 'never.txt' } }]), costUsd: 0.02 }
        : { text: DONE, costUsd: 0.02 },
    );
    const { runner } = setup(engine, { maxAttempts: 10 });
    const job = runner.start({ threadId, goal: 'spend', budgetUsd: 0.03 });
    await runner.idle();
    const end = runner.store.get(job.id);
    expect(end).toMatchObject({ status: 'blocked', block: { kind: 'cap' }, spentUsd: 0.04 });
    expect(engine.prompts).toHaveLength(2);
  });

  it('asks the person when the bot cannot produce a plan', async () => {
    const engine = new ScriptEngine(() => ({ text: 'I am not sure.' }));
    const { runner } = setup(engine);
    const job = runner.start({ threadId, goal: 'something vague' });
    await runner.idle();
    expect(runner.store.get(job.id)).toMatchObject({ status: 'blocked', block: { kind: 'stuck' } });
    expect(engine.prompts).toHaveLength(2);
    expect(engine.prompts[1]).toContain('no plan in that exact format');
  });

  it('cancel stops the job and its running turn; one unfinished job per thread', async () => {
    const engine = new ScriptEngine(() => ({ text: '', waitFor: new Promise(() => undefined) }));
    const { runner } = setup(engine);
    const job = runner.start({ threadId, goal: 'forever' });
    expect(() => runner.start({ threadId, goal: 'another' })).toThrow(JobBusyError);
    while (engine.prompts.length < 1) await new Promise((r) => setTimeout(r, 5));
    expect(runner.cancel(job.id)).toBe(true);
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('cancelled');
    expect(runner.start({ threadId, goal: 'next one' }).status).toBe('planning');
    runner.cancel(runner.store.openFor(threadId)?.id ?? '');
    await runner.idle();
  });

  it('waits while the person is using the thread, then works', async () => {
    const engine = new ScriptEngine((prompt, n) =>
      n === 0 ? { text: 'person turn', waitFor: new Promise((r) => setTimeout(r, 30)) } : stepOf(prompt) === null ? { text: fence('plan', [{ title: 'x', evidence: { kind: 'check', name: 'ok' } }]) } : { text: DONE },
    );
    const orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined });
    const busy = orchestrator.send({ threadId, text: 'hello' });
    const runner = new JobRunner({ db, orchestrator, checker: new EvidenceChecker({ workspaceDirs: [work], checks: { ok: () => Promise.resolve({ ok: true, detail: 'ok' }) } }), busyWaitMs: 5 });
    const job = runner.start({ threadId, goal: 'after you' });
    await busy.done;
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
  });
});

describe('JobRunner in the app (P11-F1)', () => {
  it('suspend() on quit keeps a job running for the next start, though its turn is cancelled', async () => {
    const engine = new ScriptEngine((prompt) =>
      stepOf(prompt) === null ? { text: fence('plan', [{ title: 'x', evidence: { kind: 'file', path: 'x.txt' } }]) } : { text: '', waitFor: new Promise(() => undefined) },
    );
    const orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined });
    const runner = new JobRunner({ db, orchestrator, checker: new EvidenceChecker({ workspaceDirs: [work] }) });
    const job = runner.start({ threadId, goal: 'quit mid-turn' });
    while (engine.prompts.length < 2) await new Promise((r) => setTimeout(r, 5));
    runner.suspend();
    orchestrator.abortAll();
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('running');
    // Nothing starts again in this process.
    expect(runner.resume()).toBe(1);
    await runner.idle();
    expect(engine.prompts).toHaveLength(2);
  });

  it('cancelAll stops planning, running and blocked jobs; latestFor shows the newest job', async () => {
    const t2 = threads.create({ title: 'two' }).id;
    const engine = new ScriptEngine((prompt) =>
      /blocked please/.test(prompt) ? { text: fence('blocked', { kind: 'login', question: 'Sign in to the registrar?' }) } : { text: '', waitFor: new Promise(() => undefined) },
    );
    const { runner } = setup(engine);
    const a = runner.start({ threadId, goal: 'blocked please' });
    const b = runner.start({ threadId: t2, goal: 'hang' });
    while (runner.store.get(a.id)?.status !== 'blocked') await new Promise((r) => setTimeout(r, 5));
    expect(runner.cancelAll()).toBe(2);
    await runner.idle();
    expect([runner.store.get(a.id)?.status, runner.store.get(b.id)?.status]).toEqual(['cancelled', 'cancelled']);
    expect(runner.cancelAll()).toBe(0);
    const c = runner.start({ threadId, goal: 'newer' });
    expect(runner.store.latestFor(threadId)?.id).toBe(c.id);
    expect(runner.store.latestFor(t2)?.id).toBe(b.id);
    runner.cancelAll();
    await runner.idle();
  });

  it('an answer can set a new budget; a missing thread is ThreadNotFoundError', async () => {
    const engine = new ScriptEngine((prompt) =>
      stepOf(prompt) === null
        ? { text: fence('plan', [{ title: 'x', evidence: { kind: 'file', path: 'never.txt' } }]), costUsd: 0.05 }
        : { text: DONE, costUsd: 0.05 },
    );
    const { runner } = setup(engine, { maxAttempts: 10 });
    const job = runner.start({ threadId, goal: 'spend', budgetUsd: 0.05 });
    await runner.idle();
    expect(runner.store.get(job.id)).toMatchObject({ status: 'blocked', block: { kind: 'cap' } });
    expect(runner.answer(job.id, 'Go on', { budgetUsd: 0.12 })).toBe(true);
    await runner.idle();
    // Two more turns fit (0.05 + 0.05 + 0.05 >= 0.12 stops before the fourth).
    expect(runner.store.get(job.id)).toMatchObject({ status: 'blocked', block: { kind: 'cap' }, budgetUsd: 0.12, spentUsd: 0.15 });
    expect(() => runner.start({ threadId: '00000000-0000-4000-8000-00000000ffff', goal: 'x' })).toThrow(ThreadNotFoundError);
  });
});

describe('JobRunner named checks (P11-B1)', () => {
  it('a cancel stops a running check, and the step records nothing', async () => {
    let checkStarted: () => void = () => undefined;
    const started = new Promise<void>((r) => (checkStarted = r));
    let aborted = false;
    const engine = new ScriptEngine((prompt) =>
      stepOf(prompt) === null
        ? { text: fence('plan', [{ title: 'Run the tests', evidence: { kind: 'check', name: 'tests' } }]) }
        : { text: `Tests written.${DONE}` },
    );
    const tests = (signal?: AbortSignal) =>
      new Promise<{ ok: boolean; detail: string }>((resolve) => {
        checkStarted();
        signal?.addEventListener('abort', () => {
          aborted = true;
          resolve({ ok: false, detail: 'stopped' });
        });
      });
    const { runner } = setup(engine, { checks: { tests } });
    const job = runner.start({ threadId, goal: 'Make the tests pass' });
    await started;
    expect(runner.cancel(job.id)).toBe(true);
    await runner.idle();
    expect(aborted).toBe(true);
    const end = runner.store.get(job.id);
    expect(end?.status).toBe('cancelled');
    expect(end?.items[0]).toMatchObject({ status: 'open', attempts: 0, lastFailure: null });
  });

  it('suspend() on quit stops a running check without failing the step', async () => {
    let checkStarted: () => void = () => undefined;
    const started = new Promise<void>((r) => (checkStarted = r));
    const engine = new ScriptEngine((prompt) =>
      stepOf(prompt) === null
        ? { text: fence('plan', [{ title: 'Build it', evidence: { kind: 'check', name: 'build' } }]) }
        : { text: `Built.${DONE}` },
    );
    const build = (signal?: AbortSignal) =>
      new Promise<{ ok: boolean; detail: string }>((resolve) => {
        checkStarted();
        signal?.addEventListener('abort', () => resolve({ ok: false, detail: 'stopped' }));
      });
    const { runner } = setup(engine, { checks: { build } });
    const job = runner.start({ threadId, goal: 'Build the site' });
    await started;
    runner.suspend();
    await runner.idle();
    const end = runner.store.get(job.id);
    expect(end?.status).toBe('running');
    expect(end?.items[0]).toMatchObject({ status: 'open', attempts: 0 });
  });
});

describe('JobRunner asks before a check runs a workspace script (P11-B1)', () => {
  const writeScripts = (scripts: Record<string, string>) =>
    writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'w', scripts }));
  const testsStep = (text: string) => (prompt: string) =>
    stepOf(prompt) === null ? { text: fence('plan', [{ title: 'Run the tests', evidence: { kind: 'check', name: 'tests' } }]) } : { text: `${text}${DONE}` };
  const ran = () => existsSync(path.join(work, 'ran.txt'));
  const RUN = `node -e "require('fs').writeFileSync('ran.txt', 'x')"`;

  it('shows the script and runs nothing until the person allows it, then checks without another turn', async () => {
    writeScripts({ test: RUN });
    const engine = new ScriptEngine(testsStep('Tests written.'));
    const { runner } = setup(engine, { checks: createScriptChecks({ cwd: work }) });
    const job = runner.start({ threadId, goal: 'Make the tests pass' });
    await runner.idle();
    let now = runner.store.get(job.id);
    expect(now?.status).toBe('blocked');
    expect(now?.block).toMatchObject({ kind: 'run_check', position: 0, prepared: `test: ${RUN}` });
    expect(now?.block?.question).toContain('"test" script');
    expect(now?.items[0]).toMatchObject({ status: 'open', attempts: 0 });
    expect(ran()).toBe(false);
    const turns = engine.prompts.length;

    expect(runner.answer(job.id, 'Yes, run the script.', { approve: true })).toBe(true);
    await runner.idle();
    now = runner.store.get(job.id);
    expect(now?.status).toBe('done');
    expect(now?.items[0]?.proof).toContain('passed');
    expect(ran()).toBe(true);
    expect(engine.prompts.length).toBe(turns);
  });

  it('a refusal runs nothing, is not asked again for the same script, and a changed script asks again', async () => {
    writeScripts({ test: RUN });
    let changeScript = false;
    const engine = new ScriptEngine((prompt) => {
      if (changeScript && stepOf(prompt) === 0) writeScripts({ test: `${RUN} && node -e "0"` });
      return testsStep('Tests written.')(prompt);
    });
    const { runner } = setup(engine, { checks: createScriptChecks({ cwd: work }), maxAttempts: 2 });
    const job = runner.start({ threadId, goal: 'Make the tests pass' });
    await runner.idle();
    expect(runner.answer(job.id, 'No.', { approve: false })).toBe(true);
    await runner.idle();
    let now = runner.store.get(job.id);
    // The bot got the answer and tried again; the same script was not offered again.
    expect(engine.prompts.some((p) => p.includes('The person answered your question: No.'))).toBe(true);
    expect(engine.prompts.at(-1)).toContain('did not allow the "test" script');
    expect(now?.items[0]?.lastFailure).toContain('did not allow the "test" script');
    expect(ran()).toBe(false);
    // Out of tries: the job asks how to go on.
    expect(now?.block?.kind).toBe('stuck');

    // The bot changes the script: a new text is a new question.
    changeScript = true;
    expect(runner.answer(job.id, 'Try something else.')).toBe(true);
    await runner.idle();
    now = runner.store.get(job.id);
    expect(now?.block?.kind).toBe('run_check');
    expect(now?.block?.prepared).toContain('&& node -e "0"');
    expect(ran()).toBe(false);
  });

  it('a plain answer to the question never counts as a yes', async () => {
    writeScripts({ test: RUN });
    const engine = new ScriptEngine(testsStep('Tests written.'));
    const { runner } = setup(engine, { checks: createScriptChecks({ cwd: work }), maxAttempts: 1 });
    const job = runner.start({ threadId, goal: 'Make the tests pass' });
    await runner.idle();
    expect(runner.answer(job.id, 'yes go ahead')).toBe(true);
    await runner.idle();
    expect(ran()).toBe(false);
    expect(runner.store.get(job.id)?.block?.kind).toBe('stuck');
  });
});

describe('JobRunner script approval: budget, restart and length (P11-B1)', () => {
  const writeScripts = (scripts: Record<string, string>) =>
    writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'w', scripts }));
  const plan = { text: fence('plan', [{ title: 'Run the tests', evidence: { kind: 'check', name: 'tests' } }]), costUsd: 0.02 };
  const RUN = `node -e "require('fs').writeFileSync('ran.txt', 'x')"`;
  const FAIL = `node -e "require('fs').writeFileSync('ran.txt', 'x'); process.exit(1)"`;
  const ran = () => existsSync(path.join(work, 'ran.txt'));

  it('an allowed check runs at the spending cap and can finish the job there', async () => {
    writeScripts({ test: RUN });
    const engine = new ScriptEngine((prompt) => (stepOf(prompt) === null ? plan : { text: `Done.${DONE}`, costUsd: 0.02 }));
    const { runner } = setup(engine, { checks: createScriptChecks({ cwd: work }) });
    const job = runner.start({ threadId, goal: 'Make the tests pass', budgetUsd: 0.04 });
    await runner.idle();
    expect(runner.store.get(job.id)).toMatchObject({ status: 'blocked', block: { kind: 'run_check' }, spentUsd: 0.04 });
    const turns = engine.prompts.length;
    expect(runner.answer(job.id, 'Yes, run the script.', { approve: true })).toBe(true);
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
    expect(ran()).toBe(true);
    expect(engine.prompts.length).toBe(turns);
  });

  it('an allowed check that fails at the cap stops at the cap, with no paid retry', async () => {
    writeScripts({ test: FAIL });
    const engine = new ScriptEngine((prompt) => (stepOf(prompt) === null ? plan : { text: `Done.${DONE}`, costUsd: 0.02 }));
    const { runner } = setup(engine, { checks: createScriptChecks({ cwd: work }) });
    const job = runner.start({ threadId, goal: 'Make the tests pass', budgetUsd: 0.04 });
    await runner.idle();
    const turns = engine.prompts.length;
    expect(runner.answer(job.id, 'Yes, run the script.', { approve: true })).toBe(true);
    await runner.idle();
    const now = runner.store.get(job.id);
    expect(ran()).toBe(true);
    expect(now).toMatchObject({ status: 'blocked', block: { kind: 'cap' } });
    expect(now?.items[0]).toMatchObject({ status: 'open', attempts: 1 });
    expect(engine.prompts.length).toBe(turns);
  });

  it('a refusal given after a restart is remembered for the same script', async () => {
    writeScripts({ test: RUN });
    const first = setup(new ScriptEngine((prompt) => (stepOf(prompt) === null ? plan : { text: `Done.${DONE}` })), {
      checks: createScriptChecks({ cwd: work }),
      maxAttempts: 3,
    });
    const job = first.runner.start({ threadId, goal: 'Make the tests pass' });
    await first.runner.idle();
    first.runner.suspend();

    // A refusal after the restart is remembered: the same script is not asked about again.
    const engine = new ScriptEngine((prompt) => (stepOf(prompt) === null ? plan : { text: `Done.${DONE}` }));
    const second = setup(engine, { checks: createScriptChecks({ cwd: work }), maxAttempts: 3 });
    expect(second.runner.answer(job.id, "Don't run it.", { approve: false })).toBe(true);
    await second.runner.idle();
    const now = second.runner.store.get(job.id);
    expect(now?.items[0]?.lastFailure).toContain('did not allow the "test" script');
    expect(ran()).toBe(false);
    // One run_check question only: later tries counted the refusal instead of asking again.
    expect(engine.prompts.filter((p) => p.includes('did not allow the "test" script')).length).toBeGreaterThan(0);
    expect(now?.block?.kind).toBe('stuck');
  });

  it('a yes after a restart runs the script only if it still reads as the person saw it', async () => {
    writeScripts({ test: RUN });
    const first = setup(new ScriptEngine((prompt) => (stepOf(prompt) === null ? plan : { text: `Done.${DONE}` })), {
      checks: createScriptChecks({ cwd: work }),
    });
    const job = first.runner.start({ threadId, goal: 'Make the tests pass' });
    await first.runner.idle();
    first.runner.suspend();

    // Changed while the app was closed: the yes covers what was shown, so this asks again.
    writeScripts({ test: `${RUN} && node -e "0"` });
    const second = setup(new ScriptEngine(() => ({ text: `Done.${DONE}` })), { checks: createScriptChecks({ cwd: work }) });
    expect(second.runner.answer(job.id, 'Yes, run the script.', { approve: true })).toBe(true);
    await second.runner.idle();
    let now = second.runner.store.get(job.id);
    expect(ran()).toBe(false);
    expect(now?.block).toMatchObject({ kind: 'run_check', prepared: `test: ${RUN} && node -e "0"` });
    second.runner.suspend();

    // Unchanged: the yes holds after a restart, and the check runs.
    const third = setup(new ScriptEngine(() => ({ text: `Done.${DONE}` })), { checks: createScriptChecks({ cwd: work }) });
    expect(third.runner.answer(job.id, 'Yes, run the script.', { approve: true })).toBe(true);
    await third.runner.idle();
    now = third.runner.store.get(job.id);
    expect(ran()).toBe(true);
    expect(now?.status).toBe('done');
  });

  it('never asks to run a script too long to show whole', async () => {
    writeScripts({ test: `node -e "${'1;'.repeat(1100)}"` });
    const engine = new ScriptEngine((prompt) => (stepOf(prompt) === null ? plan : { text: `Done.${DONE}` }));
    const { runner } = setup(engine, { checks: createScriptChecks({ cwd: work }), maxAttempts: 1 });
    const job = runner.start({ threadId, goal: 'Make the tests pass' });
    await runner.idle();
    const now = runner.store.get(job.id);
    expect(now?.block?.kind).toBe('stuck');
    expect(now?.items[0]?.lastFailure).toContain('too long to show you in full');
  });
});

describe('migration 16: goal mode', () => {
  it('adds the goal tables next to the routines\' own job table, and rolls back cleanly', () => {
    expect(MIGRATIONS.find((m) => m.name === 'jobs')?.version).toBe(16);
    const names = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'goal_%'").all() as { name: string }[]).map((r) => r.name).sort();
    expect(names()).toEqual(['goal_item', 'goal_job', 'goal_run']);
    migrateDown(db, 15);
    expect(names()).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'job'").get()).toEqual({ name: 'job' });
  });
});

describe('website jobs (P11-B6)', () => {
  it('a deploy step is not done until the live site answers 200 with the page that was built', async () => {
    const answers: SitePage[] = [
      { status: 503, text: 'Deploying', finalUrl: 'https://acme.example/' },
      { status: 200, text: '<h1>Parked domain</h1>', finalUrl: 'https://acme.example/' },
      { status: 200, text: '<h1>Acme Bakery</h1>', finalUrl: 'https://acme.example/' },
    ];
    let reads = 0;
    const engine = new ScriptEngine((prompt) =>
      stepOf(prompt) === null
        ? { text: fence('plan', [{ title: 'Deploy to Vercel', evidence: { kind: 'site', url: 'https://acme.example/', contains: 'Acme Bakery' } }]) }
        : { text: DONE },
    );
    const { runner } = setup(engine, { site: () => Promise.resolve(answers[Math.min(reads++, answers.length - 1)] as SitePage) });
    const job = runner.start({ threadId, goal: 'Build and deploy a bakery website' });
    await runner.idle();
    const end = runner.store.get(job.id);
    expect(end?.status).toBe('done');
    expect(end?.items[0]).toMatchObject({ status: 'done', attempts: 3, proof: 'https://acme.example/ answered 200 and shows "Acme Bakery"' });
    // Each retry was told why the last attempt did not pass.
    expect(engine.prompts[2]).toContain('answered 503, not 200');
    expect(engine.prompts[3]).toContain('does not show "Acme Bakery"');
  });
});

describe('goal-mode protocol', () => {
  it('reads only the last block, and only when it matches the strict schemas', () => {
    expect(readSignal(`text${fence('blocked', { kind: 'login', question: 'q' })}\nmore${DONE}`)).toEqual({ kind: 'done' });
    expect(readSignal('no block')).toEqual({ kind: 'none' });
    expect(readSignal('```majarra-plan\nnot json\n```')).toEqual({ kind: 'none' });
    expect(readSignal(fence('plan', [{ title: 'x', evidence: { kind: 'url', url: 'javascript:alert(1)' } }]))).toEqual({ kind: 'none' });
    expect(readSignal(fence('plan', [{ title: 'x', evidence: { kind: 'check', name: 'rm -rf /' } }]))).toEqual({ kind: 'none' });
    expect(readSignal(fence('plan', Array.from({ length: JOB_ITEMS_MAX + 1 }, () => ({ title: 'x', evidence: { kind: 'file', path: 'a' } }))))).toEqual({ kind: 'none' });
    // The bot cannot claim the runner's own kinds.
    expect(readSignal(fence('blocked', { kind: 'cap', question: 'q' }))).toEqual({ kind: 'none' });
    expect(readSignal(fence('blocked', { kind: 'payment', question: 'Buy it?', extra: 1 }))).toEqual({ kind: 'none' });
  });

  it('a file check never looks outside the workspace', async () => {
    const work = mkdtempSync(path.join(tmpdir(), 'majarra-ev-'));
    const checker = new EvidenceChecker({ workspaceDirs: [work] });
    expect(await checker.check({ kind: 'file', path: '../../etc/passwd' })).toMatchObject({ ok: false, detail: expect.stringContaining('outside') });
    writeFileSync(path.join(work, 'empty.txt'), '');
    expect(await checker.check({ kind: 'file', path: 'empty.txt' })).toMatchObject({ ok: false, detail: 'empty.txt is empty' });
    expect(await checker.check({ kind: 'url', url: 'https://x.test/' })).toMatchObject({ ok: false });
    expect(await checker.check({ kind: 'check', name: 'tests' })).toMatchObject({ ok: false });
  });
});

describe('JobRunner audit log (P11-B1)', () => {
  it('records each step of a job as job_change on its thread', async () => {
    let tries = 0;
    const engine = new ScriptEngine((prompt) => {
      if (stepOf(prompt) === null) return { text: fence('plan', [{ title: 'Write notes.md', evidence: { kind: 'file', path: 'notes.md' } }]) };
      tries += 1;
      if (tries === 1) return { text: fence('blocked', { kind: 'decision', question: 'Short or long?', prepared: 'an outline' }) };
      if (tries === 3) writeFileSync(path.join(work, 'notes.md'), '# notes');
      return { text: `Wrote it.${DONE}` };
    });
    const audit = new AuditLog({ db });
    const { runner } = setup(engine, { audit });
    const job = runner.start({ threadId, goal: 'Write   my\nnotes' });
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('blocked');
    expect(runner.answer(job.id, 'Short')).toBe(true);
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
    const entries = audit.list({ limit: 50 }).events.filter((e) => e.kind === 'job_change').reverse();
    expect(entries.map((e) => e.summary)).toEqual([
      'Write my notes: started',
      'Write my notes: planned 1 step',
      'Write my notes: blocked (decision)',
      'Write my notes: answered',
      'Write my notes: step 1 failed',
      'Write my notes: step 1 passed',
      'Write my notes: done',
    ]);
    expect(entries.every((e) => e.threadId === threadId)).toBe(true);

    const second = runner.start({ threadId, goal: 'x'.repeat(300) });
    runner.cancel(second.id);
    await runner.idle();
    const last = audit.list({ limit: 1 }).events[0];
    expect(last?.summary).toBe(`${'x'.repeat(79)}…: cancelled`);
  });

  it('a failing audit log never stops a job', async () => {
    const engine = new ScriptEngine((prompt) =>
      stepOf(prompt) === null ? { text: fence('plan', [{ title: 'Check', evidence: { kind: 'url', url: 'https://example.test/' } }]) } : { text: DONE },
    );
    const { runner } = setup(engine, { audit: { record: () => { throw new Error('disk full'); } } as unknown as AuditLog });
    const job = runner.start({ threadId, goal: 'Check the site' });
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
  });
});

describe('migration 21: jobs in the audit log', () => {
  it('adds job_change, keeps every row and the append-only triggers, and rolls back', () => {
    const audit = new AuditLog({ db });
    audit.record({ kind: 'routine_run', summary: 'Brief: done (schedule)' });
    audit.record({ kind: 'job_change', summary: 'Ship it: started' });
    expect(() => db.prepare("UPDATE audit_event SET summary = 'x'").run()).toThrow(/append-only/);
    expect(() => db.prepare('DELETE FROM audit_event').run()).toThrow(/append-only/);
    migrateDown(db, 20);
    const kinds = () => (db.prepare('SELECT kind FROM audit_event ORDER BY id').all() as { kind: string }[]).map((r) => r.kind);
    expect(kinds()).toEqual(['routine_run']);
    expect(() => db.prepare("INSERT INTO audit_event (at, kind, summary) VALUES ('t', 'job_change', 's')").run()).toThrow();
    expect(() => db.prepare('DELETE FROM audit_event').run()).toThrow(/append-only/);
    runMigrations(db);
    expect(kinds()).toEqual(['routine_run']);
  });
});

describe('migration 16: goal mode', () => {
  it('adds the goal tables next to the routines\' own job table, and rolls back cleanly', () => {
    expect(MIGRATIONS.find((m) => m.name === 'jobs')?.version).toBe(16);
    const names = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'goal_%'").all() as { name: string }[]).map((r) => r.name).sort();
    expect(names()).toEqual(['goal_item', 'goal_job', 'goal_run']);
    migrateDown(db, 15);
    expect(names()).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'job'").get()).toEqual({ name: 'job' });
  });
});

describe('goal-mode protocol', () => {
  it('reads only the last block, and only when it matches the strict schemas', () => {
    expect(readSignal(`text${fence('blocked', { kind: 'login', question: 'q' })}\nmore${DONE}`)).toEqual({ kind: 'done' });
    expect(readSignal('no block')).toEqual({ kind: 'none' });
    expect(readSignal('```majarra-plan\nnot json\n```')).toEqual({ kind: 'none' });
    expect(readSignal(fence('plan', [{ title: 'x', evidence: { kind: 'url', url: 'javascript:alert(1)' } }]))).toEqual({ kind: 'none' });
    expect(readSignal(fence('plan', [{ title: 'x', evidence: { kind: 'check', name: 'rm -rf /' } }]))).toEqual({ kind: 'none' });
    expect(readSignal(fence('plan', Array.from({ length: JOB_ITEMS_MAX + 1 }, () => ({ title: 'x', evidence: { kind: 'file', path: 'a' } }))))).toEqual({ kind: 'none' });
    // The bot cannot claim the runner's own kinds.
    expect(readSignal(fence('blocked', { kind: 'cap', question: 'q' }))).toEqual({ kind: 'none' });
    expect(readSignal(fence('blocked', { kind: 'payment', question: 'Buy it?', extra: 1 }))).toEqual({ kind: 'none' });
  });

  it('a file check never looks outside the workspace', async () => {
    const work = mkdtempSync(path.join(tmpdir(), 'majarra-ev-'));
    const checker = new EvidenceChecker({ workspaceDirs: [work] });
    expect(await checker.check({ kind: 'file', path: '../../etc/passwd' })).toMatchObject({ ok: false, detail: expect.stringContaining('outside') });
    writeFileSync(path.join(work, 'empty.txt'), '');
    expect(await checker.check({ kind: 'file', path: 'empty.txt' })).toMatchObject({ ok: false, detail: 'empty.txt is empty' });
    expect(await checker.check({ kind: 'url', url: 'https://x.test/' })).toMatchObject({ ok: false });
    expect(await checker.check({ kind: 'check', name: 'tests' })).toMatchObject({ ok: false });
  });
});

describe('JobRunner asks before it plans (P12-B11)', () => {
  const ONE_STEP = [{ title: 'Write the invite', evidence: { kind: 'file', path: 'invite.txt' } }];
  const isPlanTurn = (prompt: string) => stepOf(prompt) === null;

  it('asks up to 3 questions once, then plans with the answers', async () => {
    const engine = new ScriptEngine((prompt) => {
      if (isPlanTurn(prompt) && /majarra-clarify/.test(prompt)) {
        return { text: `A few things first.${fence('clarify', { questions: ['What date is the party?', 'How many guests?'] })}` };
      }
      if (isPlanTurn(prompt)) return { text: fence('plan', ONE_STEP) };
      writeFileSync(path.join(work, 'invite.txt'), 'Saturday, 12 guests');
      return { text: DONE };
    });
    const { runner, changes } = setup(engine);
    const job = runner.start({ threadId, goal: 'Plan a birthday party' });
    await runner.idle();

    const asked = runner.store.get(job.id);
    expect(asked?.status).toBe('blocked');
    expect(asked?.items).toEqual([]);
    expect(asked?.clarified).toBe(true);
    expect(asked?.block).toEqual({
      kind: 'clarify',
      question: 'Before I plan "Plan a birthday party", I have 2 questions.',
      questions: ['What date is the party?', 'How many guests?'],
    });
    expect(changes.at(-1)?.block?.kind).toBe('clarify');

    expect(runner.answer(job.id, 'Saturday the 19th, about 12')).toBe(true);
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
    // 1 clarify turn + 1 plan + 1 step; the plan saw the answer next to the questions and was not offered questions again.
    expect(engine.prompts).toHaveLength(3);
    const plan = engine.prompts[1] ?? '';
    expect(plan).toContain('The person answered your question: Saturday the 19th, about 12');
    expect(plan).toContain('(You asked before planning: 1. What date is the party? 2. How many guests?)');
    expect(plan).not.toContain('majarra-clarify');
  });

  it('a clear goal plans on the first turn, and questions sent later count for nothing', async () => {
    let planTurns = 0;
    const engine = new ScriptEngine((prompt) => {
      if (!isPlanTurn(prompt)) {
        writeFileSync(path.join(work, 'invite.txt'), 'hi');
        return { text: DONE };
      }
      planTurns += 1;
      // The first planning turn sends no usable block; the retry, which offers no questions, asks anyway.
      if (planTurns === 1) return { text: 'Thinking about it.' };
      if (planTurns === 2) return { text: fence('clarify', { questions: ['Which colour?'] }) };
      return { text: fence('plan', ONE_STEP) };
    });
    const { runner } = setup(engine);
    const job = runner.start({ threadId, goal: 'Write an invite to invite.txt' });
    await runner.idle();
    expect(engine.prompts[0]).toContain('majarra-clarify');
    expect(engine.prompts[1]).not.toContain('majarra-clarify');
    // Two planning turns without a plan: the job asks what done looks like, not the late questions.
    const end = runner.store.get(job.id);
    expect(end?.status).toBe('blocked');
    expect(end?.block?.kind).toBe('stuck');
    expect(end?.clarified).toBe(false);
  });

  it('questions are asked once, also after a restart', async () => {
    const engine = new ScriptEngine((prompt) =>
      isPlanTurn(prompt) && /majarra-clarify/.test(prompt) ? { text: fence('clarify', { questions: ['Which city?'] }) } : { text: fence('plan', ONE_STEP) },
    );
    const { runner } = setup(engine);
    const job = runner.start({ threadId, goal: 'Book a table' });
    await runner.idle();
    expect(runner.store.get(job.id)?.block?.kind).toBe('clarify');
    runner.suspend();

    // A new runner (the app restarted) on the same database: the answer leads straight to a plan.
    const second = setup(engine);
    expect(second.runner.answer(job.id, 'Riyadh')).toBe(true);
    await second.runner.idle();
    const planPrompts = engine.prompts.filter(isPlanTurn);
    expect(planPrompts).toHaveLength(2);
    expect(planPrompts[1]).not.toContain('majarra-clarify');
    expect(planPrompts[1]).toContain('1. Which city?');
    expect(second.runner.store.get(job.id)?.items).toHaveLength(1);
  });

  it('a malformed question block is not a question', () => {
    expect(readSignal(fence('clarify', { questions: [] }))).toEqual({ kind: 'none' });
    expect(readSignal(fence('clarify', { questions: ['a', 'b', 'c', 'd'] }))).toEqual({ kind: 'none' });
    expect(readSignal(fence('clarify', { questions: ['x'.repeat(201)] }))).toEqual({ kind: 'none' });
    expect(readSignal(fence('clarify', { questions: ['  Which one?  '] }))).toEqual({ kind: 'clarify', questions: ['Which one?'] });
  });
});

describe('migration 29: a job asks its questions once', () => {
  it('adds goal_job.clarified, off for existing jobs, and takes it back', () => {
    const cols = () => (db.prepare('PRAGMA table_info(goal_job)').all() as { name: string }[]).map((c) => c.name);
    expect(cols()).toContain('clarified');
    migrateDown(db, 28);
    expect(cols()).not.toContain('clarified');
    runMigrations(db);
    expect(cols()).toContain('clarified');
  });
});

describe('hard blocks (P11-B2)', () => {
  const TWO = [
    { title: 'Write a', evidence: { kind: 'file', path: 'a.txt' } },
    { title: 'Write b', evidence: { kind: 'file', path: 'b.txt' } },
  ];
  /** What the next turn is told after the person answers, per kind (null: their words alone). */
  const NOTE: Record<'login' | 'payment' | 'captcha' | 'decision', RegExp | null> = {
    login: /signs in themselves/,
    payment: /not a yes to pay/,
    captcha: /never solve/i,
    decision: null,
  };

  it.each(['login', 'payment', 'captcha', 'decision'] as const)(
    '%s: asks once, survives a restart, resumes at the blocked item, and never asks the same thing twice',
    async (kind) => {
      let tries = 0;
      const bot: Handler = (prompt) => {
        const step = stepOf(prompt);
        if (step === null) return { text: fence('plan', TWO) };
        if (step === 0) {
          writeFileSync(path.join(work, 'a.txt'), 'a');
          return { text: DONE };
        }
        tries += 1;
        // The same question twice (only spacing and case differ), then the work.
        if (tries === 1) return { text: fence('blocked', { kind, question: 'Can you do the human part?', prepared: 'all set' }) };
        if (tries === 2) return { text: fence('blocked', { kind, question: '  can you do the   HUMAN part? ' }) };
        writeFileSync(path.join(work, 'b.txt'), 'b');
        return { text: DONE };
      };
      const first = new ScriptEngine(bot);
      const a = setup(first);
      const job = a.runner.start({ threadId, goal: 'two files' });
      await a.runner.idle();
      expect(a.runner.store.get(job.id)).toMatchObject({ status: 'blocked', block: { kind, position: 1, prepared: 'all set' } });
      expect(a.changes.filter((c) => c.status === 'blocked')).toHaveLength(1);
      a.runner.resume();
      await a.runner.idle();
      expect(first.prompts).toHaveLength(3);

      // The app restarts while the job waits; the person answers in the new one.
      const second = new ScriptEngine(bot);
      const b = setup(second);
      expect(b.runner.resume()).toBe(0);
      expect(b.runner.answer(job.id, 'Done.')).toBe(true);
      await b.runner.idle();
      expect(b.runner.store.get(job.id)?.status).toBe('done');
      expect(b.changes.filter((c) => c.status === 'blocked')).toHaveLength(0);
      // Step 2 again, never step 1 or a new plan; the repeat became a failed try, not a question.
      expect(second.prompts.map(stepOf)).toEqual([1, 1]);
      expect(second.prompts[0]).toContain('The person answered your question: Done.');
      const note = NOTE[kind];
      const said = /The person answered your question: ([\s\S]*?)\n\n/.exec(second.prompts[0] ?? '')?.[1];
      if (note) expect(said).toMatch(note);
      else expect(said).toBe('Done.');
      expect(second.prompts[1]).toContain('already asked the person');
      expect(second.prompts[1]).not.toContain('The person answered your question');
    },
  );

  it("what the person did passes the step, though the bot asks for it again, and the reason is in the person's words", async () => {
    for (const done of [true, false]) {
      rmSync(path.join(work, 'a.txt'), { force: true });
      const engine = new ScriptEngine((prompt) =>
        stepOf(prompt) === null ? { text: fence('plan', [TWO[0]]) } : { text: fence('blocked', { kind: 'login', question: 'Sign in to the shop?' }) },
      );
      const { runner } = setup(engine);
      const job = runner.start({ threadId, goal: 'one file', persist: true });
      await runner.idle();
      if (done) writeFileSync(path.join(work, 'a.txt'), 'a');
      runner.answer(job.id, 'I did it.');
      await runner.idle();
      const end = runner.store.get(job.id);
      if (done) expect(end).toMatchObject({ status: 'done', items: [{ attempts: 1, lastFailure: null }] });
      else {
        expect(end?.items[0]?.lastFailure).toBe('The bot asked for the same sign-in again: "Sign in to the shop?"');
        expect(end?.block).toMatchObject({ kind: 'stuck', question: expect.stringContaining('did not pass after 2 tries: The bot asked for the same sign-in again') });
        // Once more is a try, twice is a question: not the ten tries of Goal mode.
        expect(engine.prompts).toHaveLength(4);
        runner.cancel(job.id);
      }
    }
  });

  it('no goal starts on a chat that was deleted, or that never was', async () => {
    const engine = new ScriptEngine(() => ({ text: DONE }));
    const { runner } = setup(engine);
    const threads = new ThreadStore(db);
    const gone = threads.create({ title: 'Gone' }).id;
    threads.markDeleted(gone, { forgetFacts: false });
    for (const id of [gone, 'never']) expect(() => runner.start({ threadId: id, goal: 'one file' })).toThrow(ThreadNotFoundError);
    expect(runner.store.unfinished()).toEqual([]);
    await runner.idle();
    expect(engine.prompts).toEqual([]);
  });

  it('a different question at the same step still goes to the person', async () => {
    let tries = 0;
    const engine = new ScriptEngine((prompt) => {
      if (stepOf(prompt) === null) return { text: fence('plan', [TWO[0]]) };
      tries += 1;
      if (tries === 1) return { text: fence('blocked', { kind: 'decision', question: 'Blue or green?' }) };
      if (tries === 2) return { text: fence('blocked', { kind: 'decision', question: 'Light or dark blue?' }) };
      writeFileSync(path.join(work, 'a.txt'), 'a');
      return { text: DONE };
    });
    const { runner, changes } = setup(engine);
    const job = runner.start({ threadId, goal: 'one file' });
    await runner.idle();
    runner.answer(job.id, 'Blue');
    await runner.idle();
    expect(runner.store.get(job.id)?.block?.question).toBe('Light or dark blue?');
    runner.answer(job.id, 'Dark');
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
    expect(changes.filter((c) => c.status === 'blocked')).toHaveLength(2);
  });

  it('a block repeated after every try ends as one stuck question, not the same question again', async () => {
    const engine = new ScriptEngine((prompt) =>
      stepOf(prompt) === null ? { text: fence('plan', [TWO[0]]) } : { text: fence('blocked', { kind: 'login', question: 'Sign in to the shop?' }) },
    );
    const { runner, changes } = setup(engine, { maxAttempts: 2 });
    const job = runner.start({ threadId, goal: 'one file' });
    await runner.idle();
    runner.answer(job.id, 'Signed in.');
    await runner.idle();
    const end = runner.store.get(job.id);
    expect(end?.block?.kind).toBe('stuck');
    expect(end?.block?.question).toContain('Sign in to the shop?');
    expect(changes.filter((c) => c.status === 'blocked').map((c) => c.block?.kind)).toEqual(['login', 'stuck']);
  });

  it('the planning turn never asks the same thing twice either', async () => {
    let plans = 0;
    const engine = new ScriptEngine((prompt) => {
      if (stepOf(prompt) !== null) {
        writeFileSync(path.join(work, 'a.txt'), 'a');
        return { text: DONE };
      }
      plans += 1;
      if (plans <= 2) return { text: fence('blocked', { kind: 'decision', question: 'Which file?' }) };
      return { text: fence('plan', [TWO[0]]) };
    });
    const { runner, changes } = setup(engine);
    const job = runner.start({ threadId, goal: 'a file' });
    await runner.idle();
    runner.answer(job.id, 'a.txt');
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
    expect(changes.filter((c) => c.status === 'blocked')).toHaveLength(1);
    expect(engine.prompts[2]).toContain('already asked the person');
  });

  it('a payment answered in words is never a yes to pay; only approving a purchase in the app is', async () => {
    let tries = 0;
    const engine = new ScriptEngine((prompt) => {
      if (stepOf(prompt) === null) return { text: fence('plan', [{ title: 'Renew the domain', evidence: { kind: 'url', url: 'https://shop.test/' } }]) };
      tries += 1;
      return tries === 1 ? { text: fence('blocked', { kind: 'payment', question: 'Renew shop.test for $12?' }) } : { text: DONE };
    });
    const { runner } = setup(engine);
    const job = runner.start({ threadId, goal: 'renew' });
    await runner.idle();
    // A typed yes, even with approve set, does not turn a payment the person makes into one the bot makes.
    expect(runner.answer(job.id, 'Yes, buy it.', { approve: true })).toBe(true);
    await runner.idle();
    const next = engine.prompts.at(-1) ?? '';
    expect(next).toMatch(/not a yes to pay/);
    expect(next).not.toContain('The person said yes to the purchase');
    expect(runner.store.get(job.id)?.status).toBe('done');
  });

  it('cap: stops at the open item, asks once, and the new budget continues there', async () => {
    const engine = new ScriptEngine((prompt) => {
      const step = stepOf(prompt);
      if (step === null) return { text: fence('plan', TWO), costUsd: 0.02 };
      writeFileSync(path.join(work, step === 0 ? 'a.txt' : 'b.txt'), 'x');
      return { text: DONE, costUsd: 0.02 };
    });
    const { runner, changes } = setup(engine);
    const job = runner.start({ threadId, goal: 'two files', budgetUsd: 0.04 });
    await runner.idle();
    expect(runner.store.get(job.id)).toMatchObject({ status: 'blocked', block: { kind: 'cap', position: 1 } });
    runner.resume();
    await runner.idle();
    expect(engine.prompts).toHaveLength(2);
    expect(runner.answer(job.id, 'Go on', { budgetUsd: 1 })).toBe(true);
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
    expect(engine.prompts.slice(2).map(stepOf)).toEqual([1]);
    expect(changes.filter((c) => c.status === 'blocked')).toHaveLength(1);
  });

  it('every turn tells the bot that sign-ins, payments and human checks are the person\'s', () => {
    for (const prompt of [
      planPrompt('g', []),
      itemPrompt({ goal: 'g', title: 't', evidence: { kind: 'file', path: 'x' }, position: 0, total: 1 }),
    ]) {
      expect(prompt).toMatch(/never solve/i);
      expect(prompt).toContain('Never type a password');
      expect(prompt).toMatch(/never ask the person the same thing twice/i);
    }
  });
});
