/** The rows of v60: what a saved team, its runs, roles and turns keep, and what outlives what. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { ModelTeams } from '../../src/team/model-teams.js';
import { TEAM_LIVE_SQL, TeamRows, promptHash } from '../../src/team/team-rows.js';
import { AT, fullV58, up } from '../store/full-v58.js';
import { draftOf, role } from './team-roles.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let rows: TeamRows;
let teams: ModelTeams;
let botId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rows = new TeamRows(db);
  teams = new ModelTeams({ db, bots, book: { lookup: () => null } });
  botId = bots.create({ name: 'Lead', avatar: 'sky' }).id;
});
afterEach(() => db.close());

describe('TeamRows', () => {
  it('a team saved before v60 reads the same after it', () => {
    const old = fullV58();
    const id = '00000000-0000-4000-8000-000000000001';
    const pick = { label: '', engine: 'claude', model: null, effort: null };
    const roles = [{ ...pick, kind: 'planner', capUsd: null }, { ...pick, kind: 'reviewer', capUsd: 2 }];
    old.prepare('INSERT INTO model_team (id, name, bot_id, roles_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'Old', 'b1', JSON.stringify(roles), AT, AT);
    up(old, 64);
    const team = new ModelTeams({ db: old, bots: new BotStore(old), book: { lookup: () => null } }).get(id);
    expect(team).toMatchObject({ id, name: 'Old', botId: 'b1', style: 'work', quick: false, asks: 10, createdAt: AT, updatedAt: AT });
    expect(team?.roles.map((r) => [r.kind, r.stage, r.engine, r.model, r.capUsd])).toEqual([['planner', 0, 'claude', null, null], ['reviewer', 1, 'claude', null, 2]]);
    expect(new TeamRows(old).team(id)).toMatchObject({ style: 'work', quick: false, asks: 10 });
    old.close();
  });

  it('saving again keeps the style, quick answers and ask limit that the save does not name', () => {
    rows.addTeam('t', { name: 'Team', botId, roles: [], style: 'compare', quick: true, asks: 3 });
    expect(rows.changeTeam('t', { name: 'Renamed', botId, roles: [] })).toBe(true);
    expect(rows.team('t')).toMatchObject({ name: 'Renamed', style: 'compare', quick: true, asks: 3 });
    rows.changeTeam('t', { name: 'Renamed', botId, roles: [], style: 'work', quick: false, asks: 5 });
    expect(rows.team('t')).toMatchObject({ style: 'work', quick: false, asks: 5 });
    expect(rows.changeTeam('gone', { name: 'x', botId, roles: [] })).toBe(false);
  });

  it('deleting a team keeps its runs and turns the team off in its chats', () => {
    const team = teams.save(draftOf(botId, 'Ship it', [role(), role({ kind: 'reviewer' })]));
    const chat = threads.create({ title: 'With a team', botId }).id;
    db.prepare('UPDATE thread SET team_id = ? WHERE id = ?').run(team.id, chat);
    const stored = rows.team(team.id);
    if (stored === null) throw new Error('no team');
    rows.startRun({ id: 'x', team: stored, threadId: chat });
    rows.addRoles('x', team.roles.map((r) => ({ role: r, stage: r.stage, threadId: chat, estimate: {} })));
    rows.finishRun('x', 'done');
    expect(teams.delete(team.id)).toBe(true);
    expect(rows.run('x')).toMatchObject({ teamId: null, status: 'done', team: { name: 'Ship it', style: 'work', asks: 10 } });
    expect(rows.roles('x')).toHaveLength(2);
    expect(db.prepare('SELECT team_id FROM thread WHERE id = ?').get(chat)).toEqual({ team_id: null });
  });

  it('finds the newest run on a chat, with what it was asked and what it goes on from', () => {
    const chat = threads.create({ title: 'Chat', botId }).id;
    rows.addTeam('t', { name: 'Team', botId, roles: [] });
    const team = rows.team('t');
    if (team === null) throw new Error('no team');
    let at = '2026-12-24T10:00:00.000Z';
    const timed = new TeamRows(db, () => new Date(at));
    timed.startRun({ id: 'x1', team, threadId: chat });
    timed.finishRun('x1', 'interrupted');
    at = '2026-12-24T11:00:00.000Z';
    timed.startRun({ id: 'x2', team, threadId: chat });
    const asked = threads.create({ title: 'Other' }).id;
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r', ?, 'team', 'running', 'a')").run(asked);
    timed.setPrompt('x2', { runId: 'r', promptHash: promptHash('Go'), resumedFrom: 'x1' });
    expect(rows.newestOn(chat)).toMatchObject({ id: 'x2', status: 'running', runId: 'r', resumedFrom: 'x1', promptHash: promptHash('Go') });
    expect(rows.newestOn('gone')).toBeNull();
  });

  it('the family and live queries use an index', () => {
    for (const sql of TEAM_LIVE_SQL) {
      const args = Array.from({ length: sql.split('?').length - 1 }, () => 'x');
      const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map((r) => r.detail);
      expect(plan.filter((d) => d.startsWith('SCAN')), sql).toEqual([]);
    }
    expect(db.prepare(`EXPLAIN QUERY PLAN ${TEAM_LIVE_SQL[0]}`).all('x')).toEqual([expect.objectContaining({ detail: expect.stringContaining('model_team_run_thread') as string })]);
  });
});
