/**
 * P7-B6: the person's terminal in a coding chat. A fake pty stands in for node-pty, so these run
 * without the native module (main's tests drive the real one).
 */
import { describe, expect, it, vi } from 'vitest';
import { TerminalManager, terminalEnv, type PtyProcess, type PtySpawn, type TerminalEvent } from '../../src/index.js';

class FakePty implements PtyProcess {
  static next = 100;
  readonly pid = FakePty.next++;
  readonly written: string[] = [];
  size: [number, number];
  killed = false;
  #data: ((d: string) => void) | null = null;
  #exit: ((e: { exitCode: number }) => void) | null = null;
  constructor(cols: number, rows: number, readonly exitOnKill = true) {
    this.size = [cols, rows];
  }
  onData(l: (d: string) => void) {
    this.#data = l;
  }
  onExit(l: (e: { exitCode: number }) => void) {
    this.#exit = l;
  }
  write(d: string) {
    this.written.push(d);
  }
  resize(c: number, r: number) {
    this.size = [c, r];
  }
  kill() {
    this.killed = true;
    if (this.exitOnKill) setTimeout(() => this.#exit?.({ exitCode: 1 }), 5);
  }
  print(d: string) {
    this.#data?.(d);
  }
  exit(code: number) {
    this.#exit?.({ exitCode: code });
  }
}

function setup(opts: { cwd?: string | undefined; exitOnKill?: boolean; loadPty?: () => PtySpawn | null; max?: number; bufferMax?: number } = {}) {
  const ptys: FakePty[] = [];
  const spawns: { file: string; cwd: string; env: Record<string, string> }[] = [];
  const spawnPty: PtySpawn = (file, _args, o) => {
    spawns.push({ file, cwd: o.cwd, env: o.env });
    const p = new FakePty(o.cols, o.rows, opts.exitOnKill ?? true);
    ptys.push(p);
    return p;
  };
  const events: TerminalEvent[] = [];
  const killTree = vi.fn();
  let n = 0;
  const cwd = 'cwd' in opts ? opts.cwd : '/copies/t1';
  const manager = new TerminalManager({
    loadPty: opts.loadPty ?? (() => spawnPty),
    cwdFor: (threadId) => (threadId === 't1' ? cwd : undefined),
    shell: { file: '/bin/bash', args: [] },
    env: { PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1', MAJARRA_FAKE_SCRIPT: 'x', NODE_OPTIONS: '--inspect' },
    killTree,
    readWaitMs: 20,
    newId: () => `term-${++n}`,
    onEvent: (e) => events.push(e),
    ...(opts.max !== undefined && { max: opts.max }),
    ...(opts.bufferMax !== undefined && { bufferMax: opts.bufferMax }),
  });
  return { manager, ptys, spawns, events, killTree };
}

describe('TerminalManager (P7-B6)', () => {
  it('spawns the shell in the chat worktree, without what Majarra was started with', () => {
    const { manager, spawns, events } = setup();
    const r = manager.open('t1', 80, 24);
    expect(r).toEqual({ terminal: { terminalId: 'term-1', shell: 'bash' }, problem: null });
    expect(spawns[0]?.cwd).toBe('/copies/t1');
    expect(spawns[0]?.env).toMatchObject({ PATH: '/usr/bin', TERM: 'xterm-256color' });
    expect(spawns[0]?.env).not.toHaveProperty('ELECTRON_RUN_AS_NODE');
    expect(spawns[0]?.env).not.toHaveProperty('MAJARRA_FAKE_SCRIPT');
    expect(spawns[0]?.env).not.toHaveProperty('NODE_OPTIONS');
    expect(events).toEqual([{ kind: 'opened', threadId: 't1', shell: 'bash' }]);
  });

  it('a chat without a worktree gets no terminal', () => {
    const { manager, spawns } = setup();
    expect(manager.open('t2', 80, 24)).toEqual({ terminal: null, problem: 'no_worktree' });
    expect(spawns).toHaveLength(0);
  });

  it('a missing native module says unavailable, never throws', () => {
    const { manager } = setup({
      loadPty: () => {
        throw new Error('no pty.node');
      },
    });
    expect(manager.open('t1', 80, 24)).toEqual({ terminal: null, problem: 'unavailable' });
  });

  it('stops at the limit of open terminals', () => {
    const { manager } = setup({ max: 1 });
    expect(manager.open('t1', 80, 24).problem).toBeNull();
    expect(manager.open('t1', 80, 24)).toEqual({ terminal: null, problem: 'limit' });
  });

  it('writes keys, resizes, and reads output in order from a cursor', async () => {
    const { manager, ptys } = setup();
    manager.open('t1', 80, 24);
    expect(manager.write('term-1', 'dir\r')).toBe(true);
    expect(ptys[0]?.written).toEqual(['dir\r']);
    expect(manager.resize('term-1', 120, 40)).toBe(true);
    expect(ptys[0]?.size).toEqual([120, 40]);
    ptys[0]?.print('hello ');
    ptys[0]?.print('world');
    const first = await manager.read('term-1', 0);
    expect(first).toMatchObject({ data: 'hello world', cursor: 11, ended: false, gone: false, skipped: false });
    const waiting = manager.read('term-1', 11);
    ptys[0]?.print('!');
    expect(await waiting).toMatchObject({ data: '!', cursor: 12 });
    expect(await manager.read('term-1', 12)).toMatchObject({ data: '', cursor: 12 });
  });

  it('keeps the newest output only and says some was skipped', async () => {
    const { manager, ptys } = setup({ bufferMax: 10 });
    manager.open('t1', 80, 24);
    ptys[0]?.print('0123456789abcdef');
    expect(await manager.read('term-1', 0)).toMatchObject({ data: '6789abcdef', cursor: 16, skipped: true });
  });

  it('reports the exit code once the shell ends', async () => {
    const { manager, ptys, events } = setup();
    manager.open('t1', 80, 24);
    ptys[0]?.print('bye');
    ptys[0]?.exit(3);
    expect(await manager.read('term-1', 0)).toMatchObject({ data: 'bye', ended: true, exitCode: 3 });
    expect(manager.write('term-1', 'x')).toBe(false);
    expect(events.at(-1)).toEqual({ kind: 'ended', threadId: 't1', exitCode: 3, killed: false });
  });

  it('kill ends the shell and its tree, and forgets it', async () => {
    const { manager, ptys, killTree } = setup();
    manager.open('t1', 80, 24);
    expect(manager.kill('term-1')).toBe(true);
    expect(killTree).toHaveBeenCalledWith(ptys[0]?.pid);
    expect(ptys[0]?.killed).toBe(true);
    expect(await manager.read('term-1', 0)).toMatchObject({ gone: true });
    expect(manager.kill('term-1')).toBe(false);
  });

  it('the kill switch ends every terminal within one second, even one that will not exit', async () => {
    const { manager, ptys, killTree } = setup({ exitOnKill: false });
    manager.open('t1', 80, 24);
    manager.open('t1', 80, 24);
    const started = Date.now();
    expect(await manager.killAll()).toBe(2);
    expect(Date.now() - started).toBeLessThan(1_100);
    expect(killTree).toHaveBeenCalledTimes(2);
    expect(ptys.every((p) => p.killed)).toBe(true);
    expect(manager.openCount).toBe(0);
  });

  it('the kill switch answers as soon as the shells ended', async () => {
    const { manager } = setup();
    manager.open('t1', 80, 24);
    const started = Date.now();
    await manager.killAll();
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("killThread ends only that chat's terminals and answers once they ended", async () => {
    const { manager, ptys } = setup();
    manager.open('t1', 80, 24);
    expect(await manager.killThread('t2')).toBe(0);
    expect(await manager.killThread('t1')).toBe(1);
    expect(ptys[0]?.killed).toBe(true);
    expect(manager.openCount).toBe(0);
  });

  it('terminalEnv drops Electron and Majarra settings', () => {
    expect(terminalEnv({ A: '1', ELECTRON_NO_ASAR: '1', MAJARRA_X: '1' })).toEqual({ A: '1', TERM: 'xterm-256color', COLORTERM: 'truecolor' });
  });
});

