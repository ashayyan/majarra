import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { JobStore } from '../../src/jobs/job-store.js';
import { endCutShortRuns } from '../../src/orchestrator/cut-short.js';
import { RoutineRuns } from '../../src/routines/routine-runs.js';
import { RoutineStore } from '../../src/routines/routine-store.js';
import { RoutineScheduler } from '../../src/routines/scheduler.js';
import { MIGRATIONS, PlanStore, QueuedMessages, copyBeforeMigrating, openDatabase, openMigrated, openSafetyCopy } from '../../src/store/index.js';
import { TeamRunner } from '../../src/team/team-runner.js';
import { DONE, JobKit, fence, type Play } from '../jobs/job-god-kit.js';
import { bash } from '../policy/god-kit.js';
import { rows } from './full-v58.js';

const known = MIGRATIONS.at(-1)?.version ?? 0;
const PLAN = fence('plan', [{ title: 'Write it', evidence: { kind: 'file', path: 'x.txt' } }]);
const dirs: string[] = [];
const open: DatabaseSync[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Alive {
  readonly file: string;
  /** The chat in God mode. */
  readonly chat: string;
  /** Each goal by what it does. */
  readonly goals: Readonly<Record<'god' | 'planning' | 'answered' | 'connect' | 'over' | 'asks', string>>;
  readonly queued: string;
}

/** The data of an app that stopped in the middle of everything it can do by itself. */
async function atWork(): Promise<Alive> {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-restored-'));
  dirs.push(dir);
  const never = new Promise<string>(() => undefined);
  let working = (): void => undefined;
  const atStep = new Promise<void>((resolve) => (working = resolve));
  const kit = new JobKit(({ step }) => {
    if (step === null) return PLAN;
    working();
    return never;
  });
  const { god } = kit;
  const { db, threads } = god;
  open.push(db);
  const jobs = new JobStore(db);

  // A goal in God mode with a turn at work and a purchase under way.
  const session = god.on(kit.chat, { minutes: 720 });
  const godGoal = kit.runner.start({ threadId: kit.chat, goal: 'Launch it', persist: true, tries: 'no_limit' }).id;
  await atStep;
  god.store.add({ sessionId: session, kind: 'bought', text: '20 SAR: A domain', threadId: kit.chat, fingerprint: 'a'.repeat(64) });
  const noor = god.bot('Noor');
  god.on(noor.threadId, { scope: { kind: 'bot', botId: noor.id } });

  const goal = (title: string, status: string, extra: { block?: unknown; parked?: unknown; answer?: string } = {}): string => {
    const { id } = jobs.create({ threadId: god.chat(title), goal: title });
    db.prepare(
      `INSERT INTO goal_item (job_id, position, title, evidence_json, status, needs_json, parked_json, updated_at)
       VALUES (?, 0, 'Mail it', '{"kind":"file","path":"x.txt"}', 'open', '["gmail"]', ?, '2026-12-24T10:00:00.000Z')`,
    ).run(id, extra.parked === undefined ? null : JSON.stringify(extra.parked));
    db.prepare('UPDATE goal_job SET status = ?, block_json = ?, answer = ? WHERE id = ?').run(status, extra.block === undefined ? null : JSON.stringify(extra.block), extra.answer ?? null, id);
    return id;
  };
  const goals = {
    god: godGoal,
    planning: jobs.create({ threadId: god.chat('Plan it'), goal: 'Plan it', tries: 5 }).id,
    answered: goal('Answered', 'running', { answer: 'Friday at 8 pm' }),
    connect: goal('Needs an app', 'blocked', { block: { kind: 'parked', question: '0 of 1 step are done.', prepared: 'Step 1 ("Mail it"): Connect gmail' }, parked: { kind: 'connect', text: 'Connect gmail' } }),
    over: goal('Was in God mode', 'blocked', { block: { kind: 'god_over', question: 'Press Carry on.' } }),
    asks: goal('Asks', 'blocked', { block: { kind: 'decision', question: 'Which day?' } }),
  };

  // Teams, helpers and turns that were cut short.
  const lead = god.chat('Lead');
  god.run(lead);
  god.role(lead, god.chat('Role'));
  god.helper(lead, god.chat('Helper'));

  const routines = new RoutineStore(db);
  for (const [name, schedule] of [
    ['Hourly', { kind: 'interval', minutes: 60 }],
    ['On mail', { kind: 'event', source: 'webhook', name: 'mail' }],
  ] as const) {
    const { id } = routines.create({ name, botId: noor.id, prompt: 'Report', schedule });
    if (schedule.kind === 'interval') db.prepare("UPDATE routine SET next_run_at = '2026-12-24T10:00:00.000Z', catch_up = 'run_once' WHERE id = ?").run(id);
  }

  const queue = new QueuedMessages(db);
  const queued = god.chat('Queue');
  queue.edit(queued, queue.add(queued, 'Send the invoice').id, 'Send the invoice to Sara');
  queue.add(queued, 'Then call him');

  new PlanStore(db).draft(god.chat('To approve'), null, 'Do it');

  const file = path.join(dir, 'majarra.db');
  db.prepare('VACUUM INTO ?').run(file);
  kit.runner.suspend();
  expect(threads.list().length).toBeGreaterThan(9);
  return { file, chat: kit.chat, goals, queued };
}

/** What the app does at its start with a database it opened, in main's order. Nothing of it may reach an engine by itself. */
function start(db: DatabaseSync, chat: string, play: Play = () => DONE) {
  const kit = new JobKit(play, { apps: () => ['Gmail'] }, {}, { db, chat });
  const { god, orchestrator } = kit;
  god.god.restart({ crashed: true, updated: false });
  endCutShortRuns(db);
  new TeamRunner({ db } as never).recover();
  const resumed = kit.runner.resume() + kit.runner.recheck();
  const routines = new RoutineStore(db);
  const scheduler = new RoutineScheduler({ db, routines, runs: new RoutineRuns({ db }), threads: god.threads, orchestrator });
  scheduler.start();
  scheduler.fireEvent({ source: 'webhook', name: 'mail', text: 'New mail' });
  scheduler.stop();
  return { kit, resumed, scheduler };
}

const KEPT = "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%_fts%' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations'";
const counts = (db: DatabaseSync): Record<string, number> =>
  Object.fromEntries((rows(db, KEPT) as { name: string }[]).map(({ name }) => [name, (db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get() as { n: number }).n]));

/** An older app finds the data a newer one used, and the person opens the copy from before that update. */
function openCopy(file: string): ReturnType<typeof openMigrated> {
  const db = openDatabase(file);
  const copied = copyBeforeMigrating(db, file, known + 1);
  if (copied.kind !== 'kept') throw new Error(copied.kind);
  db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, 'later', '2026-12-25T10:00:00.000Z')").run(known + 1);
  db.exec('DELETE FROM queued_message');
  db.close();
  openSafetyCopy(file, copied.file);
  const opened = openMigrated(file);
  open.push(opened.db);
  return opened;
}

describe('a copy of the data that was at work', () => {
  it('starts nothing by itself when it is opened, and loses nothing', async () => {
    const { file, chat, goals, queued } = await atWork();
    const { db, paused } = openCopy(file);
    expect(paused).toEqual({ routines: 2, jobs: 5, messages: 2 });
    const before = counts(db);
    const { kit, resumed, scheduler } = start(db, chat);
    await kit.runner.idle();
    await scheduler.idle();

    expect(resumed).toBe(0);
    expect(kit.player.prompts).toEqual([]);
    // The two runs that were cut short say so in the chat's record; nothing else is new or gone.
    expect(counts(db)).toEqual({ ...before, run_event: (before.run_event ?? 0) + 2 });
    expect(rows(db, 'SELECT DISTINCT status FROM goal_job')).toEqual([{ status: 'blocked' }]);
    expect(rows(db, "SELECT id FROM run WHERE status IN ('queued', 'running')")).toEqual([]);
    expect(rows(db, "SELECT id FROM model_team_run WHERE status = 'running'")).toEqual([]);
    expect(kit.god.god.state().sessions).toEqual([]);
    expect((await kit.god.judge(chat, bash('rm -rf build'))).action).toBe('off');
    expect(rows(db, "SELECT why FROM god_entry WHERE kind = 'bought'")).toEqual([{ why: 'It is not known whether this went through.' }]);
    expect(new QueuedMessages(db).list(queued).map((m) => [m.text, m.held])).toEqual([
      ['Send the invoice to Sara', true],
      ['Then call him', true],
    ]);
    expect(rows(db, 'SELECT status FROM thread_plan')).toEqual([{ status: 'draft' }]);
    // A question of the bot's own stays; what a step waits for can still be read.
    expect(kit.job(goals.asks).block?.question).toBe('Which day?');
    expect(kit.job(goals.connect).block).toMatchObject({ kind: 'decision', prepared: 'Step 1 ("Mail it"): Connect gmail' });
    expect(kit.job(goals.over).block?.question).toMatch(/older copy/);
  });

  it('would all start by itself without the pause', async () => {
    const { file, chat } = await atWork();
    const { db, paused } = openMigrated(file);
    open.push(db);
    expect(paused).toBeNull();
    const { kit, resumed } = start(db, chat, () => new Promise(() => undefined));
    expect(resumed).toBe(4);
    // Those four goals, less one that asks about God mode first, and the two routines.
    await vi.waitFor(() => expect(kit.player.prompts.length).toBeGreaterThanOrEqual(5));
    expect(kit.player.prompts.filter((p) => p.includes('Report'))).toHaveLength(2);
    expect(kit.god.god.state().sessions).toHaveLength(2);
  });

  it('a goal goes on when the person says so, with every word they said', async () => {
    const { file, chat, goals } = await atWork();
    const { db } = openCopy(file);
    const { kit } = start(db, chat);
    kit.write('x.txt');

    kit.runner.answer(goals.answered, 'Go on');
    await kit.runner.idle();
    expect(kit.player.prompts[0]).toMatch(/Go on[\s\S]*Friday at 8 pm/);

    // It was in God mode, which is over: the choice is asked, and what they said is not lost.
    kit.player.prompts.length = 0;
    kit.runner.answer(goals.god, 'The text is written already');
    await kit.runner.idle();
    expect(kit.player.prompts).toEqual([]);
    expect(kit.job(goals.god).block?.kind).toBe('god_over');
    kit.runner.answer(goals.god, 'Ask me step by step');
    await kit.runner.idle();
    expect(kit.player.prompts[0]).toMatch(/Ask me step by step[\s\S]*The text is written already/);

    kit.player.prompts.length = 0;
    kit.runner.answer(goals.connect, 'I sent it myself');
    await kit.runner.idle();
    expect(kit.job(goals.connect).block?.kind).toBe('parked');
    kit.runner.answer(goals.connect, 'Go on');
    await kit.runner.idle();
    expect(kit.player.prompts[0]).toMatch(/I sent it myself/);
  });
});
