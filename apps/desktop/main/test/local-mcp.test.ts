import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorTools, LocalServerStore, McpError, localEnvLabel, openDatabase, runMigrations } from '@majarra/core';
import { LocalMcpRuleError } from '../src/ipc-router.js';
import { createLocalMcp, type LocalMcpVault } from '../src/local-mcp.js';

// Local (stdio) MCP servers, main's side: only the person adds one, after seeing the exact command
// line; values go from the clipboard into the vault; the program starts with no shell and only
// its own variables; a broken one shows a plain problem and is ended when turned off or removed.

const SERVER = fileURLToPath(new URL('../../../../packages/core/test/fixtures/mcp/stdio-server.mjs', import.meta.url));
const HOME = process.platform === 'win32' ? 'C:\\Users\\me' : '/home/me';

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function setup(clip = '') {
  const db = openDatabase(':memory:');
  runMigrations(db);
  cleanups.push(() => db.close());
  const values = new Map<string, string>();
  const vault: LocalMcpVault = {
    get: (l) => values.get(l) ?? null,
    put: async (l, v) => void values.set(l, v),
    has: (l) => values.has(l),
    delete: (l) => values.delete(l),
  };
  const clipboard = { text: clip };
  const audit = vi.fn();
  const log = vi.fn();
  let clock = 1_000_000;
  const spawned: { command: string; args: readonly string[]; cwd: string; env: Record<string, string> }[] = [];
  let tools: ConnectorTools | null = null;
  const local = createLocalMcp({
    store: new LocalServerStore({ db }),
    vault: () => vault,
    homeDir: HOME,
    isDirectory: (p) => p === '/srv/tools' || p === 'C:\\tools',
    known: () => [...values.values()],
    readClipboard: async () => clipboard.text,
    clearClipboard: () => {
      clipboard.text = '';
    },
    // The fixture runs in place of the typed program, so the test needs no npx; the call is recorded.
    start: async (plan, signal) => {
      spawned.push({ command: plan.command, args: plan.args, cwd: plan.cwd, env: plan.env });
      const { McpClient, openStdioChannel } = await import('@majarra/core');
      const channel = await openStdioChannel({ command: process.execPath, args: [SERVER], env: plan.env, closeGraceMs: 300 });
      return McpClient.connect(channel, { clientName: 'Majarra' }, signal);
    },
    tools: () => tools,
    now: () => clock,
    log,
    audit,
  });
  tools = new ConnectorTools({
    connections: () => [],
    authorization: async () => null,
    markNeedsSignIn: () => undefined,
    locals: () => local.sources(),
    onListed: (id, count) => local.listed(id, count),
    onProblem: (p) => local.problem(p.connectionId, p.code),
  });
  const t = tools;
  cleanups.push(() => t.close());
  return { local, tools: t, values, clipboard, audit, log, spawned, tick: (ms: number) => (clock += ms) };
}

const INPUT = { name: 'Files', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', 'my docs'], envNames: ['API_KEY'], cwd: null };

const code = async (p: Promise<unknown> | (() => unknown)): Promise<string> => {
  try {
    await (typeof p === 'function' ? p() : p);
    return 'ok';
  } catch (error) {
    return error instanceof LocalMcpRuleError ? error.code : `other: ${String(error)}`;
  }
};

describe('local MCP servers in main', () => {
  it('shows the exact command line and saves only that confirmed preview, once', async () => {
    const t = setup();
    const preview = t.local.preview(INPUT);
    expect(preview).toMatchObject({
      name: 'Files',
      commandLine: 'npx -y @modelcontextprotocol/server-filesystem "my docs"',
      folder: HOME,
      envNames: ['API_KEY'],
    });
    // Nothing is saved, nothing runs, until the person confirms.
    expect(t.local.list()).toEqual([]);
    expect(await t.tools.list()).toEqual([]);
    expect(t.spawned).toEqual([]);

    const view = t.local.add(preview.confirmId);
    expect(view).toMatchObject({ name: 'Files', commandLine: preview.commandLine, enabled: true, status: 'needs_keys', cwd: null });
    expect(view.envNames).toEqual([{ name: 'API_KEY', saved: false }]);
    expect(await code(() => t.local.add(preview.confirmId))).toBe('LOCAL_MCP_CONFIRM_EXPIRED');
  });

  it('a preview runs out after ten minutes', async () => {
    const t = setup();
    const preview = t.local.preview(INPUT);
    t.tick(10 * 60_000 + 1);
    expect(await code(() => t.local.add(preview.confirmId))).toBe('LOCAL_MCP_CONFIRM_EXPIRED');
    expect(t.local.list()).toEqual([]);
  });

  it('refuses a key in the arguments, a folder that is not there, a .cmd file and a bad variable', async () => {
    const t = setup();
    const token = ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_');
    expect(await code(() => t.local.preview({ ...INPUT, args: ['--token', token] }))).toBe('LOCAL_MCP_SECRET_IN_ARGS');
    expect(await code(() => t.local.preview({ ...INPUT, cwd: '/not/there' }))).toBe('LOCAL_MCP_CWD');
    expect(await code(() => t.local.preview({ ...INPUT, command: 'C:\\x\\run.cmd' }))).toBe('LOCAL_MCP_COMMAND');
    expect(await code(() => t.local.preview({ ...INPUT, envNames: ['NODE_OPTIONS'] }))).toBe('LOCAL_MCP_ENV_NAME');
    expect(t.local.preview({ ...INPUT, cwd: '/srv/tools' }).folder).toBe('/srv/tools');
  });

  it('waits for each value, pasted from the clipboard into the vault, then starts with no shell and only its own variables', async () => {
    const t = setup('  secret-value-123  ');
    const view = t.local.add(t.local.preview(INPUT).confirmId);
    expect(await t.tools.list()).toEqual([]);
    expect(t.spawned).toEqual([]);

    const pasted = await t.local.pasteEnv(view.id, 'API_KEY');
    expect(pasted.envNames).toEqual([{ name: 'API_KEY', saved: true }]);
    expect(pasted.status).toBe('not_started');
    expect(t.values.get(localEnvLabel(view.id, 'API_KEY'))).toBe('secret-value-123');
    expect(t.clipboard.text).toBe('');
    expect(JSON.stringify(pasted)).not.toContain('secret-value-123');
    expect(JSON.stringify(t.log.mock.calls)).not.toContain('secret-value-123');
    expect(t.audit).toHaveBeenCalledWith('secret_put', 'Files: API_KEY');

    const names = (await t.tools.list()).map((v) => v.name);
    expect(names).toEqual(['files__echo', 'files__send_mail']);
    expect(t.spawned).toEqual([{ command: 'npx', args: INPUT.args, cwd: HOME, env: { API_KEY: 'secret-value-123' } }]);
    expect(t.local.list()[0]).toMatchObject({ status: 'ready', toolCount: 2, problem: null });
  });

  it('refuses an empty clipboard, text that is not one value, and a variable the server does not have', async () => {
    const t = setup('');
    const view = t.local.add(t.local.preview(INPUT).confirmId);
    expect(await code(t.local.pasteEnv(view.id, 'API_KEY'))).toBe('LOCAL_MCP_CLIPBOARD_EMPTY');
    t.clipboard.text = 'line one\nline two';
    expect(await code(t.local.pasteEnv(view.id, 'API_KEY'))).toBe('LOCAL_MCP_VALUE_SHAPE');
    expect(t.clipboard.text).toBe('line one\nline two');
    t.clipboard.text = 'v';
    expect(await code(t.local.pasteEnv(view.id, 'OTHER'))).toBe('LOCAL_MCP_ENV_NAME');
    expect(await code(t.local.pasteEnv('local-ffffffffffff', 'API_KEY'))).toBe('LOCAL_MCP_NOT_FOUND');
  });

  it('a server that fails shows a plain problem, never its output, and Check tries it again', async () => {
    const t = setup();
    let broken = true;
    const local = createLocalMcp({
      store: new LocalServerStore({ db: (() => {
        const db = openDatabase(':memory:');
        runMigrations(db);
        cleanups.push(() => db.close());
        return db;
      })() }),
      vault: () => null,
      homeDir: HOME,
      isDirectory: () => true,
      known: () => [],
      readClipboard: async () => '',
      clearClipboard: () => undefined,
      start: async () => {
        if (broken) throw new McpError('SPAWN_FAILED', 'The server could not be started');
        throw new McpError('PROTOCOL', 'not MCP');
      },
      tools: () => tools,
      log: () => undefined,
    });
    const tools = new ConnectorTools({
      connections: () => [],
      authorization: async () => null,
      markNeedsSignIn: () => undefined,
      locals: () => local.sources(),
      onListed: (id, count) => local.listed(id, count),
      onProblem: (p) => local.problem(p.connectionId, p.code),
    });
    cleanups.push(() => tools.close());
    void t;
    const view = local.add(local.preview({ ...INPUT, envNames: [] }).confirmId);
    expect(await tools.list()).toEqual([]);
    expect(local.list()[0]).toMatchObject({ status: 'failed', problem: 'start_failed' });
    broken = false;
    expect(await local.check(view.id)).toMatchObject({ status: 'failed', problem: 'not_mcp' });
  });

  it('turning off ends its process and hides its tools; removing it deletes its values too', async () => {
    const t = setup('v-1');
    const view = t.local.add(t.local.preview(INPUT).confirmId);
    await t.local.pasteEnv(view.id, 'API_KEY');
    expect(await t.local.check(view.id)).toMatchObject({ status: 'ready', toolCount: 2 });

    const off = t.local.setEnabled(view.id, false);
    expect(off.status).toBe('off');
    expect(await t.tools.list()).toEqual([]);
    expect(await t.local.check(view.id)).toMatchObject({ status: 'off' });

    expect(t.local.setEnabled(view.id, true).status).toBe('not_started');
    expect((await t.tools.list()).length).toBe(2);

    expect(t.local.remove(view.id)).toEqual({ removed: true });
    expect(t.values.size).toBe(0);
    expect(t.audit).toHaveBeenCalledWith('secret_delete', 'Files: API_KEY');
    expect(await t.tools.list()).toEqual([]);
    expect(t.local.remove(view.id)).toEqual({ removed: false });
    expect(await code(() => t.local.setEnabled(view.id, true))).toBe('LOCAL_MCP_NOT_FOUND');
  });
});
