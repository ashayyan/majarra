/**
 * Local (stdio) MCP servers: a program on the person's PC, added only by the person. The details
 * are checked before they are kept, an argument that looks like a secret is refused (it belongs in
 * a variable from the vault), the store keeps no value, and the program starts without a shell.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { isSecretLabel } from '@majarra/shared';
import {
  LocalServerError,
  LocalServerStore,
  localEnvLabel,
  localServerEnv,
  readLocalServerSpec,
  resolveLocalCommand,
} from '../../src/mcp/local/local-servers.js';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

type Db = ReturnType<typeof openDatabase>;
const dbs: Db[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});
function fresh(): Db {
  const db = openDatabase(':memory:');
  runMigrations(db);
  dbs.push(db);
  return db;
}
const tables = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);

const SPEC = { name: ' Files ', command: ' npx ', args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\Docs'], envNames: ['GITHUB_TOKEN'], cwd: null };

const codeOf = (fn: () => unknown): string => {
  try {
    fn();
    return 'ok';
  } catch (error) {
    return error instanceof LocalServerError ? error.code : `other: ${String(error)}`;
  }
};

describe('readLocalServerSpec', () => {
  it('trims the name and program and keeps the arguments as typed', () => {
    expect(readLocalServerSpec(SPEC)).toEqual({ ...SPEC, name: 'Files', command: 'npx' });
  });

  it('refuses a program with a line break or a NUL, which no file name has', () => {
    expect(codeOf(() => readLocalServerSpec({ ...SPEC, command: 'npx\nrm' }))).toBe('LOCAL_MCP_COMMAND');
    expect(codeOf(() => readLocalServerSpec({ ...SPEC, args: ['a\u0000b'] }))).toBe('LOCAL_MCP_COMMAND');
  });

  it('refuses a variable named twice, or one that changes how programs start', () => {
    expect(codeOf(() => readLocalServerSpec({ ...SPEC, envNames: ['KEY', 'key'] }))).toBe('LOCAL_MCP_ENV_NAME');
    for (const name of ['PATH', 'Path', 'NODE_OPTIONS', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'PYTHONPATH', 'COMSPEC', 'HOME']) {
      expect(codeOf(() => readLocalServerSpec({ ...SPEC, envNames: [name] }))).toBe('LOCAL_MCP_ENV_NAME');
    }
  });

  it('refuses an argument that looks like a key or a vault value: it goes in a variable', () => {
    const token = ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_');
    expect(codeOf(() => readLocalServerSpec({ ...SPEC, args: ['--token', token] }))).toBe('LOCAL_MCP_SECRET_IN_ARGS');
    expect(codeOf(() => readLocalServerSpec({ ...SPEC, args: ['plain-words-of-mine'] }, ['plain-words-of-mine']))).toBe(
      'LOCAL_MCP_SECRET_IN_ARGS',
    );
  });

  it('refuses a folder that is not a full path', () => {
    expect(codeOf(() => readLocalServerSpec({ ...SPEC, cwd: 'relative/dir' }))).toBe('LOCAL_MCP_CWD');
    expect(codeOf(() => readLocalServerSpec({ ...SPEC, cwd: '/abs/dir' }))).toBe('ok');
  });
});

describe('vault labels and the environment', () => {
  it('each variable has its own vault label, a valid one', () => {
    const label = localEnvLabel('local-0123456789ab', 'GITHUB_PERSONAL_ACCESS_TOKEN_FOR_ME_1234');
    expect(isSecretLabel(label)).toBe(true);
    expect(localEnvLabel('local-0123456789ab', 'A')).not.toBe(localEnvLabel('local-0123456789ac', 'A'));
  });

  it('builds the variables from the vault, or null when one is missing', () => {
    const vault = new Map([[localEnvLabel('local-0123456789ab', 'KEY'), 'v-1']]);
    const get = (label: string) => vault.get(label) ?? null;
    expect(localServerEnv('local-0123456789ab', ['KEY'], get)).toEqual({ KEY: 'v-1' });
    expect(localServerEnv('local-0123456789ab', ['KEY', 'OTHER'], get)).toBeNull();
    expect(localServerEnv('local-0123456789ab', [], get)).toEqual({});
  });
});

describe('resolveLocalCommand', () => {
  const deps = (files: Record<string, string>, platform: NodeJS.Platform = 'win32') => ({
    platform,
    env: { PATH: platform === 'win32' ? 'C:\\node' : '/usr/bin' },
    homedir: platform === 'win32' ? 'C:\\Users\\me' : '/home/me',
    isFile: (f: string) => f in files,
    readText: (f: string) => files[f] ?? null,
  });

  it('on Windows runs what an npm .cmd shim launches, with node, never cmd.exe', () => {
    const shim = '@ECHO off\r\n"%~dp0\\node.exe" "%~dp0\\node_modules\\npm\\bin\\npx-cli.js" %*\r\n';
    const files = { 'C:\\node\\npx.cmd': shim, 'C:\\node\\node.exe': '', 'C:\\node\\node_modules\\npm\\bin\\npx-cli.js': '' };
    expect(resolveLocalCommand('npx', ['-y', 'pkg'], deps(files))).toEqual({
      command: 'C:\\node\\node.exe',
      args: ['C:\\node\\node_modules\\npm\\bin\\npx-cli.js', '-y', 'pkg'],
    });
  });

  it('keeps a full path, and a name it cannot find is started as typed (and fails plainly)', () => {
    expect(resolveLocalCommand('C:\\tools\\srv.exe', ['a'], deps({}))).toEqual({ command: 'C:\\tools\\srv.exe', args: ['a'] });
    expect(resolveLocalCommand('nothere', [], deps({}))).toEqual({ command: 'nothere', args: [] });
    expect(resolveLocalCommand('uvx', ['srv'], deps({ '/usr/bin/uvx': '' }, 'linux'))).toEqual({ command: '/usr/bin/uvx', args: ['srv'] });
  });

  it('never runs a .cmd or .bat file itself, which would need cmd.exe', () => {
    expect(() => resolveLocalCommand('C:\\tools\\run.cmd', [], deps({}))).toThrow(LocalServerError);
    expect(() => resolveLocalCommand('setup.BAT', [], deps({}))).toThrow(LocalServerError);
  });
});

describe('LocalServerStore', () => {
  it('migration: registered by name, goes up and down cleanly', () => {
    const m = MIGRATIONS.find((x) => x.name === 'local-mcp-servers');
    expect(m).toBeDefined();
    const db = fresh();
    expect(tables(db)).toContain('local_mcp_server');
    migrateDown(db, (m?.version ?? 1) - 1);
    expect(tables(db)).not.toContain('local_mcp_server');
    runMigrations(db);
    expect(currentVersion(db)).toBe(MIGRATIONS.at(-1)?.version);
  });

  it('keeps a server, turns it off and on, and removes it', () => {
    const store = new LocalServerStore({ db: fresh(), now: () => new Date('2026-12-12T10:00:00Z') });
    const added = store.add(readLocalServerSpec(SPEC));
    expect(added.id).toMatch(/^local-[0-9a-f]{12}$/);
    expect(added).toMatchObject({ name: 'Files', command: 'npx', args: SPEC.args, envNames: ['GITHUB_TOKEN'], cwd: null, enabled: true });
    expect(added.addedAt).toBe('2026-12-12T10:00:00.000Z');
    expect(store.list()).toEqual([added]);
    expect(store.setEnabled(added.id, false)?.enabled).toBe(false);
    expect(store.get(added.id)?.enabled).toBe(false);
    expect(store.setEnabled('local-000000000000', true)).toBeNull();
    expect(store.remove(added.id)).toBe(true);
    expect(store.remove(added.id)).toBe(false);
    expect(store.list()).toEqual([]);
  });

  it('keeps at most 20', () => {
    const store = new LocalServerStore({ db: fresh() });
    for (let i = 0; i < 20; i += 1) store.add(readLocalServerSpec({ ...SPEC, name: `s${i}` }));
    expect(codeOf(() => store.add(readLocalServerSpec(SPEC)))).toBe('LOCAL_MCP_TOO_MANY');
  });
});
