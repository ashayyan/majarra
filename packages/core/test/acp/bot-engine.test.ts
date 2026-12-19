import { describe, expect, it } from 'vitest';
import { createAcpBotEngine, resolveAcpLaunch } from '../../src/engines/acp/bot-engine.js';
import { findAcpAgent } from '../../src/engines/acp/agents.js';

const found = findAcpAgent('github-copilot-cli');
if (!found) throw new Error('missing agent');
const copilot = found;
const deps = (platform: NodeJS.Platform, PATH: string, files: string[]) => ({
  platform,
  env: platform === 'win32' ? { Path: PATH, USERPROFILE: 'C:\\Users\\a' } : { PATH },
  homedir: platform === 'win32' ? 'C:\\Users\\a' : '/home/a',
  isFile: (f: string) => files.includes(f),
});

describe('ACP bot engines (D26)', () => {
  it('finds the installed Copilot CLI on PATH: the npm .cmd shim on Windows, the bin elsewhere', () => {
    expect(resolveAcpLaunch(copilot, deps('win32', 'C:\\Windows;C:\\Users\\a\\AppData\\Roaming\\npm', ['C:\\Users\\a\\AppData\\Roaming\\npm\\copilot.cmd']))).toEqual({
      command: 'C:\\Users\\a\\AppData\\Roaming\\npm\\copilot.cmd',
      args: ['--acp'],
      via: 'installed',
    });
    expect(resolveAcpLaunch(copilot, deps('linux', '/usr/bin:/opt/n/bin', ['/opt/n/bin/copilot']))?.command).toBe('/opt/n/bin/copilot');
    expect(resolveAcpLaunch(copilot, deps('win32', 'C:\\Windows;C:\\Tools', ['C:\\Tools\\copilot.exe']))?.command).toBe('C:\\Tools\\copilot.exe');
  });

  it('never picks the npx download on its own', () => {
    expect(resolveAcpLaunch(copilot, deps('win32', 'C:\\node', ['C:\\node\\npx.cmd']))).toBeNull();
  });

  it('builds the Copilot engine with id copilot, with the bare command when the CLI is not installed yet', () => {
    const engine = createAcpBotEngine('copilot', { resolveDeps: deps('linux', '/usr/bin', []), cwd: '/tmp' });
    expect(engine.id).toBe('copilot');
  });

  it('refuses an engine that is not an enabled ACP engine', () => {
    expect(() => createAcpBotEngine('claude', { resolveDeps: deps('linux', '', []) })).toThrow();
    expect(() => createAcpBotEngine('gemini', { resolveDeps: deps('linux', '', []) })).toThrow();
    expect(() => createAcpBotEngine('qwen', { resolveDeps: deps('linux', '', []) })).toThrow();
  });

  it('builds the subscription engines (owner, 2026-12-19): Antigravity, Grok Build and Cursor', () => {
    expect(createAcpBotEngine('antigravity', { resolveDeps: deps('linux', '/usr/bin', []), cwd: '/tmp' }).id).toBe('antigravity');
    expect(createAcpBotEngine('grok', { resolveDeps: deps('linux', '/usr/bin', []), cwd: '/tmp' }).id).toBe('grok');
    expect(createAcpBotEngine('cursor', { resolveDeps: deps('linux', '/usr/bin', []), cwd: '/tmp' }).id).toBe('cursor');
  });
});
