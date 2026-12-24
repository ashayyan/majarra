/**
 * Model teams: roles with their own engine, model, effort and cap, run as a pipeline through the
 * real orchestrator and store; estimates from the person's own past runs only.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, TeamDraft, TeamRole } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { ModelTeamError, ModelTeams } from '../../src/team/model-teams.js';
import { Pipeline } from '../../src/team/pipeline.js';
import { spread } from '../../src/team/team-figures.js';
import { draftOf, role } from './team-roles.js';

const done = { kind: 'emit', event: { type: 'result', status: 'completed' } } as const;
const costly = (t: string, costUsd: number): FakeScript => [
  { kind: 'delay', ms: 5 },
  { kind: 'emit', event: { type: 'usage', inputTokens: 1000, outputTokens: 500, costUsd, model: 'gpt-x' } },
  { kind: 'emit', event: { type: 'text_delta', text: t } },
  done,
];

/** Records each turn's engine, model and effort; picks a script by the first rule in the prompt. */
class Rules implements EngineAdapter {
  readonly id = 'fake';
  readonly seen: { engine?: string; model?: string; effort?: string; prompt: string }[] = [];
  rules: [string, () => FakeScript][] = [];
  /** Scripts by the turn's engine, tried before the word rules. */
  byEngine: Record<string, () => FakeScript> = {};
  readonly #inner = new FakeEngine({ scripts: {} });
  detect = () => this.#inner.detect();
  send = (...args: Parameters<EngineAdapter['send']>) => this.#inner.send(...args);
  engineIdFor = (engine: string | undefined): string => engine ?? 'fake';
  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.seen.push({
      prompt: request.prompt,
      ...(request.engine !== undefined && { engine: request.engine }),
      ...(request.model !== undefined && { model: request.model }),
      ...(request.effort !== undefined && { effort: request.effort }),
    });
    const hit = this.rules.find(([words]) => request.prompt.includes(words));
    const byEngine = request.engine === undefined ? undefined : this.byEngine[request.engine];
    const script = byEngine ? byEngine() : hit ? hit[1]() : costly('ok', 0.01);
    yield* new FakeEngine({ scripts: { [request.prompt]: script } }).start(request, signal);
  }
}

const book = { lookup: (model: string | null | undefined) => (model === 'gpt-x' ? { price: { input: 1, output: 2 }, source: 'pinned' as const } : null) };

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let engine: Rules;
let teams: ModelTeams;
let botId: string;

const draft = (name: string, roles: TeamRole[], over: Partial<TeamDraft> = {}): TeamDraft => draftOf(botId, name, roles, over);

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  engine = new Rules();
  const orchestrator = new Orchestrator({
    db,
    threads,
    engine,
    onEvent: () => undefined,
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
  });
  const pipeline = new Pipeline({ db, threads, bots, orchestrator, pollMs: 5 });
  teams = new ModelTeams({ db, bots, pipeline, book });
  botId = bots.create({ name: 'Lead', avatar: 'sky', engine: 'claude', approvalLevel: 'ask_always' }).id;
});
afterEach(() => db.close());

/** A past finished run of an engine, model and effort with a cost and tokens. */
function pastRun(i: number, over: { engine: string; model: string | null; effort: string | null; costUsd: number | null; seconds: number }): void {
  const thread = threads.create({ title: `old ${String(i)}` }).id;
  const start = new Date(Date.now() - 3_600_000 - i * 1000);
  const end = new Date(start.getTime() + over.seconds * 1000);
  db.prepare("INSERT INTO run (id, thread_id, engine, model, effort, status, started_at, ended_at) VALUES (?, ?, ?, ?, ?, 'done', ?, ?)").run(
    `r${String(i)}`,
    thread,
    over.engine,
    over.model,
    over.effort,
    start.toISOString(),
    end.toISOString(),
  );
  db.prepare(
    "INSERT INTO usage_event (id, run_id, engine, model, source, input_tokens, output_tokens, cost_usd, created_at) VALUES (?, ?, ?, 'gpt-x', 'result', 1000000, 0, ?, ?)",
  ).run(`u${String(i)}`, `r${String(i)}`, over.engine, over.costUsd, end.toISOString());
}

describe('ModelTeams', () => {
  it('saves, lists, changes and deletes teams; a gone bot is refused', () => {
    const team = teams.save(draft('Ship it', [role(), role({ kind: 'reviewer', engine: 'claude', model: null, effort: 'max' })]));
    expect(teams.list().map((t) => t.name)).toEqual(['Ship it']);
    const changed = teams.save(draft('Ship it 2', team.roles, { id: team.id }));
    expect(changed.name).toBe('Ship it 2');
    expect(() => teams.save(draft('x', team.roles, { botId: '00000000-0000-4000-8000-000000000009' }))).toThrow(ModelTeamError);
    expect(() => teams.save(draft('x', team.roles, { id: '00000000-0000-4000-8000-000000000009' }))).toThrow(/NOT_FOUND/);
    expect(teams.delete(team.id)).toBe(true);
    expect(teams.list()).toEqual([]);
  });

  it('a run whose team is deleted while it works ends without an error', async () => {
    const team = teams.save(draft('Short', [role(), role({ kind: 'reviewer' })]));
    const started = teams.run(team.id, 'Write it.');
    teams.delete(team.id);
    expect(await started.done).toMatchObject({ id: started.runId, status: 'done', roles: [] });
  });

  it('says "no runs yet" rather than inventing numbers', () => {
    const estimate = teams.estimate([role(), role({ engine: 'claude', model: null })]);
    expect(estimate.roles.map((r) => [r.runs, r.lowUsd, r.seconds, r.plan])).toEqual([
      [0, null, null, false],
      [0, null, null, true],
    ]);
    expect(estimate.unknownRoles).toBe(2);
    expect(estimate.highUsd).toBe(0);
  });

  it('estimates from past runs of the same engine, model and effort only, and prices a plan at list value', () => {
    [0.4, 0.5, 0.6, 0.7, 0.9].forEach((cost, i) => pastRun(i, { engine: 'openai', model: 'gpt-x', effort: 'high', costUsd: cost, seconds: 300 + i * 60 }));
    pastRun(10, { engine: 'openai', model: 'gpt-x', effort: 'low', costUsd: 5, seconds: 10 });
    pastRun(11, { engine: 'claude', model: null, effort: 'max', costUsd: null, seconds: 120 });
    const [api, plan, other] = teams.estimate([role(), role({ engine: 'claude', model: null, effort: 'max' }), role({ effort: 'medium' })]).roles;
    expect(api).toMatchObject({ runs: 5, plan: false, lowUsd: 0.4, highUsd: 0.7, seconds: 420 });
    // 1M input tokens of gpt-x at $1 per million: the plan covers it, worth $1 at list price.
    expect(plan).toMatchObject({ runs: 1, plan: true, lowUsd: null, listLowUsd: 1, listHighUsd: 1, seconds: 120 });
    expect(other?.runs).toBe(0);
    expect(spread([3, 1, 2])).toEqual({ low: 1, high: 3 });
  });

  it('runs as a pipeline: each role on its own engine, model and effort, always as the team bot', async () => {
    const team = teams.save(
      draft('Feature', [role(), role({ kind: 'builder', engine: 'codex', model: null, effort: 'max' }), role({ kind: 'reviewer', engine: 'claude', model: 'opus', effort: 'low' })]),
    );
    const started = teams.run(team.id, 'Add a dark mode switch.');
    const run = await started.done;
    expect(run.status).toBe('done');
    expect(engine.seen.map((s) => [s.engine, s.model, s.effort])).toEqual([
      ['openai', 'gpt-x', 'high'],
      ['codex', undefined, 'max'],
      ['claude', 'opus', 'low'],
    ]);
    expect(engine.seen[0]?.prompt).toContain('Your role in this team: Planner.');
    // Every role's chat is the team bot's, so it has that bot's level and tools, never more.
    const owners = started.threadIds.map((id) => (db.prepare('SELECT bot_id FROM thread WHERE id = ?').get(id) as { bot_id: string }).bot_id);
    expect(new Set(owners)).toEqual(new Set([botId]));
    expect(threads.list().find((t) => t.id === started.threadIds[2])?.title).toBe('Feature (3/3: Reviewer)');
    // Real cost and time per role beside the estimate; the runs keep their effort for next time.
    expect(run.roles.map((r) => [r.status, r.turns, r.estimate.runs])).toEqual([
      ['done', 1, 0],
      ['done', 1, 0],
      ['done', 1, 0],
    ]);
    expect(run.roles[0]?.costUsd).toBe(0.01);
    // Codex and Claude Code are plan accounts: no dollar cost, but a list value.
    expect(run.roles[1]?.costUsd).toBeNull();
    expect(run.roles[1]?.listUsd).toBeCloseTo(0.002, 6);
    const efforts = db.prepare('SELECT engine, effort FROM run ORDER BY started_at, rowid').all();
    expect(efforts).toEqual([
      { engine: 'openai', effort: 'high' },
      { engine: 'codex', effort: 'max' },
      { engine: 'claude', effort: 'low' },
    ]);
    expect(teams.estimate([role()]).roles[0]?.runs).toBe(1);
    expect(teams.runs(team.id)[0]?.id).toBe(started.runId);
    // Each role is a step of its own, and its state ends with its part.
    expect(db.prepare('SELECT position, stage, state FROM model_team_role_run ORDER BY position').all()).toEqual([
      { position: 0, stage: 0, state: 'done' },
      { position: 1, stage: 1, state: 'done' },
      { position: 2, stage: 2, state: 'done' },
    ]);
  });

  it('the reviewer can still send the work back, at most twice', async () => {
    engine.byEngine = { claude: () => costly('SEND BACK: tighten it', 0.01) };
    const team = teams.save(draft('Loop', [role({ kind: 'builder' }), role({ kind: 'reviewer', engine: 'claude', model: null })]));
    const run = await teams.run(team.id, 'Write it.').done;
    expect(run.status).toBe('sent_back_limit');
    expect(run.sentBack).toBe(2);
    expect(run.roles[0]?.turns).toBe(3);
  });

  it('a cap stops the role mid-run, ends the team there, and leaves the rest not started', async () => {
    engine.rules = [
      [
        'step 1 of 3',
        () => [
          { kind: 'emit', event: { type: 'usage', inputTokens: 1, outputTokens: 1, costUsd: 0.6, model: 'gpt-x' } },
          { kind: 'delay', ms: 2000 },
          { kind: 'emit', event: { type: 'text_delta', text: 'late' } },
          done,
        ],
      ],
    ];
    const team = teams.save(draft('Capped', [role({ capUsd: 0.5 }), role({ kind: 'builder' }), role({ kind: 'reviewer' })]));
    const run = await teams.run(team.id, 'Plan it.').done;
    expect(run.status).toBe('cap');
    expect(run.roles.map((r) => r.status)).toEqual(['cap', 'not_started', 'not_started']);
    expect(engine.seen).toHaveLength(1);
  });

  it('exports a pack with no bot or key and imports it for a bot the person picks', () => {
    const team = teams.save(draft('Share me', [role(), role({ kind: 'custom', label: 'Translator', engine: 'claude', model: null, effort: null, capUsd: 2 })]));
    const text = teams.exportPack(team.id);
    expect(text).not.toContain(botId);
    const other = bots.create({ name: 'Other', avatar: 'oasis' }).id;
    const copy = teams.importPack(text, other);
    expect(copy).toMatchObject({ name: 'Share me', botId: other, roles: team.roles });
    const pack = JSON.parse(text) as { roles: Record<string, unknown>[] };
    const withKey = { ...pack, roles: [{ ...pack.roles[0], label: 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' }, pack.roles[1]] };
    expect(() => teams.importPack(JSON.stringify(withKey), other)).toThrow(/PACK_SECRET/);
    expect(() => teams.importPack('{"format":"majarra.bot-pack"}', other)).toThrow(/PACK_INVALID/);
    expect(() => teams.importPack('not json', other)).toThrow(/PACK_INVALID/);
  });

  it('a version 1 and a version 2 pack both import; a version 3 pack is PACK_INVALID', () => {
    const old = (kind: string, over = {}) => ({ kind, label: '', engine: 'claude', model: 'opus', effort: 'high', capUsd: 1, ...over });
    const first = { format: 'majarra.team-pack', version: 1, name: 'From before', roles: [old('builder'), old('builder', { effort: null }), old('reviewer')] };
    const team = teams.importPack(JSON.stringify(first), botId);
    expect(team.roles.map((r) => [r.label, r.stage, r.capUsd, r.reviews])).toEqual([
      ['Builder', 0, 1, null],
      ['Builder 2', 1, 1, null],
      ['Reviewer', 2, 1, { sendBacks: 2 }],
    ]);
    const second = JSON.parse(teams.exportPack(team.id)) as Record<string, unknown>;
    expect(second).toMatchObject({ version: 2, style: 'work', quick: false, asks: 10 });
    expect(teams.importPack(JSON.stringify(second), botId).roles).toEqual(team.roles);
    expect(() => teams.importPack(JSON.stringify({ ...second, version: 3 }), botId)).toThrow(/PACK_INVALID/);
  });

  it("a pack leaves a role's own bot behind", () => {
    const other = bots.create({ name: 'Other', avatar: 'oasis' }).id;
    const team = teams.save(draft('Two bots', [role(), role({ kind: 'builder', botId: other })]));
    const text = teams.exportPack(team.id);
    expect(text).not.toContain(other);
    expect(teams.importPack(text, botId).roles.map((r) => r.botId)).toEqual([null, null]);
  });

  it('a team from before saves again without an error, and one it cannot read is not listed as a shorter one', () => {
    const old = [
      { kind: 'builder', label: '', engine: 'claude', model: null, effort: null, capUsd: 3 },
      { kind: 'builder', label: '', engine: 'openai', model: 'gpt-x', effort: null, capUsd: null },
    ];
    const insert = db.prepare("INSERT INTO model_team (id, name, bot_id, roles_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'a', 'a')");
    const id = '00000000-0000-4000-8000-000000000001';
    insert.run(id, 'Old', botId, JSON.stringify(old));
    insert.run('00000000-0000-4000-8000-000000000002', 'Broken', botId, JSON.stringify([old[0], { ...old[1], engine: 'gone' }]));
    const [team, ...rest] = teams.list();
    expect(rest).toEqual([]);
    expect(team?.roles.map((r) => [r.id, r.label, r.capUsd])).toEqual([['r1', 'Builder', 3], ['r2', 'Builder 2', null]]);
    if (team === undefined) throw new Error('not listed');
    const { id: saved, name, style, quick, asks, roles } = team;
    expect(teams.save({ id: saved, name, botId, style, quick, asks, roles }).roles).toEqual(roles);
  });

  it('a role with a bot of its own needs that bot; the refusal names the role', () => {
    const gone = '00000000-0000-4000-8000-000000000009';
    expect(() => teams.save(draft('x', [role(), role({ kind: 'builder', botId: gone })]))).toThrow(/BOT_GONE \(Builder\)/);
  });

  it('antigravity with an Opus model is refused on save, as a backup too, and the refusal names the role', () => {
    const opus = { engine: 'antigravity', model: 'claude-opus' } as const;
    expect(() => teams.save(draft('x', [role(), role({ kind: 'executor', effort: null, ...opus })]))).toThrow(/ENGINE_NOT_ALLOWED \(Executor\)/);
    expect(() => teams.save(draft('x', [role({ backups: [opus] })]))).toThrow(/ENGINE_NOT_ALLOWED \(Planner\)/);
    // An engine that may work only while the person is here is not refused: that depends on use.
    expect(teams.save(draft('x', [role({ engine: 'antigravity', model: 'gemini-3-pro', effort: null })])).roles).toHaveLength(1);
    expect(() => teams.save(draft('x', [role({ engine: 'devin', model: 'swe-1', effort: null })]))).toThrow(/ENGINE_NOT_ALLOWED \(Planner\)/);
  });

  it('a pipeline runs a line of roles and refuses a team with more to it', () => {
    const side = teams.save(draft('Side by side', [role({ stage: 0 }), role({ kind: 'builder', stage: 1 }), role({ kind: 'researcher', stage: 1 })]));
    expect(() => teams.run(side.id, 'Go')).toThrow(expect.objectContaining({ code: 'BAD_STEPS' }));
    expect(teams.runs(side.id)).toEqual([]);
    expect(engine.seen).toEqual([]);
  });
});
