/** Machines (2026-12-19): the store (migration 57) and where a chat's turns run. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { MIGRATIONS, migrateDown } from '../../src/store/migrations.js';
import { MachineStore, MachineStoreError } from '../../src/machines/machine-store.js';

let db: DatabaseSync;
let machines: MachineStore;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  machines = new MachineStore(db, () => new Date('2026-12-19T10:00:00.000Z'));
});
afterEach(() => db.close());

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return error instanceof MachineStoreError ? error.code : `not a MachineStoreError: ${String(error)}`;
  }
  return undefined;
};

const SSH = { kind: 'ssh', name: 'Box', host: 'box', port: 22, user: 'me', keyFile: null, os: 'linux', workdir: '/home/me' };

describe('migration 57', () => {
  it('is registered as 57 and goes down cleanly', () => {
    expect(MIGRATIONS.find((x) => x.name === 'machines')?.version).toBe(57);
    machines.add({ kind: 'wsl', name: 'U', distro: 'Ubuntu' });
    migrateDown(db, 55);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%machine%'").all()).toEqual([]);
    runMigrations(db);
    expect(new MachineStore(db).list()).toEqual([]);
  });

  it('refuses a row with the fields of its kind missing', () => {
    expect(() => db.prepare("INSERT INTO machine (id, kind, name, position, created_at) VALUES ('x', 'ssh', 'n', 0, 'a')").run()).toThrow(/CHECK/);
  });
});

describe('MachineStore', () => {
  it('adds, lists and removes machines of each kind', () => {
    const w = machines.add({ kind: 'wsl', name: 'Ubuntu', distro: 'Ubuntu-24.04' });
    const s = machines.add(SSH);
    const d = machines.add({ kind: 'docker', name: 'App', container: 'app', context: 'remote', workdir: '/app' });
    expect(w).toMatchObject({ kind: 'wsl', distro: 'Ubuntu-24.04', createdAt: '2026-12-19T10:00:00.000Z' });
    expect(s).toMatchObject({ kind: 'ssh', host: 'box', port: 22, user: 'me', keyFile: null, os: 'linux', workdir: '/home/me' });
    expect(d).toMatchObject({ kind: 'docker', container: 'app', context: 'remote', workdir: '/app' });
    expect(machines.list().map((m) => m.id)).toEqual([w.id, s.id, d.id]);
    expect(machines.remove(s.id)).toBe(true);
    expect(machines.remove(s.id)).toBe(false);
    expect(machines.list()).toHaveLength(2);
  });

  it('checks every draft again, so nothing unsafe reaches a command line', () => {
    expect(codeOf(() => machines.add({ ...SSH, host: '-oProxyCommand=calc' }))).toBe('MACHINE_INVALID');
    expect(codeOf(() => machines.add({ ...SSH, password: 'hunter2' }))).toBe('MACHINE_INVALID');
    expect(codeOf(() => machines.add({ kind: 'local', name: 'x' }))).toBe('MACHINE_INVALID');
  });

  it('stops at the limit', () => {
    for (let i = 0; i < 32; i += 1) machines.add({ kind: 'wsl', name: `U${String(i)}`, distro: 'Ubuntu' });
    expect(codeOf(() => machines.add({ kind: 'wsl', name: 'one more', distro: 'Ubuntu' }))).toBe('MACHINE_LIMIT');
  });

  it("a chat runs on its own pick, else its bot's, else this PC; removing a machine sends them home", () => {
    const bot = new BotStore(db).create({ name: 'Dev', avatar: 'oasis' });
    const threads = new ThreadStore(db);
    const t = threads.create({ title: 'work', botId: bot.id });
    const plain = threads.create({ title: 'plain' });
    const w = machines.add({ kind: 'wsl', name: 'Ubuntu', distro: 'Ubuntu' });
    const s = machines.add(SSH);
    expect(machines.machineOf(t.id)).toBeNull();
    expect(machines.setForBot(bot.id, w.id)).toBe(w.id);
    expect(machines.machineOf(t.id)?.id).toBe(w.id);
    expect(machines.setForThread(t.id, s.id)).toBe(s.id);
    expect(machines.machineOf(t.id)?.id).toBe(s.id);
    expect(machines.setForThread(plain.id, s.id)).toBe(s.id);
    expect(machines.machineOf(plain.id)?.id).toBe(s.id);
    machines.remove(s.id);
    expect(machines.ofThread(t.id)).toBeNull();
    expect(machines.machineOf(t.id)?.id).toBe(w.id);
    expect(machines.setForBot(bot.id, null)).toBeNull();
    expect(machines.machineOf(t.id)).toBeNull();
    expect(machines.machineOf('00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('refuses an unknown bot, chat or machine', () => {
    const bot = new BotStore(db).create({ name: 'Dev', avatar: 'oasis' });
    const nobody = '00000000-0000-4000-8000-000000000000';
    expect(codeOf(() => machines.setForBot(nobody, null))).toBe('BOT_NOT_FOUND');
    expect(codeOf(() => machines.setForThread(nobody, null))).toBe('THREAD_NOT_FOUND');
    expect(codeOf(() => machines.setForBot(bot.id, nobody))).toBe('MACHINE_NOT_FOUND');
    expect(machines.ofBot(bot.id)).toBeNull();
  });
});
