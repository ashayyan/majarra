/**
 * P12-D1: steps that wait for mail or a queue item, through the real orchestrator and store with
 * a scripted engine and stub mail. The step's work runs once; the wait costs no turn, survives a
 * restart, and times out to one question.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EngineEvent, EngineEventBody } from '@majarra/shared';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { EvidenceChecker, type MailWatch } from '../../src/jobs/evidence.js';
import { JobRunner } from '../../src/jobs/job-runner.js';
import { WaitInbox } from '../../src/jobs/wait-inbox.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { MIGRATIONS, ThreadStore, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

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
const DONE = fence('done', {});
const isStep = (prompt: string): boolean => /^Step \d+ of/m.test(prompt);

const MAIL_STEP = [{ title: 'Ask the venue to confirm', evidence: { kind: 'mail', from: '@venue.test', subject: 'confirmed', hours: 2 } }];
const QUEUE_STEP = [{ title: 'Start the deploy', evidence: { kind: 'queue', queue: 'deploy-done', hours: 1 } }];

let db: DatabaseSync;
let threads: ThreadStore;
let threadId: string;
let clock: number;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  threadId = threads.create({ title: 'job' }).id;
  clock = Date.parse('2026-12-12T08:00:00.000Z');
});
afterEach(() => db.close());

const planned = (plan: unknown): ScriptEngine =>
  new ScriptEngine((prompt) => (isStep(prompt) ? `Sent it.${DONE}` : `Plan.${fence('plan', plan)}`));

function setup(
  engine: ScriptEngine,
  extra: { mail?: MailWatch; queues?: WaitInbox; onSleep?: (runner: JobRunner) => void } = {},
) {
  const orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined });
  const runner: JobRunner = new JobRunner({
    db,
    orchestrator,
    checker: new EvidenceChecker({
      workspaceDirs: [mkdtempSync(path.join(tmpdir(), 'majarra-wait-'))],
      ...(extra.mail && { mail: extra.mail }),
      ...(extra.queues && { queues: extra.queues }),
    }),
    busyWaitMs: 1,
    waitPollMs: 60_000,
    now: () => clock,
    // Fake time: a pause moves the clock on at once.
    sleep: (ms) => {
      clock += ms;
      extra.onSleep?.(runner);
      return Promise.resolve();
    },
  });
  return runner;
}

describe('JobRunner waits (P12-D1)', () => {
  it('does the step once, waits for the mail without bot turns, then passes', async () => {
    const asked: { from?: string; subject?: string; since: string }[] = [];
    const mail: MailWatch = (query) => {
      asked.push(query);
      return Promise.resolve(asked.length >= 3);
    };
    const engine = planned(MAIL_STEP);
    const runner = setup(engine, { mail });
    const job = runner.start({ threadId, goal: 'Book the hall' });
    await runner.idle();

    const end = runner.store.get(job.id);
    expect(end?.status).toBe('done');
    expect(end?.items[0]?.proof).toBe('a mail from @venue.test with "confirmed" in its subject arrived');
    expect(end?.items[0]?.waitSince).toBeNull();
    // One plan turn and one step turn: the three looks cost no turn.
    expect(engine.prompts).toHaveLength(2);
    expect(engine.prompts[1]).toContain('arrives in the person\'s mail after this step (I wait up to 2 hours');
    expect(asked).toHaveLength(3);
    expect(asked[0]).toEqual({ from: '@venue.test', subject: 'confirmed', since: '2026-12-12T08:00:00.000Z' });
    // Every look counts from the same start, set just before the step's turn.
    expect(new Set(asked.map((a) => a.since)).size).toBe(1);
  });

  it('asks the person once the hours run out, and an answer starts the step again', async () => {
    const engine = planned(MAIL_STEP);
    let looks = 0;
    const runner = setup(engine, {
      mail: () => {
        looks += 1;
        return Promise.resolve(false);
      },
    });
    const job = runner.start({ threadId, goal: 'Book the hall' });
    await runner.idle();

    const blocked = runner.store.get(job.id);
    expect(blocked?.status).toBe('blocked');
    expect(blocked?.block?.kind).toBe('stuck');
    expect(blocked?.block?.question).toContain('I waited 2 hours for a mail from @venue.test with "confirmed" in its subject');
    expect(blocked?.items[0]?.waitSince).toBeNull();
    expect(blocked?.items[0]?.attempts).toBe(0);
    // A look at the start and one per minute for two hours.
    expect(looks).toBe(121);
    expect(engine.prompts).toHaveLength(2);

    runner.answer(job.id, 'Write to them again');
    // The next look finds it.
    await runner.idle().catch(() => undefined);
    expect(engine.prompts.length).toBeGreaterThanOrEqual(3);
    expect(engine.prompts[2]).toContain('The person answered your question: Write to them again');
  });

  it('goes back to waiting after a restart without doing the step again', async () => {
    const engine = planned(MAIL_STEP);
    // First run: the app quits during the first pause.
    const first = setup(engine, { mail: () => Promise.resolve(false), onSleep: (r) => r.suspend() });
    const job = first.start({ threadId, goal: 'Book the hall' });
    await first.idle();
    const waiting = first.store.get(job.id);
    expect(waiting?.status).toBe('running');
    expect(waiting?.items[0]?.waitSince).toBe('2026-12-12T08:00:00.000Z');
    expect(engine.prompts).toHaveLength(2);

    // Next start: the mail is there now.
    const since: string[] = [];
    const second = setup(engine, {
      mail: (q) => {
        since.push(q.since);
        return Promise.resolve(true);
      },
    });
    expect(second.resume()).toBe(1);
    await second.idle();
    expect(second.store.get(job.id)?.status).toBe('done');
    expect(engine.prompts).toHaveLength(2);
    expect(since).toEqual(['2026-12-12T08:00:00.000Z']);
  });

  it('a wait still counts from its start after a restart, so the hours do not start over', async () => {
    const engine = planned(MAIL_STEP);
    const first = setup(engine, { mail: () => Promise.resolve(false), onSleep: (r) => r.suspend() });
    const job = first.start({ threadId, goal: 'Book the hall' });
    await first.idle();
    // Three hours later the app starts again: the two hours are already over.
    clock += 3 * 3_600_000;
    let looks = 0;
    const second = setup(engine, {
      mail: () => {
        looks += 1;
        return Promise.resolve(false);
      },
    });
    second.resume();
    await second.idle();
    expect(second.store.get(job.id)?.block?.kind).toBe('stuck');
    expect(looks).toBe(1);
  });

  it('passes when an item arrives on the queue after the step', async () => {
    const queues = new WaitInbox(['deploy-done'], { now: () => clock });
    // An item from before the step does not count.
    queues.push('deploy-done');
    clock += 1000;
    const engine = planned(QUEUE_STEP);
    let pauses = 0;
    const runner = setup(engine, {
      queues,
      onSleep: () => {
        pauses += 1;
        if (pauses === 5) queues.push('deploy-done');
      },
    });
    const job = runner.start({ threadId, goal: 'Ship it' });
    await runner.idle();
    const end = runner.store.get(job.id);
    expect(end?.status).toBe('done');
    expect(end?.items[0]?.proof).toBe('an item arrived on the "deploy-done" queue');
    expect(pauses).toBe(5);
    expect(engine.prompts[0]).toContain('{"kind": "queue", "queue": one of "deploy-done"');
  });

  it('never offers mail without a mail reader, and a mail step without one is a failed try', async () => {
    const engine = planned(MAIL_STEP);
    const runner = setup(engine);
    const job = runner.start({ threadId, goal: 'Book the hall' });
    await runner.idle();
    expect(engine.prompts[0]).not.toContain('"kind": "mail"');
    expect(engine.prompts[0]).not.toContain('"kind": "queue"');
    const end = runner.store.get(job.id);
    expect(end?.status).toBe('blocked');
    expect(end?.items[0]?.lastFailure).toBe('no connected mail to look in');
    expect(end?.items[0]?.attempts).toBe(3);
  });

  it('offers mail in the plan when mail can be read', async () => {
    const engine = planned(MAIL_STEP);
    const runner = setup(engine, { mail: () => Promise.resolve(true) });
    runner.start({ threadId, goal: 'Book the hall' });
    await runner.idle();
    expect(engine.prompts[0]).toContain('{"kind": "mail", "from": an address or @domain');
    expect(engine.prompts[0]).toContain('never wait for something nobody was asked for');
  });

  it('cancel stops a wait at once', async () => {
    const engine = planned(MAIL_STEP);
    let cancelled = false;
    let id = '';
    const runner = setup(engine, {
      mail: () => Promise.resolve(false),
      onSleep: (r) => {
        if (!cancelled) {
          cancelled = true;
          r.cancel(id);
        }
      },
    });
    id = runner.start({ threadId, goal: 'Book the hall' }).id;
    await runner.idle();
    expect(runner.store.get(id)?.status).toBe('cancelled');
  });
});

describe('migration 31: item wait', () => {
  it('adds goal_item.wait_since and takes it away again', () => {
    const fresh = openDatabase(':memory:');
    runMigrations(fresh);
    expect(MIGRATIONS.map((m) => m.name)).toContain('item-wait');
    const cols = (): string[] => (fresh.prepare('PRAGMA table_info(goal_item)').all() as { name: string }[]).map((c) => c.name);
    expect(cols()).toContain('wait_since');
    migrateDown(fresh, 30);
    expect(cols()).not.toContain('wait_since');
    fresh.close();
  });
});
