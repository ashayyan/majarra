import { describe, expect, it } from 'vitest';
import { IPC_CHANNELS, commandLineText, isLocalEnvName, localMcpResponseSchemas, parseIpcRequest } from '../src/index.js';

// Local MCP servers (P6-B1 stdio wiring): only the person adds one, in settings.
const VIEW = {
  id: 'local-0123456789ab',
  name: 'Files',
  command: 'npx',
  args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\Users\\me\\Documents'],
  cwd: null,
  envNames: [{ name: 'GITHUB_TOKEN', saved: false }],
  commandLine: 'npx -y @modelcontextprotocol/server-filesystem C:\\Users\\me\\Documents',
  enabled: true,
  status: 'needs_keys',
  problem: null,
  toolCount: null,
  addedAt: '2026-12-12T10:00:00.000Z',
};

describe('local MCP server IPC', () => {
  it('lists every channel', () => {
    for (const channel of [
      'localMcp.list',
      'localMcp.preview',
      'localMcp.add',
      'localMcp.setEnabled',
      'localMcp.remove',
      'localMcp.pasteEnv',
      'localMcp.check',
    ]) {
      expect(IPC_CHANNELS).toContain(channel);
    }
  });

  it('a preview takes a name, a command, its arguments, variable names and a folder, never a value', () => {
    const ok = { name: 'Files', command: 'npx', args: ['-y', 'pkg'], envNames: ['GITHUB_TOKEN'], cwd: null };
    expect(parseIpcRequest('localMcp.preview', ok).ok).toBe(true);
    expect(parseIpcRequest('localMcp.preview', { ...ok, cwd: 'C:\\work' }).ok).toBe(true);
    expect(parseIpcRequest('localMcp.preview', { ...ok, env: { GITHUB_TOKEN: 'x' } }).ok).toBe(false);
    expect(parseIpcRequest('localMcp.preview', { ...ok, envNames: ['GITHUB_TOKEN=abc'] }).ok).toBe(false);
    expect(parseIpcRequest('localMcp.preview', { ...ok, command: '' }).ok).toBe(false);
    expect(parseIpcRequest('localMcp.preview', { ...ok, name: '  ' }).ok).toBe(false);
    expect(parseIpcRequest('localMcp.preview', { ...ok, args: Array.from({ length: 65 }, () => 'a') }).ok).toBe(false);
  });

  it('adding takes only the id of a confirmed preview', () => {
    expect(parseIpcRequest('localMcp.add', { confirmId: '00000000-0000-4000-8000-000000000001' }).ok).toBe(true);
    expect(parseIpcRequest('localMcp.add', { confirmId: '00000000-0000-4000-8000-000000000001', command: 'evil' }).ok).toBe(false);
    expect(parseIpcRequest('localMcp.add', { name: 'x', command: 'y', args: [], envNames: [], cwd: null }).ok).toBe(false);
  });

  it('a pasted value comes from the clipboard in main: the request names the variable only', () => {
    expect(parseIpcRequest('localMcp.pasteEnv', { id: VIEW.id, name: 'GITHUB_TOKEN' }).ok).toBe(true);
    expect(parseIpcRequest('localMcp.pasteEnv', { id: VIEW.id, name: 'GITHUB_TOKEN', value: 'ghp_x' }).ok).toBe(false);
  });

  it('answers say whether each value is saved, never the value', () => {
    expect(localMcpResponseSchemas['localMcp.check'].safeParse(VIEW).success).toBe(true);
    expect(localMcpResponseSchemas['localMcp.check'].safeParse({ ...VIEW, env: { GITHUB_TOKEN: 'x' } }).success).toBe(false);
    expect(
      localMcpResponseSchemas['localMcp.check'].safeParse({ ...VIEW, envNames: [{ name: 'GITHUB_TOKEN', saved: true, value: 'x' }] }).success,
    ).toBe(false);
  });

  it('variable names are plain names', () => {
    expect(isLocalEnvName('GITHUB_TOKEN')).toBe(true);
    expect(isLocalEnvName('_x1')).toBe(true);
    for (const bad of ['', '1ABC', 'A-B', 'A B', 'A=B', 'X'.repeat(41)]) expect(isLocalEnvName(bad)).toBe(false);
  });

  it('shows the command line with each part quoted when it needs it', () => {
    expect(commandLineText('npx', ['-y', 'pkg'])).toBe('npx -y pkg');
    expect(commandLineText('C:\\Program Files\\node.exe', ['a b', '', 'say "hi"'])).toBe(
      '"C:\\Program Files\\node.exe" "a b" "" "say \\"hi\\""',
    );
  });
});
