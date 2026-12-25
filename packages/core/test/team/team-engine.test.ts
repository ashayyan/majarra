/**
 * A chat whose team is on, end to end: the person's message or a goal's turn goes through the real
 * orchestrator, team engine, runner, job runner and store. Only the vendors' engines are played.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineErrorCode, EngineEvent, ModelTeam, RunEventPayload, TeamDraft, TeamRole } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorktreeManager } from '../../src/coding/worktree-manager.js';
import { withWorktreeTurns } from '../../src/coding/worktree-turns.js';
import { EngineRouter } from '../../src/engines/engine-router.js';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import { CANCEL_DEADLINE_MS, type EngineAdapter, type EngineRunRequest } from '../../src/engines/types.js';
import { EvidenceChecker } from '../../src/jobs/evidence.js';
import { JobRunner } from '../../src/jobs/job-runner.js';
import { JobStore } from '../../src/jobs/job-store.js';
import { UsageLedger } from '../../src/ledger/usage-ledger.js';
import { MachineStore } from '../../src/machines/machine-store.js';
import { endCutShortRuns } from '../../src/orchestrator/cut-short.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { RoutineForecaster } from '../../src/routines/forecast.js';
import { RoutineRuns } from '../../src/routines/routine-runs.js';
import { RoutineStore } from '../../src/routines/routine-store.js';
import { BotStore, QueuedMessages, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { ChatFamily } from '../../src/team/family.js';
import { chatTeams, withTeams } from '../../src/team/team-engine.js';
import { TeamFigures } from '../../src/team/team-figures.js';
import { TeamRows } from '../../src/team/team-rows.js';
import { TeamRunner } from '../../src/team/team-runner.js';
import { EVER, Evidence } from '../../src/trophies/evidence.js';
import { fence } from '../jobs/job-god-kit.js';
import { draftOf, role } from './team-roles.js';

const ENGINES = ['openai', 'claude', 'codex', 'antigravity', 'gemini'];
const DONE = fence('done', {});
const say = (text: string, ms = 0, costUsd = 0.01): FakeScript => [
  ...(ms > 0 ? [{ kind: 'delay', ms } as const] : []),
  { kind: 'emit', event: { type: 'usage', inputTokens: 1000, outputTokens: 500, costUsd, model: 'gpt-x' } },
  { kind: 'emit', event: { type: 'text_delta', text } },
  { kind: 'emit', event: { type: 'result', status: 'completed' } },
];
const fails = (code: EngineErrorCode, text?: string): FakeScript => [
  ...(text === undefined ? [] : [{ kind: 'emit', event: { type: 'text_delta', text } } as const]),
  { kind: 'emit', event: { type: 'error', code, message: 'no', retryable: true } },
];
const forever: FakeScript = [{ kind: 'delay', ms: 60_000 }];

interface Seen {
  readonly engine: string;
  /** The role's name, read from its chat's title; the chat's own title for its bot. */
  readonly who: string;
  readonly n: number;
  readonly request: EngineRunRequest;
}

let db: DatabaseSync;
let work: string;
let threads: ThreadStore;
let bots: BotStore;
let rows: TeamRows;
let worktrees: WorktreeManager;
let orch: Orchestrator;
let runner: TeamRunner;
let jobs: JobRunner;
let events: RunEventPayload[];
let botId: string;
let chat: string;
let seen: Seen[];
let answer: (turn: Seen) => FakeScript | string;
let away: boolean;

class Fake implements EngineAdapter {
  readonly #live = new Map<string, FakeEngine>();
  constructor(readonly id: string) {}
  detect = (): ReturnType<FakeEngine['detect']> => new FakeEngine().detect();
  send: EngineAdapter['send'] = (runId, input) => this.#live.get(runId)?.send(runId, input) ?? Promise.reject(new Error('gone'));
  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    const who = (threads.summary(request.threadId)?.title ?? '').replace(/ \(for .*$/, '');
    const turn: Seen = { engine: this.id, who, n: seen.filter((s) => s.who === who).length, request };
    seen.push(turn);
    const script = answer(turn);
    const engine = new FakeEngine({ scripts: { [request.prompt]: typeof script === 'string' ? say(script) : script } });
    this.#live.set(request.runId, engine);
    try {
      yield* engine.start(request, signal);
    } finally {
      this.#live.delete(request.runId);
    }
  }
}

const engines = (): EngineRouter => new EngineRouter({ defaultEngine: 'claude', engines: Object.fromEntries(ENGINES.map((id) => [id, new Fake(id)])) });
/** The app as main puts it together. Called again on the same database, it is the app after a restart. */
const start = (extra: Partial<OrchestratorOptions> = {}): void => {
  const teamFor = chatTeams(db);
  worktrees = new WorktreeManager({ db, rootDir: path.join(work, 'copies') });
  orch = new Orchestrator({
    db,
    threads,
    engine: withWorktreeTurns(withTeams(engines(), { db, teamFor, runner: () => runner }), worktrees),
    onEvent: (e) => events.push(e),
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    teamFor,
    cwdFor: (id) => worktrees.cwdFor(id),
    queue: new QueuedMessages(db),
    ...extra,
  });
  runner = new TeamRunner({
    db,
    orchestrator: orch,
    threads,
    bots,
    family: new ChatFamily(db),
    machines: new MachineStore(db),
    figures: new TeamFigures({ db, book: { lookup: () => null } }),
    policy: { unattended: () => away },
  });
  jobs = new JobRunner({
    db,
    orchestrator: orch,
    checker: new EvidenceChecker({ workspaceDirs: [work], fetch: () => Promise.resolve({ status: 200 }) }),
    busyWaitMs: 1,
  });
};

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  work = mkdtempSync(path.join(tmpdir(), 'majarra-team-'));
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rows = new TeamRows(db);
  events = [];
  seen = [];
  away = false;
  answer = ({ who, n }) => `${who} answer ${String(n + 1)}`;
  start();
  botId = bots.create({ name: 'Lead', avatar: 'sky', engine: 'claude', approvalLevel: 'ask_risky' }).id;
  chat = threads.create({ title: 'Ship it', botId }).id;
});
afterEach(async () => {
  await orch.cancelAll();
  db.close();
  rmSync(work, { recursive: true, force: true });
});

/** Turns a team on in the chat. */
function teamOn(roles: TeamRole[], over: Partial<TeamDraft> = {}): ModelTeam {
  const draft = draftOf(botId, 'Crew', roles, over);
  const id = crypto.randomUUID();
  rows.addTeam(id, draft);
  db.prepare('UPDATE thread SET team_id = ? WHERE id = ?').run(id, chat);
  return { ...draft, id, createdAt: '', updatedAt: '' };
}

const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 600; i += 1) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('waited too long');
};
const who = (): string[] => seen.map((s) => s.who);
const newest = () => {
  const row = rows.newestOn(chat);
  if (row === null) throw new Error('no team run');
  return row;
};
const states = (): string[] => rows.roles(newest().id).map((r) => `${(r.role as TeamRole).label} ${r.status}`);
interface RunRow {
  readonly id: string;
  readonly engine: string;
  readonly model: string | null;
  readonly status: string;
  readonly code: string | null;
  readonly why: unknown;
}
const chatRuns = (id = chat): RunRow[] =>
  (db.prepare('SELECT id, engine, model, status, error_code AS code, why_json AS why FROM run WHERE thread_id = ? ORDER BY rowid').all(id) as unknown as (RunRow & { why: string | null })[]).map((r) => ({
    ...r,
    why: r.why === null ? null : (JSON.parse(r.why) as unknown),
  }));
const replies = (id = chat): string[] =>
  (db.prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'assistant' ORDER BY created_at, rowid").all(id) as { text: string }[]).map((m) => m.text);
const running = (): number => (db.prepare("SELECT COUNT(*) AS n FROM run WHERE status = 'running'").get() as { n: number }).n;
const send = (text: string) => orch.send({ threadId: chat, text });

const PLAN = fence('plan', [{ title: 'Write the page', evidence: { kind: 'file', path: 'site/index.html' } }]);
const ship = (): void => {
  mkdirSync(path.join(work, 'site'), { recursive: true });
  writeFileSync(path.join(work, 'site/index.html'), '<h1>Hi</h1>');
};
const jobOf = () => new JobStore(db).latestFor(chat);
const jobStatus = (id: string): string | undefined => (jobOf()?.id === id ? jobOf()?.status : undefined);
/** Five roles, each on an engine of its own. */
const five = (over: { builder?: Partial<TeamRole>; reviewer?: Partial<TeamRole> } = {}): TeamRole[] => [
  role({ kind: 'planner', engine: 'openai', model: 'gpt-x' }),
  role({ kind: 'researcher', engine: 'gemini', model: 'gemini-x', effort: null }),
  role({ kind: 'builder', engine: 'claude', model: null, effort: null, ...over.builder }),
  role({ kind: 'executor', engine: 'codex', model: null, effort: null }),
  role({ kind: 'reviewer', engine: 'antigravity', model: null, effort: null, reviews: { sendBacks: 2 }, ...over.reviewer }),
];
const play = ({ who, n }: Seen): string => {
  if (who === 'Planner') return `The plan.${PLAN}`;
  if (who === 'Executor') ship();
  return who === 'Reviewer' ? `Checked, it is good.${DONE}` : `${who} ${String(n + 1)}`;
};

describe('a team that works a goal', () => {
  it('five roles on five engines finish it, each step to the next', async () => {
    teamOn(five());
    answer = play;
    const job = jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => jobStatus(job.id) === 'done');
    expect(seen.map((s) => [s.who, s.engine])).toEqual([
      ['Planner', 'openai'],
      ['Researcher', 'gemini'],
      ['Builder', 'claude'],
      ['Executor', 'codex'],
      ['Reviewer', 'antigravity'],
    ]);
    expect(chatRuns().map((r) => [r.engine, r.model, r.status])).toEqual([
      ['team', null, 'done'],
      ['team', null, 'done'],
    ]);
    expect(replies()).toEqual([`The plan.${PLAN}`, `Checked, it is good.${DONE}`]);
    expect(jobOf()?.items.map((i) => i.status)).toEqual(['done']);
  });

  it('a role whose engine reaches its limit is taken over by its backup, and the goal is still finished', async () => {
    teamOn(five({ builder: { backups: [{ engine: 'openai', model: 'gpt-x' }] } }));
    answer = (turn) => (turn.engine === 'claude' ? fails('RATE_LIMITED', 'Half of the pa') : play(turn));
    const job = jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => jobStatus(job.id) === 'done');
    expect(seen.filter((s) => s.who === 'Builder').map((s) => s.engine)).toEqual(['claude', 'openai']);
    expect(who().filter((w) => w === 'Researcher')).toHaveLength(1);
    const builder = rows.roles(newest().id)[2]?.threadId ?? '';
    expect(chatRuns(builder).map((r) => [r.engine, r.status, r.why])).toEqual([
      ['claude', 'error', null],
      ['openai', 'done', { code: 'backup', detail: 'claude RATE_LIMITED' }],
    ]);
  });

  it('a reviewer sends the work back with notes and passes it the second time', async () => {
    teamOn(five());
    answer = (turn) => (turn.who === 'Reviewer' && turn.n === 0 ? 'SEND BACK TO Builder: the title is missing' : play(turn));
    const job = jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => jobStatus(job.id) === 'done');
    expect(who()).toEqual(['Planner', 'Researcher', 'Builder', 'Executor', 'Reviewer', 'Builder', 'Executor', 'Reviewer']);
    expect(seen[5]?.request.prompt).toContain('> the title is missing');
    expect(newest()).toMatchObject({ status: 'done', sentBack: 1 });
    // One step of the goal, one reply of the chat, however often the work went round.
    expect(chatRuns()).toHaveLength(2);
  });

  it('stopped half way: the chat, its roles and the goal stop, and nothing more starts', async () => {
    teamOn(five());
    answer = (turn) => (turn.who === 'Builder' ? forever : play(turn));
    const job = jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => who().includes('Builder'));
    const at = Date.now();
    expect(orch.cancelThread(chat)).toBe(true);
    await until(() => jobStatus(job.id) === 'cancelled');
    expect(Date.now() - at).toBeLessThan(CANCEL_DEADLINE_MS);
    await until(() => newest().status !== 'running');
    expect(newest().status).toBe('cancelled');
    expect(states()).toEqual(['Planner not_started', 'Researcher done', 'Builder cancelled', 'Executor not_started', 'Reviewer not_started']);
    expect([running(), orch.busyThreadCount]).toEqual([0, 0]);
    expect(who()).toEqual(['Planner', 'Researcher', 'Builder']);
    expect(existsSync(path.join(work, 'site/index.html'))).toBe(false);
  });

  it('goes on after a restart with what its roles had finished', async () => {
    teamOn(five());
    answer = (turn) => (turn.who === 'Executor' ? forever : play(turn));
    const job = jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => who().includes('Executor'));
    // The app went away in the middle of the executor's part, and starts again.
    const cut = newest().id;
    jobs.suspend();
    orch.abortAll();
    db.prepare("UPDATE run SET status = 'running', ended_at = NULL WHERE status = 'cancelled'").run();
    db.prepare("UPDATE model_team_run SET status = 'running', ended_at = NULL WHERE id = ?").run(cut);
    seen = [];
    answer = play;
    start();
    endCutShortRuns(db);
    expect(runner.recover()).toBe(1);
    jobs.resume();
    await until(() => jobStatus(job.id) === 'done');
    expect(who()).toEqual(['Executor', 'Reviewer']);
    expect(seen[0]?.request.prompt).toContain('> Builder 1');
    expect(newest()).toMatchObject({ status: 'done', resumedFrom: cut });
  });

  it('planning reaches only the planner, with the words as they are and nothing held back', async () => {
    teamOn([role({ kind: 'researcher' }), role({ kind: 'planner', engine: 'antigravity', model: null, effort: null }), role({ kind: 'builder' })]);
    answer = ({ who }) => (who === 'Planner' ? fence('clarify', { questions: ['Which page?'] }) : 'no');
    jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => replies().length === 1 && orch.busyThreadCount === 0);
    expect(who()).toEqual(['Planner']);
    const asked = db.prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'user'").get(chat) as { text: string };
    expect(seen[0]?.request.prompt).toBe(asked.text);
    expect(seen[0]?.request.access).toBeUndefined();
  });

  it('knows a goal turn from a message, also with nothing around the team engine', async () => {
    start({ engine: withTeams(engines(), { db, teamFor: chatTeams(db), runner: () => runner }) });
    teamOn(five());
    answer = play;
    const job = jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => jobStatus(job.id) === 'done');
    expect(who()).toEqual(['Planner', 'Researcher', 'Builder', 'Executor', 'Reviewer']);
  });

  it('a blocked builder asks the person and the reviewer does not run', async () => {
    teamOn(five());
    const blocked = fence('blocked', { kind: 'decision', question: 'Blue or green?' });
    answer = (turn) => (turn.who === 'Builder' ? `I need to know.${blocked}` : play(turn));
    jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => jobOf()?.status === 'blocked');
    expect(who()).toEqual(['Planner', 'Researcher', 'Builder']);
    expect(jobOf()?.block).toMatchObject({ kind: 'decision', question: 'Blue or green?' });
    expect(replies().at(-1)).toBe(`I need to know.${blocked}`);
  });

  it('a false done from the last role still fails the evidence check', async () => {
    teamOn(five());
    answer = (turn) => (turn.who === 'Executor' && turn.n === 0 ? 'I wrote it, trust me' : play(turn));
    const job = jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => jobStatus(job.id) === 'done');
    // The first try said done with no file, so the step was tried again, from its first role.
    expect(who().filter((w) => w === 'Executor')).toHaveLength(2);
    expect(who().filter((w) => w === 'Researcher')).toHaveLength(2);
    expect(jobOf()?.items[0]?.attempts).toBe(2);
  });

  it('the last role is told to end with the block the step asks for, and the others are not', async () => {
    teamOn(five());
    answer = play;
    const job = jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => jobStatus(job.id) === 'done');
    const told = seen.filter((s) => s.request.prompt.includes('End it with the block'));
    expect(told.map((s) => s.who)).toEqual(['Reviewer']);
  });
});

/** A bot with nothing left to spend today; its roles cannot start. */
function broke(): string {
  const id = bots.create({ name: 'Paid', avatar: 'sky', engine: 'openai', model: 'gpt-x', approvalLevel: 'ask_risky' }).id;
  start({ budget: { check: (bot) => (bot === id && spent ? { botId: bot, capUsd: 1, spentUsd: 1 } : null), runCostUsd: () => 0 } });
  return id;
}
let spent = true;
beforeEach(() => {
  spent = true;
});
const planner = () => role({ kind: 'planner', engine: 'claude', model: null, effort: null });

describe('a team that a limit or the terms of an engine stopped', () => {
  it('is no work done: the goal asks about the limit, though its file is there already', async () => {
    const paid = broke();
    ship();
    teamOn([planner(), role({ kind: 'builder', botId: paid })]);
    answer = play;
    const job = jobs.start({ threadId: chat, goal: 'Change the title of the page', tries: 'no_limit' });
    await until(() => jobOf()?.status !== 'running' && jobOf()?.status !== 'planning');
    expect(jobOf()).toMatchObject({ status: 'blocked', block: { kind: 'cap', position: 0, question: 'A spending limit stopped Builder. Should the goal go on?' } });
    expect(jobOf()?.items[0]).toMatchObject({ status: 'open', attempts: 0 });
    expect(who()).toEqual(['Planner']);
    spent = false;
    expect(jobs.answer(job.id, 'Go on')).toBe(true);
    await until(() => jobStatus(job.id) === 'done');
    expect(who()).toEqual(['Planner', 'Builder']);
  });

  it('a goal that goes on by itself waits for the engine that hit its limit, not for one a backup stood in for', async () => {
    let limited = true;
    ship();
    teamOn([planner(), role({ kind: 'builder', stage: 1, engine: 'codex', model: null, effort: null, backups: [{ engine: 'openai', model: 'gpt-x' }] }), role({ kind: 'executor', stage: 1, engine: 'gemini', model: 'gemini-x', effort: null })]);
    answer = (turn) => (turn.engine === 'codex' || (limited && turn.engine === 'gemini') ? fails('RATE_LIMITED') : play(turn));
    const asked: string[] = [];
    jobs = new JobRunner({
      db,
      orchestrator: orch,
      checker: new EvidenceChecker({ workspaceDirs: [work], fetch: () => Promise.resolve({ status: 200 }) }),
      sleep: () => new Promise((r) => setTimeout(r, 1)),
      limitReset: (engine) => {
        asked.push(engine);
        limited = false;
        return null;
      },
    });
    const job = jobs.start({ threadId: chat, goal: 'Change the title of the page', persist: true });
    await until(() => jobStatus(job.id) === 'done');
    expect(asked).toEqual(['gemini']);
  });

  it('while planning, the goal asks about the limit and not what done looks like', async () => {
    const paid = broke();
    teamOn([{ ...planner(), engine: 'openai', model: 'gpt-x', botId: paid }, role({ kind: 'builder' })]);
    jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => jobOf()?.status === 'blocked');
    expect(jobOf()?.block).toMatchObject({ kind: 'cap', question: 'A spending limit stopped Planner. Should the goal go on?' });
    expect(chatRuns()).toHaveLength(1);
  });

  it("a role's own limit stops the goal the same way, and what the person had said is kept for the step", async () => {
    let asked = false;
    teamOn([planner(), role({ kind: 'builder', capUsd: 0.005 }), role({ kind: 'reviewer' })]);
    answer = (turn) => {
      if (turn.who !== 'Builder' || asked) return play(turn);
      asked = true;
      return fence('blocked', { kind: 'decision', question: 'Blue or green?' });
    };
    const job = jobs.start({ threadId: chat, goal: 'Put a page online' });
    await until(() => jobOf()?.status === 'blocked');
    answer = (turn) => (turn.who === 'Builder' ? `${'word '.repeat(5)}\n\n\`\`\`majarra-ask\nWhich green?\n\`\`\`` : play(turn));
    rows.changeTeam(String((db.prepare('SELECT team_id AS id FROM thread WHERE id = ?').get(chat) as { id: string }).id), draftOf(botId, 'Crew', [planner(), role({ kind: 'builder', capUsd: 0.005 }), role({ kind: 'sidekick' })]));
    jobs.answer(job.id, 'Green, like the logo');
    await until(() => jobOf()?.status === 'blocked' && jobOf()?.block?.kind === 'cap');
    expect(jobOf()?.block?.question).toBe('Builder reached the limit you set for it. Should the goal go on?');
    expect(jobOf()?.items[0]?.answer).toBe('Green, like the logo');
    answer = play;
    seen = [];
    ship();
    jobs.answer(job.id, 'Yes, once more');
    await until(() => jobStatus(job.id) === 'done');
    expect(seen[0]?.request.prompt).toContain('Green, like the logo\nYes, once more');
  });

  it('refused by the terms of an engine, the goal asks with the team’s reason, also outside God mode', async () => {
    ship();
    teamOn([planner(), role({ kind: 'executor', engine: 'antigravity', model: null, effort: null })]);
    answer = (turn) => {
      away = true;
      return play(turn);
    };
    jobs.start({ threadId: chat, goal: 'Change the title of the page' });
    await until(() => jobOf()?.status !== 'running' && jobOf()?.status !== 'planning');
    expect(newest().status).toBe('refused');
    expect(chatRuns().at(-1)).toMatchObject({ status: 'error', code: 'TEAM_REFUSED' });
    expect(jobOf()).toMatchObject({ status: 'blocked', block: { kind: 'decision', position: 0 } });
    expect(jobOf()?.block?.question).toBe(
      'Executor cannot work in this team now: its engine may only work while you are here, and none of its backups can take over. Change the team, then tell me to go on.',
    );
  });

  it('ends the message as a stop: the queue is held and the reply says why', async () => {
    const ended: string[] = [];
    const paid = broke();
    teamOn([role({ kind: 'builder', botId: paid }), role({ kind: 'reviewer' })]);
    const started = send('One');
    for (const text of ['Two', 'Three']) orch.queueMessage(chat, text);
    ended.push(await started.done);
    await until(() => orch.busyThreadCount === 0);
    // A routine writes down this same end.
    expect(ended).toEqual(['error']);
    expect(chatRuns()[0]).toMatchObject({ status: 'error', code: 'TEAM_LIMIT' });
    expect(threads.get(chat)?.lastRunError).toEqual({ code: 'TEAM_LIMIT', kept: true });
    expect(replies()).toEqual(['A spending limit stopped Builder.']);
    expect(orch.queuedMessages(chat).map((q) => q.text)).toEqual(['Two', 'Three']);
    expect(newest().status).toBe('budget');
  });

  it('leaves no plan in plan mode', async () => {
    const paid = broke();
    teamOn([{ ...planner(), engine: 'openai', model: 'gpt-x', botId: paid }, role({ kind: 'builder' })]);
    orch.setPlanMode(chat, true);
    await send('Plan a trip').done;
    expect(replies()).toEqual(['A spending limit stopped Planner.']);
    expect(orch.planOf(chat).plan).toBeNull();
  });
});

it('a goal whose reviewer never approved says so on the step', async () => {
  teamOn(five());
  answer = (turn) => (turn.who === 'Reviewer' ? `SEND BACK: the page shows\nthe wrong price${DONE}` : play(turn));
  const job = jobs.start({ threadId: chat, goal: 'Put a page online' });
  await until(() => jobStatus(job.id) === 'done');
  expect(newest().status).toBe('sent_back_limit');
  expect(jobOf()?.items[0]?.proof).toBe('site/index.html exists (11 bytes). Reviewer still asks for: the page shows the wrong price');
});

it("a role never answers on its bot's light model", async () => {
  const api = bots.create({ name: 'Api', avatar: 'sky', engine: 'openai', model: 'gpt-x', lightModel: 'gpt-mini', approvalLevel: 'ask_risky' }).id;
  chat = threads.create({ title: 'Api chat', botId: api }).id;
  teamOn([role({ kind: 'builder', model: null }), role({ kind: 'sidekick' })], { asks: 1 });
  answer = ({ who, n }) => (who === 'Builder' ? (n < 2 ? 'Hm\n\n```majarra-ask\nhow much?\n```' : 'The whole answer') : '42');
  await send('Build the whole shop with a cart, a checkout page and an admin page').done;
  expect(seen.filter((s) => s.who === 'Builder').map((s) => s.request.model)).toEqual(['gpt-x', 'gpt-x', 'gpt-x']);
  // The bot's own chat still uses it.
  db.prepare('UPDATE thread SET team_id = NULL WHERE id = ?').run(chat);
  await send('Thanks').done;
  expect(seen.at(-1)?.request.model).toBe('gpt-mini');
});

describe('a message to a chat whose team is on', () => {
  it('gives one run on the chat, one reply and one end', async () => {
    const ended: string[] = [];
    start({ onRunEnded: ({ threadId }) => ended.push(threadId) });
    teamOn(five());
    const started = send('Ship the page, and check every link on it twice');
    expect(await started.done).toBe('done');
    expect(chatRuns()).toEqual([{ id: started.runId, engine: 'team', model: null, status: 'done', code: null, why: { code: 'team', detail: 'Crew' } }]);
    expect(replies()).toEqual(['Reviewer answer 1']);
    expect(ended.filter((id) => id === chat)).toHaveLength(1);
    const mine = events.filter((e) => e.threadId === chat).map((e) => e.event);
    expect(mine.map((e) => [e.type, e.seq])).toEqual([
      ['text_delta', 0],
      ['result', 1],
    ]);
    // What the team did is never in the chat's own steps, and its run carries no cost of its own.
    expect(db.prepare('SELECT COUNT(*) AS n FROM usage_event WHERE run_id = ?').get(started.runId)).toEqual({ n: 0 });
  });

  it('a follow-up queued while the team works runs after it', async () => {
    teamOn([role({ kind: 'builder' }), role({ kind: 'reviewer' })]);
    answer = ({ who, n }) => say(`${who} ${String(n + 1)}`, 15);
    send('Write the page');
    await until(() => seen.length === 1);
    expect(await orch.steer(chat, 'And a footer')).toMatchObject({ outcome: 'queued', reason: 'engine' });
    expect(orch.queuedMessages(chat).map((q) => q.text)).toEqual(['And a footer']);
    await until(() => chatRuns().length === 2 && orch.busyThreadCount === 0);
    expect(who()).toEqual(['Builder', 'Reviewer', 'Builder', 'Reviewer']);
    expect(seen[2]?.request.prompt).toContain('And a footer');
    expect(replies()).toEqual(['Reviewer 1', 'Reviewer 2']);
  });

  it('Stop all ends chat and roles', async () => {
    teamOn([role({ kind: 'builder', stage: 0 }), role({ kind: 'executor', stage: 0 }), role({ kind: 'reviewer', stage: 1 })]);
    answer = () => forever;
    const started = send('Write the page');
    await until(() => seen.length === 2);
    expect(await orch.stopAll()).toEqual({ stopped: 3 });
    expect(await started.done).toBe('cancelled');
    await until(() => newest().status !== 'running');
    expect([running(), orch.busyThreadCount, seen.length, newest().status]).toEqual([0, 0, 2, 'cancelled']);
  });

  it('a stop for the chat ends its team and is answered once every role has ended', async () => {
    teamOn([role({ kind: 'builder', stage: 0 }), role({ kind: 'executor', stage: 0 }), role({ kind: 'reviewer', stage: 1 })]);
    answer = () => forever;
    const started = send('Write the page');
    await until(() => seen.length === 2);
    await runner.stop(threads.create({ title: 'Another' }).id);
    expect(newest().status).toBe('running');
    await runner.stop(chat);
    expect([newest().status, seen.length]).toEqual(['cancelled', 2]);
    expect(await started.done).toBe('cancelled');
    expect(running()).toBe(0);
    await runner.stop(chat);
  });

  it("today's money for the chat is the roles' sum, once", async () => {
    teamOn(five());
    answer = ({ who }) => say(`${who} done`, 0, 0.25);
    await send('Ship the page').done;
    const ledger = new UsageLedger({ db });
    ledger.runChanged(null);
    expect(ledger.today().costUsd).toBeCloseTo(1.25, 9);
  });

  it('a short message goes to the sidekick with its reason, a goal step never does', async () => {
    teamOn([...five(), role({ kind: 'sidekick', label: 'Helper', engine: 'openai' })], { quick: true });
    answer = play;
    await send('What is 2 + 2?').done;
    expect(seen.map((s) => [s.who, s.engine])).toEqual([['Helper', 'openai']]);
    expect(seen[0]?.request.prompt).toContain('What is 2 + 2?');
    expect(seen[0]?.request.prompt).not.toContain('majarra-ask');
    expect(chatRuns()[0]).toMatchObject({ engine: 'team', status: 'done', why: { code: 'short_message', detail: 'Helper' } });
    expect(replies()).toEqual(['Helper 1']);
    seen = [];
    await send(`Ship the page. ${'It has to be good. '.repeat(20)}`).done;
    expect(who()).toEqual(['Planner', 'Researcher', 'Builder', 'Executor', 'Reviewer']);
    // Sent with nobody there, or with a picture: the whole team.
    seen = [];
    await orch.send({ threadId: chat, text: 'Do the usual', unattended: true }).done;
    await orch.send({ threadId: chat, text: 'What is this?', pictures: [{ data: new Uint8Array([1]), mimeType: 'image/png', name: 'a.png' }] }).done;
    expect(who()).not.toContain('Helper');
    seen = [];
    const job = jobs.start({ threadId: chat, goal: 'Go' });
    await until(() => jobStatus(job.id) === 'done');
    expect(who()).not.toContain('Helper');
  });

  it('Run now of a routine is there with the person; its schedule is not', async () => {
    teamOn([role({ kind: 'executor', engine: 'antigravity', model: null, effort: null })]);
    answer = play;
    await orch.send({ threadId: chat, text: 'Do the usual', unattended: true, presence: 'away' }).done;
    expect(seen).toEqual([]);
    expect(replies().at(-1)).toContain('while you are here');
    await orch.send({ threadId: chat, text: 'Do the usual', unattended: true, presence: 'here' }).done;
    expect(seen.map((s) => s.engine)).toEqual(['antigravity']);
  });

  it("a Codex role works in the chat's own copy", async () => {
    const copy = path.join(work, 'copy');
    mkdirSync(copy);
    db.prepare("INSERT INTO thread_worktree (thread_id, repo_dir, dir, branch, base_commit, created_at) VALUES (?, ?, ?, 'majarra/x', 'abc', 'a')").run(chat, work, copy);
    teamOn([role({ kind: 'builder', engine: 'codex', model: null, effort: null }), role({ kind: 'reviewer' })]);
    await send('Write the page').done;
    expect(seen.map((s) => [s.engine, s.request.cwd])).toEqual([
      ['codex', copy],
      ['openai', copy],
    ]);
  });

  it('reads the team afresh for each message, and goes back to the bot without one', async () => {
    const team = teamOn([role({ kind: 'builder' }), role({ kind: 'reviewer' })]);
    await send('One').done;
    rows.changeTeam(team.id, draftOf(botId, 'Crew', [role({ id: 'x1', kind: 'executor' }), role({ kind: 'reviewer' })]));
    await send('Two').done;
    expect(who()).toEqual(['Builder', 'Reviewer', 'Executor', 'Reviewer']);
    db.prepare('UPDATE thread SET team_id = NULL WHERE id = ?').run(chat);
    seen = [];
    await send('Three').done;
    expect(seen.map((s) => [s.who, s.engine, s.request.fresh])).toEqual([['Ship it', 'claude', true]]);
  });

  it('a role that cannot go on ends the chat with its reason, holds the queue and goes on with the same words', async () => {
    teamOn([role({ kind: 'builder' }), role({ kind: 'reviewer' })]);
    answer = ({ who }) => (who === 'Reviewer' ? fails('RATE_LIMITED') : 'The page');
    const started = send('Write the page');
    orch.queueMessage(chat, 'And a footer');
    expect(await started.done).toBe('error');
    expect(chatRuns()[0]).toMatchObject({ status: 'error', code: 'RATE_LIMITED' });
    expect(replies()[0]).toContain('Reviewer could not finish its part. Its engine reached a limit.');
    expect(orch.queuedMessages(chat)).toHaveLength(1);
    seen = [];
    answer = () => 'Good';
    expect(await send('Write the page').done).toBe('done');
    expect(who()[0]).toBe('Reviewer');
  });

  it('a role whose bot was deleted is named and nothing starts', async () => {
    const gone = bots.create({ name: 'Gone', avatar: 'gold' }).id;
    teamOn([role({ kind: 'builder', botId: gone }), role({ kind: 'reviewer' })]);
    bots.delete(gone);
    expect(await send('Write the page').done).toBe('error');
    expect(replies()[0]).toContain('Builder');
    expect(seen).toEqual([]);
  });

  it('a stop is answered in time while a role is slow to end', async () => {
    teamOn([role({ kind: 'builder' })]);
    const real = runner;
    let ended = false;
    runner = { prepare: (id: string, team: ModelTeam) => real.prepare(id, team), run: () => new Promise(() => setTimeout(() => (ended = true), 5_000).unref()) } as unknown as TeamRunner;
    const started = send('Write the page');
    await until(() => rows.newestOn(chat) !== null);
    const at = Date.now();
    orch.cancelThread(chat);
    expect(await started.done).toBe('cancelled');
    expect(Date.now() - at).toBeLessThan(CANCEL_DEADLINE_MS);
    expect(ended).toBe(false);
  });

  it('the money limits and account of the chat’s bot are for its roles, never for the team’s own run', async () => {
    const asked: string[] = [];
    start({
      budget: { check: (id) => ({ botId: id, capUsd: 1, spentUsd: 1 }), runCostUsd: () => 0 },
      accounts: {
        pick: (input) => {
          asked.push(input.engine);
          return null;
        },
        started: () => undefined,
        runEnded: () => undefined,
      },
    });
    teamOn([role({ kind: 'builder', engine: 'codex', model: null, effort: null })]);
    expect(await send('Write the page').done).toBe('done');
    // A role on an API engine is held to the budget, and the reply says so.
    teamOn([role({ kind: 'builder', engine: 'openai' })]);
    await send('Write the page again').done;
    expect(replies().at(-1)).toContain('A spending limit stopped Builder.');
    // Main's switcher answers nothing for the team itself.
    expect(asked).toEqual(['team', 'codex', 'team']);
  });

  it('is never warmed ahead', async () => {
    teamOn([role({ kind: 'builder' })]);
    expect(await orch.prewarm(chat)).toBe(false);
  });
});

describe("a routine that writes in a chat whose team is on", () => {
  let routineRuns: RoutineRuns;
  let routineId: string;
  beforeEach(() => {
    routineRuns = new RoutineRuns({ db });
    routineId = new RoutineStore(db).create({ name: 'Daily', botId, prompt: 'Report', schedule: { kind: 'cron', expr: '0 * * * *' }, capDaily: 0.015 }).id;
    const ledger = new UsageLedger({ db });
    start({ caps: routineRuns, onRunEnded: (run) => ledger.runChanged(run.runId), onRunStarted: (run) => routineRuns.runStarted(run) });
    routineRuns.bind(chat, routineId, 'schedule');
  });
  const three = () => [role({ kind: 'planner', engine: 'openai', model: 'gpt-x' }), role({ kind: 'builder', engine: 'openai', model: 'gpt-x' }), role({ kind: 'reviewer', engine: 'gemini', model: 'gemini-x', effort: null })];

  it("is held to the routine's own daily cap for what the roles spend", async () => {
    teamOn(three());
    expect(await send('Report').done).toBe('error');
    expect(who()).toEqual(['Planner', 'Builder']);
    expect(newest().status).toBe('budget');
    expect(routineRuns.capsFor({ threadId: chat, botId })).toEqual([{ scope: 'routine', scopeId: routineId, capUsd: 0.015, spentUsd: 0.02 }]);
    // A message of the person later is not the routine's.
    routineRuns.unbind(chat);
    seen = [];
    await send('Go on').done;
    expect(who()).toContain('Reviewer');
    expect(routineRuns.capsFor({ threadId: chat, botId })).toEqual([]);
  });

  it('counts as one firing for the forecast and for the trophies', async () => {
    new RoutineStore(db).update(routineId, { capDaily: null });
    teamOn(three());
    for (const text of ['Report', 'Report again']) expect(await send(text).done).toBe('done');
    expect(seen).toHaveLength(6);
    const forecast = new RoutineForecaster({ db, routines: new RoutineStore(db) }).forecast(routineId);
    expect(forecast).toMatchObject({ runsAveraged: 2, avgCostUsd: 0.03 });
    expect(new Evidence(db).routinesOnTime(EVER)).toBe(2);
  });
});

describe('plan mode and side questions on a team chat', () => {
  it('only the planner answers, reading only, and its reply is the plan', async () => {
    teamOn([role({ kind: 'researcher' }), role({ kind: 'planner', engine: 'claude', model: null, effort: null }), role({ kind: 'builder', engine: 'antigravity', model: null, effort: null })]);
    expect(orch.setPlanMode(chat, true)).toEqual({ on: true });
    await send('Move the site').done;
    expect(seen.map((s) => [s.who, s.engine, s.request.access])).toEqual([['Planner', 'claude', 'read']]);
    expect(orch.planOf(chat).plan?.text).toBe('Planner answer 1');
  });

  it('is refused when neither the planner nor a backup can be held to reading', async () => {
    const planner = role({ kind: 'planner', engine: 'antigravity', model: null, effort: null });
    teamOn([planner, role({ kind: 'builder' })]);
    expect(orch.setPlanMode(chat, true)).toEqual({ on: false, refused: 'ENGINE' });
    expect(orch.sideConfig(chat)).toBe('ENGINE');
    teamOn([{ ...planner, backups: [{ engine: 'openai', model: 'gpt-x' }] }, role({ kind: 'builder' })]);
    expect(orch.setPlanMode(chat, true)).toEqual({ on: true });
    expect(orch.sideConfig(chat)).toEqual({ botId, engine: 'openai', engineId: 'openai', model: 'gpt-x' });
  });

  it("a side question uses the planner's engine", () => {
    teamOn([role({ kind: 'builder', engine: 'codex', model: null, effort: null }), role({ kind: 'planner', engine: 'openai', model: 'gpt-x', effort: 'high' })]);
    expect(orch.sideConfig(chat)).toEqual({ botId, engine: 'openai', engineId: 'openai', model: 'gpt-x', effort: 'high' });
  });
});

describe('withTeams', () => {
  it('passes everything that is not a team on', async () => {
    const calls: string[] = [];
    const inner: EngineAdapter = {
      id: 'claude',
      detect: () => Promise.resolve({ state: 'ready' }),
      start: (request) => new FakeEngine({ scripts: { hi: say('Hello') } }).start(request, new AbortController().signal),
      send: (runId) => {
        calls.push(`send ${runId}`);
        return Promise.resolve();
      },
      closeAll: () => {
        calls.push('closeAll');
        return Promise.resolve();
      },
      prewarm: () => Promise.resolve(true),
      forgetThread: (id) => {
        calls.push(`forget ${id}`);
        return Promise.resolve();
      },
    };
    const engine = withTeams(inner, { db, teamFor: () => null, runner: () => runner });
    const got: EngineEvent[] = [];
    for await (const e of engine.start({ runId: 'r1', threadId: chat, prompt: 'hi', history: [] }, new AbortController().signal)) got.push(e);
    expect(got.map((e) => e.type)).toEqual(['usage', 'text_delta', 'result']);
    await engine.send('r1', { type: 'user_text', text: 'x' });
    await engine.closeAll?.();
    await engine.forgetThread?.('t1');
    expect(calls).toEqual(['send r1', 'closeAll', 'forget t1']);
    expect([engine.id, engine.engineIdFor?.('team'), engine.engineIdFor?.('codex')]).toEqual(['claude', 'team', 'claude']);
    expect(await engine.prewarm?.({ threadId: chat })).toBe(true);
    expect(await engine.prewarm?.({ threadId: chat, engine: 'team' })).toBe(false);
  });
});
