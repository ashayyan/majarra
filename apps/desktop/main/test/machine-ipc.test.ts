/**
 * Machines (2026-12-19): the person adds machines, checks them and picks one for a bot or a chat.
 * Main checks that a key file is a file (never opens it) and answers codes only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { BotStore, MachineStore, ThreadStore, openDatabase, runMigrations, systemResolveDeps } from '@majarra/core';
import { createIpcDispatcher } from '../src/ipc-router.js';
import { createDefaultHandlers } from '../src/handlers.js';
import { createMachines, machineShellFor } from '../src/machines.js';

let db: DatabaseSync;
let store: MachineStore;
let audit: string[];

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  store = new MachineStore(db);
  audit = [];
});
afterEach(() => db.close());

const SSH = { kind: 'ssh', name: 'Box', host: 'box', port: 22, user: 'me', keyFile: '/home/me/.ssh/id_ed25519', os: 'linux', workdir: '/home/me' } as const;

const dispatch = (opts: { isFile?: (p: string) => boolean } = {}) =>
  createIpcDispatcher(
    createDefaultHandlers({
      appVersion: '0.0.0',
      machines: createMachines({
        store,
        resolveDeps: () => systemResolveDeps({ PATH: '' }, '/nowhere'),
        isFile: opts.isFile ?? (() => true),
        check: async (machine) => ({ machineId: machine?.id ?? 'local', reachable: machine === null, os: null, clis: [], problem: machine === null ? null : 'host_key' }),
        wslDistros: async () => ({ available: true, distros: ['Ubuntu'] }),
      }),
      audit: {
        record: (e) => {
          audit.push(e.summary ?? '');
          return true;
        },
        list: () => ({ entries: [], nextBefore: null }) as never,
        range: () => [] as never,
      },
    }),
  );

describe('machine.* handlers', () => {
  it('adds, checks and removes a machine', async () => {
    const call = dispatch();
    const added = await call('machine.add', { draft: SSH });
    expect(added).toMatchObject({ ok: true, data: { kind: 'ssh', host: 'box' } });
    const id = (added as { data: { id: string } }).data.id;
    expect(await call('machine.list', {})).toMatchObject({ ok: true, data: { machines: [{ id }] } });
    expect(await call('machine.check', { id })).toEqual({ ok: true, data: { machineId: id, reachable: false, os: null, clis: [], problem: 'host_key' } });
    expect(await call('machine.check', { id: 'local' })).toMatchObject({ ok: true, data: { reachable: true } });
    expect(await call('machine.wslDistros', {})).toEqual({ ok: true, data: { available: true, distros: ['Ubuntu'] } });
    expect(await call('machine.remove', { id })).toEqual({ ok: true, data: { machines: [] } });
    expect(await call('machine.remove', { id })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('refuses a key path with no file, and an unsafe draft before it reaches main', async () => {
    const call = dispatch({ isFile: () => false });
    expect(await call('machine.add', { draft: SSH })).toMatchObject({ ok: false, error: { code: 'MACHINE_KEY_FILE' } });
    expect(await call('machine.add', { draft: { ...SSH, host: '-oProxyCommand=x' } })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    expect(await call('machine.add', { draft: { ...SSH, keyFile: null, password: 'x' } })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });

  it('picks a machine for a bot (logged) and for a chat', async () => {
    const call = dispatch();
    const bot = new BotStore(db).create({ name: 'Dev', avatar: 'oasis' });
    const thread = new ThreadStore(db).create({ title: 't', botId: bot.id });
    const m = store.add({ kind: 'wsl', name: 'Ubuntu', distro: 'Ubuntu' });
    expect(await call('machine.setForBot', { botId: bot.id, machineId: m.id })).toEqual({ ok: true, data: { botId: bot.id, machineId: m.id } });
    expect(audit).toEqual(['Works on: Ubuntu']);
    expect(await call('machine.ofBot', { botId: bot.id })).toEqual({ ok: true, data: { botId: bot.id, machineId: m.id } });
    expect(await call('machine.setForThread', { threadId: thread.id, machineId: null })).toEqual({ ok: true, data: { threadId: thread.id, machineId: null } });
    expect(await call('machine.setForBot', { botId: bot.id, machineId: '00000000-0000-4000-8000-000000000000' })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await call('machine.setForThread', { threadId: '00000000-0000-4000-8000-000000000000', machineId: null })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it("the terminal opens the chat's shell on its machine", () => {
    const bot = new BotStore(db).create({ name: 'Dev', avatar: 'oasis' });
    const thread = new ThreadStore(db).create({ title: 't', botId: bot.id });
    const shellFor = machineShellFor(store);
    expect(shellFor(thread.id, 'C:\\w')).toBeUndefined();
    const m = store.add({ kind: 'wsl', name: 'Ubuntu', distro: 'Ubuntu' });
    store.setForThread(thread.id, m.id);
    expect(shellFor(thread.id, 'C:\\w')).toEqual({ file: 'wsl.exe', args: ['-d', 'Ubuntu', '--cd', 'C:\\w'] });
  });

  it('without machines the channels say not yet', async () => {
    const call = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0' }));
    expect(await call('machine.list', {})).toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
  });
});
