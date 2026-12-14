import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES, TERMINAL_CHANNELS, TERMINAL_INPUT_MAX, ipcRequestSchemas, terminalResponseSchemas } from '../src/index.js';

describe('terminal IPC (P7-B6)', () => {
  it('every terminal channel is a known IPC channel', () => {
    for (const c of TERMINAL_CHANNELS) expect(IPC_CHANNEL_NAMES).toContain(c);
  });

  it('open names a chat and a size, never a folder or a program', () => {
    const open = ipcRequestSchemas['terminal.open'];
    expect(open.safeParse({ threadId: 't1', cols: 80, rows: 24 }).success).toBe(true);
    expect(open.safeParse({ threadId: 't1', cols: 80, rows: 24, cwd: '/tmp' }).success).toBe(false);
    expect(open.safeParse({ threadId: 't1', cols: 80, rows: 24, shell: 'cmd.exe' }).success).toBe(false);
    expect(open.safeParse({ threadId: 't1', cols: 5, rows: 24 }).success).toBe(false);
    expect(open.safeParse({ threadId: 't1', cols: 80.5, rows: 24 }).success).toBe(false);
  });

  it('a write carries at most one paste', () => {
    const write = ipcRequestSchemas['terminal.write'];
    expect(write.safeParse({ terminalId: 'x', data: 'dir\r' }).success).toBe(true);
    expect(write.safeParse({ terminalId: 'x', data: '' }).success).toBe(false);
    expect(write.safeParse({ terminalId: 'x', data: 'a'.repeat(TERMINAL_INPUT_MAX + 1) }).success).toBe(false);
  });

  it('a read answer says what happened to the shell', () => {
    const read = terminalResponseSchemas['terminal.read'];
    expect(read.safeParse({ data: 'hi', cursor: 2, skipped: false, ended: false, exitCode: null, gone: false }).success).toBe(true);
    expect(read.safeParse({ data: '', cursor: 2, skipped: false, ended: true, exitCode: 0, gone: false }).success).toBe(true);
    expect(read.safeParse({ data: '', cursor: -1, skipped: false, ended: false, exitCode: null, gone: false }).success).toBe(false);
    const open = terminalResponseSchemas['terminal.open'];
    expect(open.safeParse({ terminal: null, problem: 'no_worktree' }).success).toBe(true);
    expect(open.safeParse({ terminal: { terminalId: 'x', shell: 'bash' }, problem: null }).success).toBe(true);
  });
});
