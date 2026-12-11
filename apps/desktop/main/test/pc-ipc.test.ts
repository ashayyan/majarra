/**
 * P11-B10: the person allows PC apps per bot and starts or stops control from the window. Only
 * the window's channels change these; the kill switch ends every bot's control.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { BotPcApps, BotStore, BotStoreError, PcControl, UNAVAILABLE_PC_DRIVER, openDatabase, runMigrations } from '@majarra/core';
import type { AuditKind } from '@majarra/shared';
import { createDefaultHandlers, type PcForIpc } from '../src/handlers.js';
import { NotFoundError } from '../src/ipc-router.js';

let db: DatabaseSync;
let bots: BotStore;
let apps: BotPcApps;
let control: PcControl;
let audit: { kind: AuditKind; summary?: string }[];
let pc: PcForIpc;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  bots = new BotStore(db);
  apps = new BotPcApps(db);
  control = new PcControl({ driver: UNAVAILABLE_PC_DRIVER, allowedFor: (id) => apps.list(id) });
  audit = [];
  pc = {
    state: () => ({ ready: false, active: [...control.active] }),
    apps: (botId) => {
      if (bots.get(botId) === null) throw new BotStoreError('BOT_NOT_FOUND');
      return apps.list(botId);
    },
    setApps: (botId, list) => apps.set(botId, list),
    start: (botId) => {
      if (bots.get(botId) === null) throw new BotStoreError('BOT_NOT_FOUND');
      if (apps.list(botId).length === 0) return false;
      control.start(botId);
      return true;
    },
    stop: (botId) => control.stop(botId),
  };
});
afterEach(() => db.close());

const handlersWith = (withPc = true) =>
  createDefaultHandlers({
    appVersion: '0.0.0',
    ...(withPc && { pc }),
    audit: {
      record: (e) => {
        audit.push({ kind: e.kind, ...(e.summary !== undefined && { summary: e.summary }) });
        return true;
      },
      list: () => ({ entries: [], nextBefore: null }) as never,
      range: () => [] as never,
    },
  });

describe('pc.* handlers', () => {
  it('a bot starts with no apps; the person sets them and starts control', async () => {
    const h = handlersWith();
    const bot = bots.create({ name: 'DJ', avatar: 'oasis' });
    expect(await h['pc.apps']({ botId: bot.id })).toEqual({ botId: bot.id, apps: [] });
    expect(await h['pc.start']({ botId: bot.id })).toEqual({ ready: false, active: [] });
    expect(await h['pc.setApps']({ botId: bot.id, apps: ['Spotify.exe'] })).toEqual({ botId: bot.id, apps: ['spotify.exe'] });
    expect(await h['pc.start']({ botId: bot.id })).toEqual({ ready: false, active: [bot.id] });
    expect(await h['pc.get']({})).toEqual({ ready: false, active: [bot.id] });
    expect(await h['pc.stop']({ botId: bot.id })).toEqual({ ready: false, active: [] });
    expect(audit.map((e) => e.summary)).toEqual(['PC apps: spotify.exe', 'PC control started', 'PC control stopped']);
  });

  it('an unknown bot is not found', async () => {
    const h = handlersWith();
    const nobody = '00000000-0000-4000-8000-000000000000';
    await expect(h['pc.apps']({ botId: nobody })).rejects.toBeInstanceOf(NotFoundError);
    await expect(h['pc.setApps']({ botId: nobody, apps: [] })).rejects.toBeInstanceOf(NotFoundError);
    await expect(h['pc.start']({ botId: nobody })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('stop with no bot stops every bot, and the kill switch (run.stopAll) does too', async () => {
    const h = handlersWith();
    const a = bots.create({ name: 'A', avatar: 'oasis' });
    const b = bots.create({ name: 'B', avatar: 'oasis' });
    for (const bot of [a, b]) {
      await h['pc.setApps']({ botId: bot.id, apps: ['spotify.exe'] });
      await h['pc.start']({ botId: bot.id });
    }
    expect((await h['pc.stop']({})).active).toEqual([]);
    await h['pc.start']({ botId: a.id });
    await h['run.stopAll']({});
    expect(control.active).toEqual([]);
  });

  it('answers NOT_IMPLEMENTED without the PC', async () => {
    const h = handlersWith(false);
    await expect(h['pc.get']({})).rejects.toThrow();
  });
});
