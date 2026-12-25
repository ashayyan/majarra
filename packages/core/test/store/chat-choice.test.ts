/** A chat's own engine, model and thinking level: one writer, held to each engine's terms. */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BotStore, RoomStore, ThreadChoiceError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
});
afterEach(() => db.close());

const code = (f: () => unknown): string => {
  try {
    f();
  } catch (error) {
    return error instanceof ThreadChoiceError ? error.code : (error as Error).name;
  }
  return 'none';
};

describe('ThreadStore.setRoleChoice', () => {
  const pick = { mode: 'ask_always', engine: 'codex', model: null, effort: 'max', fallbacks: [] } as const;

  it("sets a role's chat whole, without its bot's backups", () => {
    const bot = bots.create({ name: 'Lead', avatar: 'sky', engine: 'codex', fallbacks: [{ engine: 'claude', model: null }] });
    const id = threads.create({ title: 't', botId: bot.id }).id;
    expect(threads.setRoleChoice(id, pick)).toBe(false);
    expect(threads.choice(id)).toEqual({});
    db.prepare("INSERT INTO model_team_run (id, status, started_at) VALUES ('x', 'running', '2026-01-01')").run();
    db.prepare(
      "INSERT INTO model_team_role_run (team_run_id, position, stage, role_json, thread_id, estimate_json, status, state) VALUES ('x', 0, 0, '{}', ?, '{}', 'not_started', 'waiting')",
    ).run(id);
    expect(threads.setRoleChoice(id, pick)).toBe(true);
    expect(threads.choice(id)).toEqual({ mode: 'ask_always', engine: 'codex', effort: 'max', fallbacks: [] });
    // An effort the engine does not have is left out, and a model its terms refuse is refused.
    threads.setRoleChoice(id, { ...pick, engine: 'copilot' });
    expect(threads.choice(id)).not.toHaveProperty('effort');
    expect(code(() => threads.setRoleChoice(id, { ...pick, engine: 'antigravity', model: 'claude-opus' }))).toBe('ENGINE_MODEL_NOT_ALLOWED');
  });
});

describe('ThreadStore.setChoice', () => {
  it("keeps the chat's own backups until they are taken away, and refuses one the terms refuse", () => {
    const id = threads.create({ title: 't', engine: 'codex', fallbacks: [{ engine: 'claude', model: null }] }).id;
    expect(threads.choice(id)?.fallbacks).toEqual([{ engine: 'claude', model: null }]);
    threads.setChoice(id, { model: null, fallbacks: [{ engine: 'openai', model: 'gpt-5.5' }] });
    threads.setChoice(id, { model: 'gpt-5-codex' });
    expect(threads.choice(id)).toEqual({ engine: 'codex', model: 'gpt-5-codex', fallbacks: [{ engine: 'openai', model: 'gpt-5.5' }] });
    expect(code(() => threads.setChoice(id, { model: null, fallbacks: [{ engine: 'antigravity', model: 'claude-opus' }] }))).toBe('ENGINE_MODEL_NOT_ALLOWED');
    expect(code(() => threads.create({ title: 't', fallbacks: [{ engine: 'antigravity', model: 'claude-opus' }] }))).toBe('ENGINE_MODEL_NOT_ALLOWED');
    threads.setChoice(id, { model: null, engine: null, fallbacks: null });
    expect(threads.choice(id)).toEqual({});
  });

  it("a bot's chat may have its own pick; a key left out stays, and null goes back to the bot's", () => {
    const id = threads.create({ title: 't', botId: bots.create({ name: 'Noor', avatar: 'sky', model: 'sonnet' }).id }).id;
    expect(threads.setChoice(id, { model: 'opus', engine: 'claude', effort: 'high' })).toMatchObject({ model: 'opus', engine: 'claude', effort: 'high' });
    expect(threads.setChoice(id, { model: 'sonnet' })).toMatchObject({ model: 'sonnet', engine: 'claude', effort: 'high' });
    const back = threads.setChoice(id, { model: null, engine: null, effort: null });
    for (const key of ['model', 'engine', 'effort']) expect(back).not.toHaveProperty(key);
    expect(threads.choice(id)).toEqual({});
    expect(threads.setChoice('gone', { model: null })).toBeNull();
  });

  it("an engine's terms decide: Antigravity runs Gemini models only, by the chat's engine or the bot's", () => {
    const plain = threads.create({ title: 't' }).id;
    expect(code(() => threads.setChoice(plain, { model: 'claude-opus', engine: 'antigravity' }))).toBe('ENGINE_MODEL_NOT_ALLOWED');
    expect(threads.list()[0]).not.toHaveProperty('engine');
    expect(threads.setChoice(plain, { model: 'gemini-pro', engine: 'antigravity' })).toMatchObject({ engine: 'antigravity' });
    const own = threads.create({ title: 't', botId: bots.create({ name: 'Anti', avatar: 'sky', engine: 'antigravity' }).id }).id;
    expect(code(() => threads.setChoice(own, { model: 'claude-opus' }))).toBe('ENGINE_MODEL_NOT_ALLOWED');
    expect(code(() => threads.setChoice(plain, { model: null, engine: 'nobody' }))).toBe('ENGINE_UNKNOWN');
  });

  it('a level the engine does not have is not kept, also when only the engine changes', () => {
    const id = threads.create({ title: 't' }).id;
    expect(threads.setChoice(id, { model: null, engine: 'copilot', effort: 'max' })).not.toHaveProperty('effort');
    expect(threads.setChoice(id, { model: null, engine: 'claude', effort: 'max' })).toMatchObject({ effort: 'max' });
    expect(threads.setChoice(id, { model: null, engine: 'copilot' })).not.toHaveProperty('effort');
    expect(db.prepare('SELECT effort FROM thread WHERE id = ?').get(id)).toEqual({ effort: null });
  });

  it("a room's, a role's and a helper's chat keep what they were given", () => {
    const bot = bots.create({ name: 'Noor', avatar: 'sky' }).id;
    const room = threads.create({ title: 'r', roomId: new RoomStore(db).create({ name: 'R', memberIds: [bot] }).id }).id;
    const [top, helper, role] = ['top', 'helper', 'role'].map((title) => threads.create({ title }).id) as [string, string, string];
    db.prepare("INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, title, status, created_at, updated_at) VALUES ('d', ?, ?, 'x', 'done', 'x', 'x')").run(top, helper);
    db.prepare("INSERT INTO model_team_run (id, thread_id, status, started_at) VALUES ('x', ?, 'done', 'x')").run(top);
    db.prepare("INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, state) VALUES ('x', 0, '{}', ?, '{}', 'done', 'done')").run(role);
    // A team started from the Teams screen works for no chat.
    const alone = threads.create({ title: 'alone' }).id;
    db.prepare("INSERT INTO model_team_run (id, thread_id, status, started_at) VALUES ('y', NULL, 'done', 'x')").run();
    db.prepare("INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, state) VALUES ('y', 0, '{}', ?, '{}', 'done', 'done')").run(alone);
    for (const id of [room, helper, role, alone]) expect(code(() => threads.setChoice(id, { model: 'opus' }))).toBe('CHAT_NOT_ALLOWED');
    expect(threads.setChoice(top, { model: 'opus' })).toMatchObject({ model: 'opus' });
  });
});

describe('ThreadStore.setTeam', () => {
  const team = (): string => {
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO model_team (id, name, bot_id, roles_json, created_at, updated_at) VALUES (?, 'Crew', ?, '[]', 'x', 'x')").run(id, bots.create({ name: 'Lead', avatar: 'sky' }).id);
    return id;
  };

  it("turns a chat's team on and off; an unknown chat or team changes nothing", () => {
    const id = threads.create({ title: 't' }).id;
    const teamId = team();
    expect(threads.setTeam(id, teamId)).toMatchObject({ id, teamId });
    expect(threads.setTeam(id, crypto.randomUUID())).toBeNull();
    expect(threads.summary(id)).toMatchObject({ teamId });
    expect(threads.setTeam(id, null)).not.toHaveProperty('teamId');
    expect(threads.setTeam('gone', teamId)).toBeNull();
  });

  it("a room's, a role's and a helper's chat have none", () => {
    const teamId = team();
    const bot = bots.list()[0]?.id as string;
    const room = threads.create({ title: 'r', roomId: new RoomStore(db).create({ name: 'R', memberIds: [bot] }).id }).id;
    const [top, helper, role, alone] = ['top', 'helper', 'role', 'alone'].map((title) => threads.create({ title }).id) as [string, string, string, string];
    db.prepare("INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, title, status, created_at, updated_at) VALUES ('d', ?, ?, 'x', 'done', 'x', 'x')").run(top, helper);
    const addRun = db.prepare("INSERT INTO model_team_run (id, thread_id, status, started_at) VALUES (?, ?, 'done', 'x')");
    const addRole = db.prepare("INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, state) VALUES (?, 0, '{}', ?, '{}', 'done', 'done')");
    addRun.run('x', top);
    addRole.run('x', role);
    addRun.run('y', null);
    addRole.run('y', alone);
    for (const id of [room, helper, role, alone]) expect(code(() => threads.setTeam(id, teamId))).toBe('CHAT_NOT_ALLOWED');
    expect(threads.setTeam(top, teamId)).toMatchObject({ teamId });
  });
});
