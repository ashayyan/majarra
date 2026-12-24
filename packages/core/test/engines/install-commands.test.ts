import { INSTALL_TOOL_IDS, modelToolsResponseSchemas } from '@majarra/shared';
import { describe, expect, it } from 'vitest';
import { INSTALL_COMMANDS, installLines, installShell, sameInstallLine } from '../../src/index.js';

describe('the lines that install a vendor tool', () => {
  it('a line that differs from the table is refused', () => {
    const line = INSTALL_COMMANDS.claude.win32 ?? '';
    expect(sameInstallLine('claude', 'install', line)).toBe(line);
    for (const shown of [`${line} `, line.toUpperCase(), line.replace('claude.ai', 'claude.example'), '', INSTALL_COMMANDS.codex.win32 ?? '', INSTALL_COMMANDS.claude.update ?? '']) {
      expect(sameInstallLine('claude', 'install', shown)).toBeNull();
    }
    expect(sameInstallLine('claude', 'update', 'claude update')).toBe('claude update');
  });

  it('an unknown id is refused', () => {
    for (const id of ['', 'nope', 'toString', '__proto__', 'constructor']) {
      expect(sameInstallLine(id, 'install', 'x')).toBeNull();
      expect(installLines(id)).toBeNull();
    }
  });

  it('an unchecked row has no button data', () => {
    const unchecked = INSTALL_TOOL_IDS.filter((id) => INSTALL_COMMANDS[id].checkedOn === null);
    expect(unchecked).toEqual(['cursor', 'opencode', 'devin']);
    for (const id of unchecked) {
      expect(installLines(id)).toEqual({ line: null, updateLine: null, needs: null, page: INSTALL_COMMANDS[id].page });
      for (const action of ['install', 'update'] as const) expect(sameInstallLine(id, action, INSTALL_COMMANDS[id].win32 ?? 'null')).toBeNull();
    }
  });

  it('no line holds a double quote, percent, caret or ampersand that cmd would read', () => {
    for (const row of Object.values(INSTALL_COMMANDS)) {
      for (const line of [row.win32, row.update]) expect(line ?? '').not.toMatch(/["%^&<>\r\n]/);
    }
  });

  it('a line with a pipe is for PowerShell, the rest for cmd, where npm needs no script permission', () => {
    expect(installShell(INSTALL_COMMANDS.claude.win32 ?? '')).toBe('powershell');
    expect(installShell(INSTALL_COMMANDS.codex.win32 ?? '')).toBe('cmd');
    expect(installShell(INSTALL_COMMANDS.copilot.win32 ?? '')).toBe('cmd');
  });

  it('a row says what it needs, and fits what the window is sent', () => {
    for (const id of INSTALL_TOOL_IDS) {
      const row = INSTALL_COMMANDS[id];
      expect(row.needs).toBe(row.win32?.startsWith('npm ') ? 'node' : row.win32?.startsWith('winget ') ? 'winget' : null);
      if (row.checkedOn !== null) expect(row.checkedOn).toMatch(/^\d{4}-\d\d-\d\d$/);
      const tools = [{ id, name: id, state: 'missing', ...installLines(id) }];
      expect(modelToolsResponseSchemas['toolInstall.list'].safeParse({ tools }).success).toBe(true);
    }
  });
});
