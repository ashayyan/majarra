import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BotStore, ModelTeams, ThreadStore, chatTeams, openDatabase, runMigrations } from '@majarra/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEngineReady } from '../src/engine-ready.js';
import { computerStart, godEngines, openAppClosing } from '../src/god-start.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'majarra-god-start-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const HOUR = 3_600_000;

describe('computerStart', () => {
  it('stays the same until the computer restarts, also when the clock was put right by a little', () => {
    const first = computerStart(dir, { now: 100 * HOUR, uptimeMs: HOUR });
    expect(computerStart(dir, { now: 102 * HOUR, uptimeMs: 3 * HOUR })).toBe(first);
    expect(computerStart(dir, { now: 102 * HOUR + 90_000, uptimeMs: 3 * HOUR })).toBe(first);
    expect(computerStart(dir, { now: 103 * HOUR, uptimeMs: 60_000 })).not.toBe(first);
  });
});

describe('openAppClosing', () => {
  it('knows an app that was closed, one that updated itself and one that went away', () => {
    openAppClosing(dir).closed();
    expect(openAppClosing(dir).last).toEqual({ crashed: false, updated: false });
    // The start above was never closed.
    const crashed = openAppClosing(dir);
    expect(crashed.last).toEqual({ crashed: true, updated: false });
    crashed.updating();
    expect(crashed.closed()).toEqual({ updated: true });
    expect(openAppClosing(dir).last).toEqual({ crashed: false, updated: true });
  });

  it('an update that did not close the app is not why it closes an hour later', () => {
    let now = HOUR;
    const app = openAppClosing(dir, () => now);
    app.updating();
    now += HOUR;
    expect(app.closed()).toEqual({ updated: false });
  });
});

describe('godEngines', () => {
  it("names the team's engines, else the chat's own, else its bot's, each with the backups", () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const threads = new ThreadStore(db);
    const bots = new BotStore(db);
    const teams = new ModelTeams({ db, bots, book: { lookup: () => null } });
    const engines = godEngines({ threads, bots, teamFor: chatTeams(db), fallback: 'claude' });
    const botId = bots.create({ name: 'Noor', avatar: 'sky', engine: 'grok', fallbacks: [{ engine: 'codex', model: null }] }).id;
    const chat = (threadId: string) => engines({ kind: 'chat', threadId });
    expect(chat(threads.create({ title: 'plain' }).id)).toEqual(['claude']);
    const threadId = threads.create({ title: 't', botId }).id;
    expect(chat(threadId)).toEqual(['grok', 'codex']);
    expect(engines({ kind: 'bot', botId })).toEqual(['grok', 'codex']);
    threads.setChoice(threadId, { engine: 'cursor', model: null });
    // The bot's backups stand in for the bot's engine, not for the one the person chose here.
    expect(chat(threadId)).toEqual(['cursor']);
    threads.setChoice(threadId, { engine: 'cursor', model: null, fallbacks: [{ engine: 'claude', model: null }] });
    expect(chat(threadId)).toEqual(['cursor', 'claude']);
    const role = { kind: 'builder' as const, part: null, botId: null, effort: null, reviews: null, capUsd: null, minutes: null, model: null };
    const team = teams.save({
      name: 'Two',
      style: 'work',
      quick: false,
      asks: 1,
      botId,
      roles: [
        { ...role, id: 'a', label: 'A', stage: 0, engine: 'claude', backups: [{ engine: 'openai', model: 'gpt-x' }] },
        { ...role, id: 'b', label: 'B', stage: 1, engine: 'copilot', backups: [] },
      ],
    });
    threads.setTeam(threadId, team.id);
    expect(chat(threadId)).toEqual(['claude', 'openai', 'copilot']);
    db.close();
  });
});

describe('createEngineReady', () => {
  it('looks for the program, the key or the model server, and starts nothing', async () => {
    const ready = createEngineReady({
      resolveDeps: () => ({ platform: 'linux', env: { PATH: '/apps' }, homedir: '/home/me', isFile: (file: string) => file === '/apps/codex' }) as never,
      providers: { get: () => ({ providers: [{ id: 'openai', place: 'cloud', hasKey: true, model: '' }, { id: 'xai', place: 'cloud', hasKey: false, model: '' }, { id: 'ollama', place: 'local', hasKey: false, model: '' }] }) },
      devin: () => false,
    });
    const said = await Promise.all(['codex', 'claude', 'copilot', 'openai', 'xai', 'ollama', 'devin'].map(ready));
    expect(said).toEqual([true, false, false, true, false, true, false]);
  });
});
