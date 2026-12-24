/** Model teams over IPC: core ModelTeams through main's handlers and router, with the real orchestrator. */
import type { DatabaseSync } from 'node:sqlite';
import { BotStore, FakeEngine, ModelTeams, Orchestrator, Pipeline, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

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

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let teams: ModelTeams;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  const orchestrator = new Orchestrator({
    db,
    threads,
    engine: new FakeEngine(),
    onEvent: () => undefined,
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
  });
  const pipeline = new Pipeline({ db, threads, bots, orchestrator });
  teams = new ModelTeams({ db, bots, pipeline, book: { lookup: () => null } });
});
afterEach(() => db.close());

describe('team.* handlers', () => {
  it('without the service every channel is not implemented', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads }));
    expect(await dispatch('team.list', {})).toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
  });

  it('saves, estimates, runs and lists a team; a gone bot or team is NOT_FOUND; a bad pack carries its code', async () => {
    const dispatch = createIpcDispatcher(
      createDefaultHandlers({
        appVersion: '0.0.0',
        threads,
        bots,
        teams,
      }),
    );
    const botId = bots.create({ name: 'Lead', avatar: 'sky' }).id;
    const saved = await dispatch('team.save', { ...design, name: 'Ship', botId, roles: [role(0), role(1, { kind: 'reviewer', effort: 'max', reviews: { sendBacks: 2 } })] });
    expect(saved).toMatchObject({ ok: true, data: { name: 'Ship', botId } });
    const teamId = (saved as { data: { id: string } }).data.id;
    expect(await dispatch('team.estimate', { roles: [role(0), role(1)] })).toMatchObject({ ok: true, data: { unknownRoles: 2 } });
    expect(await dispatch('team.save', { ...design, name: 'x', botId: UNKNOWN, roles: [role(0), role(1)] })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    // Effort an engine does not have is refused by the schema before any handler.
    expect(await dispatch('team.save', { ...design, name: 'x', botId, roles: [role(0, { engine: 'copilot' }), role(1)] })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });

    const ran = await dispatch('team.run', { teamId, goal: 'plain' });
    expect(ran).toMatchObject({ ok: true });
    expect((ran as { data: { threadIds: string[] } }).data.threadIds).toHaveLength(2);
    await vi.waitFor(async () => {
      const listed = (await dispatch('team.runs', { teamId })) as { data: { runs: { status: string }[] } };
      expect(listed.data.runs[0]?.status).toBe('done');
    });
    expect(await dispatch('team.run', { teamId: UNKNOWN, goal: 'plain' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    const exported = (await dispatch('team.exportPack', { teamId })) as { data: { text: string } };
    expect(exported.data.text).not.toContain(botId);
    expect(await dispatch('team.importPack', { text: exported.data.text, botId })).toMatchObject({ ok: true, data: { name: 'Ship' } });
    expect(await dispatch('team.importPack', { text: '{}', botId })).toEqual({ ok: false, error: { code: 'PACK_INVALID', message: 'Not a team pack Majarra can read' } });
    expect(await dispatch('team.delete', { id: teamId })).toEqual({ ok: true, data: { deleted: true } });
  });
});
