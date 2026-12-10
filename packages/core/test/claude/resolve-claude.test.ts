import { describe, expect, it } from 'vitest';
import { resolveClaudeCommand, type ResolveClaudeDeps } from '../../src/engines/claude/resolve-claude.js';

const NPM_SHIM = (target: string): string =>
  [
    '@ECHO off',
    'GOTO start',
    ':find_dp0',
    'SET dp0=%~dp0',
    'EXIT /b',
    ':start',
    'SETLOCAL',
    'CALL :find_dp0',
    '',
    'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"',
    ') ELSE (',
    '  SET "_prog=node"',
    '  SET PATHEXT=%PATHEXT:;.JS;=;%',
    ')',
    '',
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*`,
  ].join('\r\n');

const NPM_EXE_SHIM = (target: string): string =>
  ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', `"%dp0%\\${target}"   %*`].join('\r\n');

function win(files: Record<string, string>, env: Record<string, string>): ResolveClaudeDeps {
  const lower = new Map(Object.entries(files).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    platform: 'win32',
    env,
    homedir: 'C:\\Users\\Huda',
    isFile: (p) => lower.has(p.toLowerCase()),
    readText: (p) => lower.get(p.toLowerCase()) ?? null,
  };
}

function posix(files: Record<string, string>, env: Record<string, string>): ResolveClaudeDeps {
  return {
    platform: 'linux',
    env,
    homedir: '/home/huda',
    isFile: (p) => Object.hasOwn(files, p),
    readText: (p) => files[p] ?? null,
  };
}

const NPM = 'C:\\Users\\Huda\\AppData\\Roaming\\npm';

describe('resolveClaudeCommand on Windows', () => {
  it('uses claude.exe found on PATH', () => {
    const deps = win({ 'C:\\tools\\claude.exe': '' }, { PATH: 'C:\\Windows;C:\\tools' });
    expect(resolveClaudeCommand(deps)).toEqual({ command: 'C:\\tools\\claude.exe', prefixArgs: [] });
  });

  it('follows the npm claude.cmd shim to the native claude.exe it launches', () => {
    const exe = `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
    const deps = win(
      { [`${NPM}\\claude.cmd`]: NPM_EXE_SHIM('node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe'), [exe]: '' },
      { Path: `C:\\Windows;${NPM}` },
    );
    expect(resolveClaudeCommand(deps)).toEqual({ command: exe, prefixArgs: [] });
  });

  it('runs a cli.js shim with the node.exe next to it', () => {
    const cli = `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`;
    const deps = win(
      {
        [`${NPM}\\claude.cmd`]: NPM_SHIM('node_modules\\@anthropic-ai\\claude-code\\cli.js'),
        [`${NPM}\\node.exe`]: '',
        [cli]: '',
      },
      { PATH: NPM },
    );
    expect(resolveClaudeCommand(deps)).toEqual({ command: `${NPM}\\node.exe`, prefixArgs: [cli] });
  });

  it('runs a cli.js shim with node.exe from PATH when none sits next to it', () => {
    const cli = `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`;
    const deps = win(
      {
        [`${NPM}\\claude.cmd`]: NPM_SHIM('node_modules\\@anthropic-ai\\claude-code\\cli.js'),
        'C:\\Program Files\\nodejs\\node.exe': '',
        [cli]: '',
      },
      { PATH: `${NPM};"C:\\Program Files\\nodejs"` },
    );
    expect(resolveClaudeCommand(deps)).toEqual({ command: 'C:\\Program Files\\nodejs\\node.exe', prefixArgs: [cli] });
  });

  it('skips a shim whose target is gone and keeps looking', () => {
    const deps = win(
      { [`${NPM}\\claude.cmd`]: NPM_EXE_SHIM('node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe') },
      { PATH: NPM },
    );
    expect(resolveClaudeCommand(deps)).toBeNull();
  });

  it('finds the native installer in %USERPROFILE%\\.local\\bin when PATH misses it', () => {
    const exe = 'C:\\Users\\Huda\\.local\\bin\\claude.exe';
    const deps = win({ [exe]: '' }, { PATH: 'C:\\Windows', USERPROFILE: 'C:\\Users\\Huda' });
    expect(resolveClaudeCommand(deps)).toEqual({ command: exe, prefixArgs: [] });
  });

  it('prefers the first PATH entry', () => {
    const deps = win({ 'C:\\a\\claude.exe': '', 'C:\\b\\claude.exe': '' }, { PATH: 'C:\\a;C:\\b' });
    expect(resolveClaudeCommand(deps)?.command).toBe('C:\\a\\claude.exe');
  });

  it('returns null when nothing is installed', () => {
    expect(resolveClaudeCommand(win({}, { PATH: 'C:\\Windows' }))).toBeNull();
  });
});

describe('resolveClaudeCommand on POSIX', () => {
  it('uses claude from PATH', () => {
    const deps = posix({ '/usr/local/bin/claude': '' }, { PATH: '/usr/bin:/usr/local/bin' });
    expect(resolveClaudeCommand(deps)).toEqual({ command: '/usr/local/bin/claude', prefixArgs: [] });
  });

  it('falls back to ~/.local/bin/claude', () => {
    const deps = posix({ '/home/huda/.local/bin/claude': '' }, { PATH: '/usr/bin' });
    expect(resolveClaudeCommand(deps)).toEqual({ command: '/home/huda/.local/bin/claude', prefixArgs: [] });
  });

  it('returns null when nothing is installed', () => {
    expect(resolveClaudeCommand(posix({}, { PATH: '/usr/bin' }))).toBeNull();
  });
});
