/**
 * Model teams: roles with their own engine, model, effort and cap: saved, shared as packs, and
 * estimated from the person's own past runs only.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { TeamDraft, TeamRole } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { ModelTeamError, ModelTeams } from '../../src/team/model-teams.js';
import { TeamFigures, spread } from '../../src/team/team-figures.js';
import { TeamRows } from '../../src/team/team-rows.js';
import { draftOf, role } from './team-roles.js';

const book = { lookup: (model: string | null | undefined) => (model === 'gpt-x' ? { price: { input: 1, output: 2 }, source: 'pinned' as const } : null) };

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let teams: ModelTeams;
let botId: string;

const draft = (name: string, roles: TeamRole[], over: Partial<TeamDraft> = {}): TeamDraft => draftOf(botId, name, roles, over);

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  teams = new ModelTeams({ db, bots, book });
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

  it('lists what the last runs took beside the estimate shown before them, also one from before a team worked in a chat', () => {
    const roles = [role(), role({ kind: 'reviewer', engine: 'claude', model: null, effort: 'max' })];
    const team = teams.save(draft('Feature', roles));
    const rows = new TeamRows(db);
    const figures = new TeamFigures({ db, book });
    const chat = threads.create({ title: 'Ship it', botId }).id;
    const stored = rows.team(team.id);
    if (stored === null) throw new Error('no team');
    rows.startRun({ id: 'new', team: stored, threadId: chat });
    rows.addRoles('new', team.roles.map((r) => ({ role: r, stage: r.stage, threadId: threads.create({ title: r.label }).id, estimate: figures.estimateRole(r) })));
    [{ engine: 'openai', model: 'gpt-x', effort: 'high', costUsd: 0.01 }, { engine: 'claude', model: null, effort: 'max', costUsd: null }].forEach((run, i) => {
      pastRun(i, { ...run, seconds: 60 });
      rows.addTurn('new', i, `r${String(i)}`);
      rows.finishRole('new', i, { status: 'done', state: 'done', ...figures.taken(rows.turns('new', i)) });
    });
    rows.finishRun('new', 'done');
    db.prepare("INSERT INTO model_team_run (id, team_id, team_json, status, started_at, ended_at) VALUES ('old', ?, '{}', 'done', '2026-12-17T10:00:00.000Z', '2026-12-17T10:01:00.000Z')").run(team.id);
    const [now, before] = teams.runs(team.id);
    expect([now?.id, before?.id]).toEqual(['new', 'old']);
    // Claude Code is a plan account: no dollar cost, but a list value. The estimate is the one from before the run.
    expect(now?.roles.map((r) => [r.label, r.status, r.turns, r.estimate.runs, r.costUsd, r.listUsd, r.seconds])).toEqual([
      ['Planner', 'done', 1, 0, 0.01, 1, 60],
      ['Reviewer', 'done', 1, 0, null, 1, 60],
    ]);
    expect(teams.estimate([role()]).roles[0]?.runs).toBe(1);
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
});
