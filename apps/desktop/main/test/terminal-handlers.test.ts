/**
 * P7-B6: main's side of the coding chat's terminal: terminal.* over the IPC router, run.stopAll
 * ending every terminal within one second, and (where node-pty loads) a real shell.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TerminalManager, type PtyProcess, type PtySpawn } from '@majarra/core';
import { terminalResponseSchemas } from '@majarra/shared';
import { createDefaultHandlers, NotImplementedError } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';
import { loadNodePty, terminalBase } from '../src/terminals.js';

function fakeSpawn(stuck = false): { spawn: PtySpawn; killed: () => number } {
  let killed = 0;
  const spawn: PtySpawn = () => {
    let exit: ((e: { exitCode: number }) => void) | undefined;
    let data: ((d: string) => void) | undefined;
    const p: PtyProcess = {
      pid: 4242,
      onData: (l) => {
        data = l;
      },
      onExit: (l) => {
        exit = l;
      },
      write: (d) => data?.(`echo:${d}`),
      resize: () => undefined,
      kill: () => {
        killed += 1;
        if (!stuck) setTimeout(() => exit?.({ exitCode: 1 }), 5);
      },
    };
    return p;
  };
  return { spawn, killed: () => killed };
}

function setup(stuck = false) {
  const fake = fakeSpawn(stuck);
  const terminals = new TerminalManager({
    loadPty: () => fake.spawn,
    cwdFor: (threadId) => (threadId === 'code' ? '/copies/code' : undefined),
    killTree: () => undefined,
    readWaitMs: 10,
  });
  const handlers = createDefaultHandlers({ appVersion: '0.0.0', terminals });
  return { terminals, fake, dispatch: createIpcDispatcher(handlers) };
}

describe('terminal handlers (P7-B6)', () => {
  it('answer NOT_IMPLEMENTED without the service', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['terminal.open']({ threadId: 't', cols: 80, rows: 24 })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('opens only in a chat with a worktree, then writes, reads, resizes and kills', async () => {
    const { dispatch } = setup();
    expect(await dispatch('terminal.open', { threadId: 'plain', cols: 80, rows: 24 })).toEqual({
      ok: true,
      data: { terminal: null, problem: 'no_worktree' },
    });
    const opened = await dispatch('terminal.open', { threadId: 'code', cols: 80, rows: 24 });
    expect(opened.ok).toBe(true);
    const data = (opened as { data: unknown }).data;
    expect(terminalResponseSchemas['terminal.open'].safeParse(data).success).toBe(true);
    const terminalId = (data as { terminal: { terminalId: string } }).terminal.terminalId;
    expect(await dispatch('terminal.write', { terminalId, data: 'ls' })).toEqual({ ok: true, data: { written: true } });
    const read = await dispatch('terminal.read', { terminalId, cursor: 0 });
    expect(read).toMatchObject({ ok: true, data: { data: 'echo:ls', cursor: 7, gone: false } });
    expect(terminalResponseSchemas['terminal.read'].safeParse((read as { data: unknown }).data).success).toBe(true);
    expect(await dispatch('terminal.resize', { terminalId, cols: 100, rows: 30 })).toEqual({ ok: true, data: { resized: true } });
    expect(await dispatch('terminal.kill', { terminalId })).toEqual({ ok: true, data: { killed: true } });
    expect(await dispatch('terminal.read', { terminalId, cursor: 7 })).toMatchObject({ ok: true, data: { gone: true } });
  });

  it('refuses a folder or a program from the window', async () => {
    const { dispatch } = setup();
    const r = await dispatch('terminal.open', { threadId: 'code', cols: 80, rows: 24, cwd: '/' });
    expect(r.ok).toBe(false);
  });

  it('run.stopAll ends every terminal within one second, even a stuck one', async () => {
    const { dispatch, terminals, fake } = setup(true);
    await dispatch('terminal.open', { threadId: 'code', cols: 80, rows: 24 });
    await dispatch('terminal.open', { threadId: 'code', cols: 80, rows: 24 });
    const started = Date.now();
    expect(await dispatch('run.stopAll', {})).toEqual({ ok: true, data: { stopped: 0 } });
    expect(Date.now() - started).toBeLessThan(1_100);
    expect(fake.killed()).toBe(2);
    expect(terminals.openCount).toBe(0);
  });
});

describe('node-pty (P7-B6, real shell where it loads)', () => {
  const spawn = loadNodePty(terminalBase(false, '', path.resolve(import.meta.dirname, '..')), () => undefined);
  let dir = '';
  afterEach(() => {
    // Windows can hold the folder for a moment after the shell ends; a leftover temp folder is harmless.
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {
        // left for the OS to clean
      }
    }
  });

  it.skipIf(spawn === null)('runs a shell in the worktree and the kill switch ends it within one second', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'majarra-term-'));
    const terminals = new TerminalManager({ loadPty: () => spawn, cwdFor: () => dir, readWaitMs: 200 });
    const opened = terminals.open('code', 80, 24);
    expect(opened.problem).toBeNull();
    const id = opened.terminal?.terminalId ?? '';
    terminals.write(id, 'echo majarra-pty-ok\r');
    let out = '';
    let cursor = 0;
    // ConPTY can drop keys typed before the shell is ready, so type the line again every few seconds.
    for (let i = 0; i < 100 && !out.includes('majarra-pty-ok'); i++) {
      if (i > 0 && i % 15 === 0) terminals.write(id, 'echo majarra-pty-ok\r');
      const r = await terminals.read(id, cursor);
      out += r.data;
      cursor = r.cursor;
    }
    expect(out).toContain('majarra-pty-ok');
    const started = Date.now();
    expect(await terminals.killAll()).toBe(1);
    expect(Date.now() - started).toBeLessThan(1_100);
  }, 40_000);
});
