import { describe, expect, it } from 'vitest';
import {
  ACP_AGENTS,
  AcpAgentNotAllowedError,
  AcpAgentRegistry,
  acpLaunchCandidates,
  findAcpAgent,
  type AcpAgentSpec,
} from '../../src/engines/acp/agents.js';
import { spawnSpecFor } from '../../src/engines/acp/spawn-spec.js';

const checked = (spec: AcpAgentSpec): AcpAgentSpec => ({ ...spec, termsChecked: true });

describe('ACP agent registry', () => {
  it('lists the agents with unique ids, each with a docs link and a launch for every OS', () => {
    const ids = ACP_AGENTS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ['github-copilot-cli', 'gemini', 'antigravity', 'grok-build', 'cursor', 'devin', 'opencode', 'qwen-code', 'kimi', 'goose', 'claude-agent-acp']) {
      expect(ids).toContain(id);
    }
    // Codex is driven natively through its app-server (P3-B1), never through ACP.
    expect(ids.some((id) => id.includes('codex'))).toBe(false);
    for (const agent of ACP_AGENTS) {
      expect(agent.docsUrl).toMatch(/^https:\/\//);
      for (const os of ['win32', 'darwin', 'linux'] as const) {
        expect(agent.launch[os].length, `${agent.id} on ${os}`).toBeGreaterThan(0);
      }
    }
  });

  it('has only agents with a dated terms row checked (D24): Copilot, Antigravity, Grok Build, Cursor and OpenCode so far', () => {
    expect(ACP_AGENTS.filter((a) => a.termsChecked).map((a) => a.id)).toEqual(['github-copilot-cli', 'antigravity', 'grok-build', 'cursor', 'opencode']);
    for (const a of ACP_AGENTS) expect(a.termsCheckedOn === null, a.id).toBe(!a.termsChecked);
  });

  it('carries the policy fields P3-B9 enforces: no agent may run unattended yet; Antigravity is Gemini-only', () => {
    for (const a of ACP_AGENTS) {
      expect(a.allowUnattended, a.id).toBe(false);
    }
    expect(findAcpAgent('antigravity')?.allowedModels).toEqual(['gemini-*']);
    expect(findAcpAgent('github-copilot-cli')?.allowedModels).toBeNull();
  });

  it('uses the launch commands from the ACP registry', () => {
    const linux = (id: string): unknown => findAcpAgent(id)?.launch.linux[0];
    expect(linux('github-copilot-cli')).toMatchObject({ command: 'copilot', args: ['--acp'] });
    expect(linux('antigravity')).toMatchObject({ command: 'agy', args: ['acp'] });
    expect(linux('grok-build')).toMatchObject({ command: 'grok', args: ['agent', 'stdio'] });
    expect(linux('cursor')).toMatchObject({ args: ['acp'] });
    expect(linux('devin')).toMatchObject({ command: 'devin', args: ['acp'] });
    expect(linux('opencode')).toMatchObject({ command: 'opencode', args: ['acp'] });
  });

  it('enables nothing by default', () => {
    const registry = new AcpAgentRegistry();
    expect(registry.enabledIds()).toEqual([]);
    for (const a of ACP_AGENTS) expect(registry.isEnabled(a.id)).toBe(false);
  });

  it('refuses to enable an agent whose terms are not checked', () => {
    const registry = new AcpAgentRegistry();
    expect(() => registry.enable('gemini')).toThrow(AcpAgentNotAllowedError);
    try {
      registry.enable('gemini');
    } catch (error) {
      expect(error).toMatchObject({ code: 'TERMS_NOT_CHECKED' });
    }
    expect(registry.isEnabled('gemini')).toBe(false);
  });

  it('refuses an unknown agent', () => {
    expect(() => new AcpAgentRegistry().enable('nope')).toThrow(expect.objectContaining({ code: 'UNKNOWN_AGENT' }));
  });

  it('enables an agent once its terms are checked, and disables it again', () => {
    const gemini = findAcpAgent('gemini');
    if (!gemini) throw new Error('missing');
    const registry = new AcpAgentRegistry([checked(gemini)]);
    registry.enable('gemini');
    expect(registry.enabledIds()).toEqual(['gemini']);
    registry.disable('gemini');
    expect(registry.isEnabled('gemini')).toBe(false);
  });

  it('gives a launch only for an enabled agent', () => {
    const gemini = findAcpAgent('gemini');
    if (!gemini) throw new Error('missing');
    expect(() => new AcpAgentRegistry().launchFor('gemini', 'win32')).toThrow(AcpAgentNotAllowedError);
    const registry = new AcpAgentRegistry([checked(gemini)]);
    registry.enable('gemini');
    expect(registry.launchFor('gemini', 'win32')[0]).toMatchObject({ command: 'gemini.cmd', args: ['--acp'] });
  });

  it('on Windows tries the installed .cmd shim first, then a pinned npx fallback', () => {
    const gemini = findAcpAgent('gemini');
    if (!gemini) throw new Error('missing');
    const win = acpLaunchCandidates(gemini, 'win32');
    expect(win[0]).toMatchObject({ command: 'gemini.cmd', args: ['--acp'], via: 'installed' });
    expect(win.at(-1)).toMatchObject({ command: 'npx.cmd', via: 'npx' });
    expect(win.at(-1)?.args).toEqual(['--yes', '@google/gemini-cli@0.73.0', '--acp']);
    expect(acpLaunchCandidates(gemini, 'linux')[0]).toMatchObject({ command: 'gemini', args: ['--acp'] });
  });
});

describe('spawnSpecFor', () => {
  it('runs a plain executable directly, without a shell', () => {
    expect(spawnSpecFor({ command: '/usr/bin/goose', args: ['acp'] }, 'linux')).toEqual({
      file: '/usr/bin/goose',
      args: ['acp'],
      windowsVerbatimArguments: false,
    });
    expect(spawnSpecFor({ command: 'C:\\Tools\\goose.exe', args: ['acp'] }, 'win32')).toMatchObject({
      file: 'C:\\Tools\\goose.exe',
      windowsVerbatimArguments: false,
    });
  });

  it('runs a Windows .cmd shim through cmd.exe with quoted, verbatim arguments', () => {
    expect(spawnSpecFor({ command: 'C:\\Users\\A B\\AppData\\Roaming\\npm\\gemini.cmd', args: ['--acp'] }, 'win32')).toEqual({
      file: 'cmd.exe',
      args: ['/d', '/s', '/c', '""C:\\Users\\A B\\AppData\\Roaming\\npm\\gemini.cmd" "--acp""'],
      windowsVerbatimArguments: true,
    });
  });

  it('refuses a shim launch whose command or arguments carry cmd.exe metacharacters', () => {
    for (const bad of ['a&b', 'x|y', '%PATH%', 'q"uote', 'a^b', 'a<b', 'a>b', '!x!', 'new\nline']) {
      expect(() => spawnSpecFor({ command: 'gemini.cmd', args: [bad] }, 'win32')).toThrow(/unsafe/i);
    }
    expect(() => spawnSpecFor({ command: 'C:\\a&b\\gemini.cmd', args: [] }, 'win32')).toThrow(/unsafe/i);
  });
});
