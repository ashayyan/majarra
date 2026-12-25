/** Teams over IPC: core ModelTeams and TeamRunner through main's handlers and router, with the real orchestrator. */
import type { DatabaseSync } from 'node:sqlite';
import {
  BotStore,
  ChatFamily,
  EngineRouter,
  FakeEngine,
  MachineStore,
  ModelTeams,
  Orchestrator,
  RoomStore,
  TeamFigures,
  TeamRunner,
  ThreadStore,
  chatTeams,
  openDatabase,
  runMigrations,
  withTeams,
  type EngineRunRequest,
} from '@majarra/core';
import type { EngineEvent, TeamLive, ThreadChangedPayload, ThreadSummary } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';
import { auditedRunner, createOrchestra, pacedTeamPush } from '../src/orchestra.js';

const UNKNOWN = '00000000-0000-4000-8000-00000000ffff';
const role = (stage: number, over: Record<string, unknown> = {}) => ({
  id: `r${String(stage + 1)}`,
  kind: 'builder',
  label: `Role ${String(stage + 1)}`,
  part: null,
  botId: null,
  engine: 'claude',
  model: null,
  effort: 'high',
  stage,
  reviews: null,
  backups: [],
  capUsd: null,
  minutes: null,
  ...over,
});
const design = { style: 'work', quick: false, asks: 10 };

/** Answers with its engine, model and place in the line; "wait" holds the first answer until it is let go. */
class Says extends FakeEngine {
  readonly asked: EngineRunRequest[] = [];
  #held: (() => void) | null = null;
  constructor(readonly name: string) {
    super();
  }
  letGo(): void {
    this.#held?.();
  }
  override async *start(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    this.asked.push(request);
    if (request.prompt.includes('wait')) {
      await new Promise<void>((done) => {
        this.#held = done;
        signal.addEventListener('abort', () => done(), { once: true });
      });
    }
    const { runId } = request;
    yield { type: 'text_delta', runId, seq: 0, text: `${this.name} ${request.model ?? 'default'}` };
    yield { type: 'result', runId, seq: 1, status: signal.aborted ? 'cancelled' : 'completed' };
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let orchestrator: Orchestrator;
let claude: Says;
let codex: Says;
let botId: string;
let changes: ThreadChangedPayload[];
let audit: { kind: string; summary: string }[];
let dispatch: ReturnType<typeof createIpcDispatcher>;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  claude = new Says('claude');
  codex = new Says('codex');
  changes = [];
  audit = [];
  const teamFor = chatTeams(db);
  const recorder = { record: (e: { kind: string; summary: string }) => (audit.push({ kind: e.kind, summary: e.summary }), true) };
  orchestrator = new Orchestrator({
    db,
    threads,
    engine: withTeams(new EngineRouter({ defaultEngine: 'claude', engines: { claude, codex } }), { db, teamFor, runner: () => auditedRunner(runner, recorder) }),
    onEvent: () => undefined,
    teamFor,
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
  });
  const book = { lookup: () => null };
  const runner = new TeamRunner({ db, orchestrator, threads, bots, family: new ChatFamily(db), machines: new MachineStore(db), figures: new TeamFigures({ db, book }), policy: { unattended: () => false } });
  const teams = new ModelTeams({ db, bots, book });
  const orchestra = createOrchestra({ teams, runner, threads, bots, orchestrator, busy: (id) => orchestrator.isBusy(id), onChanged: (c) => changes.push(c) });
  dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator, bots, teams, orchestra }));
  botId = bots.create({ name: 'Lead', avatar: 'sky' }).id;
});
afterEach(async () => {
  await orchestrator.cancelAll();
  db.close();
});

type Answer<T> = { ok: true; data: T };
const ask = async <T>(channel: string, payload: unknown): Promise<T> => {
  const answer = await dispatch(channel, payload);
  expect(answer).toMatchObject({ ok: true });
  return (answer as Answer<T>).data;
};
const refused = (code: string) => ({ ok: false, error: { code } });
const saveTeam = async (roles: unknown[], over: Record<string, unknown> = {}): Promise<string> => (await ask<{ id: string }>('team.save', { ...design, name: 'Ship', botId, roles, ...over })).id;
const idle = (threadId: string) => orchestrator.idle(threadId);
const lastText = (threadId: string): string | undefined => threads.get(threadId)?.messages.at(-1)?.text;

describe('team.* handlers', () => {
  it('without the service every channel is not implemented', async () => {
    const bare = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads }));
    for (const [channel, payload] of [['team.list', {}], ['team.run', { teamId: UNKNOWN, goal: 'x' }], ['team.live', { threadId: UNKNOWN }]] as const) expect(await bare(channel, payload)).toMatchObject(refused('NOT_IMPLEMENTED'));
  });

  it('saves, estimates and lists a team; a gone bot or team is NOT_FOUND; a bad pack carries its code', async () => {
    const teamId = await saveTeam([role(0), role(1, { kind: 'reviewer', effort: 'max', reviews: { sendBacks: 2 } })]);
    expect(await dispatch('team.estimate', { roles: [role(0), role(1)] })).toMatchObject({ ok: true, data: { unknownRoles: 2 } });
    expect(await dispatch('team.save', { ...design, name: 'x', botId: UNKNOWN, roles: [role(0), role(1)] })).toMatchObject(refused('NOT_FOUND'));
    // Effort an engine does not have is refused by the schema before any handler.
    expect(await dispatch('team.save', { ...design, name: 'x', botId, roles: [role(0, { engine: 'copilot' }), role(1)] })).toMatchObject(refused('INVALID_PAYLOAD'));

    const exported = await ask<{ text: string }>('team.exportPack', { teamId });
    expect(exported.text).not.toContain(botId);
    expect(await dispatch('team.importPack', { text: exported.text, botId })).toMatchObject({ ok: true, data: { name: 'Ship' } });
    expect(await dispatch('team.importPack', { text: '{}', botId })).toEqual({ ok: false, error: { code: 'PACK_INVALID', message: 'Not a team pack Majarra can read' } });
    expect(await dispatch('team.delete', { id: teamId })).toEqual({ ok: true, data: { deleted: true } });
  });
});

describe('a chat with a team', () => {
  it('thread.setTeam turns it on: the next message is the work of its roles, and the audit log has the start without the words', async () => {
    const teamId = await saveTeam([role(0), role(1, { engine: 'codex' })]);
    const threadId = threads.create({ title: 't', botId }).id;
    expect(await ask<ThreadSummary>('thread.setTeam', { threadId, teamId })).toMatchObject({ id: threadId, teamId });
    expect(changes).toEqual([{ threadId, what: 'list' }]);
    expect(await ask('team.live', { threadId })).toEqual({ live: null });
    await dispatch('thread.send', { threadId, text: 'my private plan' });
    await idle(threadId);
    expect(lastText(threadId)).toBe('codex default');
    const { live } = await ask<{ live: TeamLive }>('team.live', { threadId });
    expect(live).toMatchObject({ threadId, teamId, status: 'done', roles: [{ state: 'done' }, { state: 'done', used: { engine: 'codex' } }] });
    expect(audit).toEqual([{ kind: 'job_change', summary: 'team started: Ship (2 roles)' }]);

    expect(await ask<ThreadSummary>('thread.setTeam', { threadId, teamId: null })).not.toHaveProperty('teamId');
    await dispatch('thread.send', { threadId, text: 'alone' });
    await idle(threadId);
    expect(lastText(threadId)).toBe('claude default');
  });

  it('thread.setTeam refuses an unknown chat or team, a room, a role chat and a chat at work', async () => {
    const teamId = await saveTeam([role(0), role(1)]);
    const threadId = threads.create({ title: 't', botId }).id;
    expect(await dispatch('thread.setTeam', { threadId: UNKNOWN, teamId })).toMatchObject(refused('NOT_FOUND'));
    expect(await dispatch('thread.setTeam', { threadId, teamId: UNKNOWN })).toMatchObject(refused('NOT_FOUND'));
    expect(await dispatch('thread.setTeam', { threadId, teamId: 'x' })).toMatchObject(refused('INVALID_PAYLOAD'));
    const room = threads.create({ title: 'r', roomId: new RoomStore(db).create({ name: 'R', memberIds: [botId] }).id }).id;
    expect(await dispatch('thread.setTeam', { threadId: room, teamId })).toMatchObject(refused('CHAT_NOT_ALLOWED'));
    await ask('thread.setTeam', { threadId, teamId });
    await dispatch('thread.send', { threadId, text: 'wait' });
    expect(await dispatch('thread.setTeam', { threadId, teamId: null })).toMatchObject(refused('BUSY'));
    await vi.waitFor(() => expect(claude.asked).toHaveLength(1));
    const { live } = await ask<{ live: TeamLive }>('team.live', { threadId });
    orchestrator.cancelThread(threadId);
    await idle(threadId);
    expect(await dispatch('thread.setTeam', { threadId: live.roles[0]?.threadId, teamId })).toMatchObject(refused('CHAT_NOT_ALLOWED'));
  });

  it('team.check says which roles may not work alone, for a saved team and for a draft', async () => {
    const roles = [role(0), role(1, { engine: 'antigravity', effort: null, backups: [{ engine: 'codex', model: null }] })];
    const teamId = await saveTeam(roles);
    const problem = (await ask<{ ok: boolean; problems: { roleId: string; backup: number | null }[] }>('team.check', { teamId, unattended: true })).problems;
    const draft = { ...design, name: 'Ship', botId, roles };
    expect(await ask('team.check', { draft, unattended: true })).toMatchObject({ problems: problem });
    expect(await ask('team.check', { teamId, unattended: false })).toEqual({ ok: true, problems: [] });
    expect(await dispatch('team.check', { teamId: UNKNOWN, unattended: true })).toMatchObject(refused('NOT_FOUND'));
  });

  it('team.continue sends the same words again, and the roles that had finished keep their answers', async () => {
    const teamId = await saveTeam([role(0), role(1, { engine: 'codex' })]);
    const threadId = threads.create({ title: 't', botId }).id;
    await ask('thread.setTeam', { threadId, teamId });
    vi.spyOn(codex, 'start').mockImplementationOnce(async function* (request) {
      yield { type: 'error', runId: request.runId, seq: 0, code: 'AUTH_REQUIRED', message: 'no', retryable: false };
    });
    await dispatch('thread.send', { threadId, text: 'Ship the page' });
    await idle(threadId);
    const { live } = await ask<{ live: TeamLive }>('team.live', { threadId });
    expect(live.status).toBe('error');
    const { runId } = await ask<{ runId: string }>('team.continue', { teamRunId: live.teamRunId });
    await idle(threadId);
    expect(db.prepare('SELECT status FROM run WHERE id = ?').get(runId)).toEqual({ status: 'done' });
    expect(claude.asked).toHaveLength(1);
    expect(lastText(threadId)).toBe('codex default');
    expect(await dispatch('team.continue', { teamRunId: UNKNOWN })).toMatchObject(refused('NOT_FOUND'));
  });

  it('keep then the next message runs on the kept model', async () => {
    const teamId = await saveTeam([role(0, { id: 'a', label: 'A' }), role(0, { id: 'b', label: 'B', engine: 'codex', model: 'gpt-5-codex' })], { style: 'compare' });
    const threadId = threads.create({ title: 't', botId }).id;
    await ask('thread.setTeam', { threadId, teamId });
    await dispatch('thread.send', { threadId, text: 'Which one?' });
    await idle(threadId);
    const { live } = await ask<{ live: TeamLive }>('team.live', { threadId });
    const kept = await ask<ThreadSummary>('team.keep', { teamRunId: live.teamRunId, roleId: 'b' });
    expect(kept).toMatchObject({ id: threadId, engine: 'codex', model: 'gpt-5-codex' });
    expect(kept).not.toHaveProperty('teamId');
    expect(lastText(threadId)).toBe('codex gpt-5-codex');
    await dispatch('thread.send', { threadId, text: 'go on' });
    await idle(threadId);
    expect(db.prepare('SELECT engine, model FROM run WHERE thread_id = ? ORDER BY rowid DESC LIMIT 1').get(threadId)).toEqual({ engine: 'codex', model: 'gpt-5-codex' });
    expect(await dispatch('team.keep', { teamRunId: live.teamRunId, roleId: 'zz' })).toMatchObject(refused('NOT_FOUND'));
    expect(await dispatch('team.keep', { teamRunId: UNKNOWN, roleId: 'b' })).toMatchObject(refused('NOT_FOUND'));
  });

  it('team.run makes a chat with the team on and sends the goal; the run is in team.runs', async () => {
    const teamId = await saveTeam([role(0), role(1)]);
    const { runId, threadIds } = await ask<{ runId: string; threadIds: string[] }>('team.run', { teamId, goal: 'Ship the page' });
    const [threadId = ''] = threadIds;
    expect(db.prepare('SELECT thread_id AS id FROM run WHERE id = ?').get(runId)).toEqual({ id: threadId });
    await idle(threadId);
    expect(threads.summary(threadId)).toMatchObject({ title: 'Ship the page', teamId, botId });
    expect(await ask('team.runs', { teamId })).toMatchObject({ runs: [{ status: 'done' }] });
    expect(await dispatch('team.run', { teamId: UNKNOWN, goal: 'plain' })).toMatchObject(refused('NOT_FOUND'));
    expect(await dispatch('team.run', { teamId, goal: 'use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' })).toMatchObject(refused('SECRET_IN_TEXT'));
  });

  it('saving or deleting a team while it runs does not change that run', async () => {
    const teamId = await saveTeam([role(0, { label: 'First' }), role(1, { engine: 'codex' })]);
    const { threadIds } = await ask<{ threadIds: string[] }>('team.run', { teamId, goal: 'wait for me' });
    const [threadId = ''] = threadIds;
    await vi.waitFor(() => expect(claude.asked).toHaveLength(1));
    await ask('team.save', { ...design, id: teamId, name: 'Other', botId, roles: [role(0)] });
    await ask('team.delete', { id: teamId });
    claude.letGo();
    await vi.waitFor(() => expect(codex.asked).toHaveLength(1));
    codex.letGo();
    await idle(threadId);
    const { live } = await ask<{ live: TeamLive }>('team.live', { threadId });
    expect(live).toMatchObject({ teamName: 'Ship', status: 'done', roles: [{ label: 'First' }, { used: { engine: 'codex' } }] });
    expect(threads.summary(threadId)).not.toHaveProperty('teamId');
  });

  it('pipeline.start runs the bots as a team of that name, and uses it again', async () => {
    const other = bots.create({ name: 'Check', avatar: 'gold', engine: 'codex' }).id;
    const start = { title: 'Draft and check', goal: 'Write it', botIds: [botId, other] };
    const { threadIds } = await ask<{ threadIds: string[] }>('pipeline.start', start);
    await idle(threadIds[0] as string);
    expect(lastText(threadIds[0] as string)).toBe('codex default');
    await ask('pipeline.start', { ...start, goal: 'Write it again' });
    const { teams } = await ask<{ teams: { name: string; roles: { label: string; botId: string }[] }[] }>('team.list', {});
    expect(teams).toHaveLength(1);
    expect(teams[0]).toMatchObject({ name: 'Draft and check', roles: [{ label: 'Lead', botId }, { label: 'Check', botId: other, kind: 'reviewer' }] });
    expect(await dispatch('pipeline.start', { ...start, title: 'New', botIds: [botId, UNKNOWN] })).toMatchObject(refused('NOT_FOUND'));
  });
});

describe('pacedTeamPush', () => {
  it('is never more than 4 a second for one chat, and the last one always arrives', () => {
    vi.useFakeTimers();
    try {
      const sent: string[] = [];
      const push = pacedTeamPush((live) => sent.push(`${live.threadId}${String(live.sentBack)}`));
      const live = (threadId: string, sentBack: number) => push({ threadId, sentBack } as TeamLive);
      for (let i = 0; i < 9; i += 1) live('a', i);
      live('b', 0);
      expect(sent).toEqual(['a0', 'b0']);
      vi.advanceTimersByTime(250);
      expect(sent).toEqual(['a0', 'b0', 'a8']);
      vi.advanceTimersByTime(1000);
      live('a', 9);
      expect(sent).toEqual(['a0', 'b0', 'a8', 'a9']);
    } finally {
      vi.useRealTimers();
    }
  });
});
