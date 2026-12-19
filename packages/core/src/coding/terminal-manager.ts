import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { TERMINAL_READ_MAX, TERMINALS_MAX, type TerminalOpenProblem, type TerminalReadResponse, type TerminalView } from '@majarra/shared';

/**
 * P7-B6: the person's own terminal in a coding chat (ROADMAP: built-in terminal, node-pty). Only
 * a chat with its own git worktree gets one, and its shell starts in that copy. No bot is offered
 * it as a tool: what runs there is what the person types. Output is kept per terminal (the newest
 * part only) and read from a cursor. killAll (the kill switch, quit) ends every shell and what it
 * started, and answers once they ended or after one second, whichever comes first.
 */

/** The part of a node-pty IPty the manager uses, so tests can pass a fake. */
export interface PtyProcess {
  readonly pid: number;
  onData(listener: (data: string) => void): unknown;
  onExit(listener: (event: { exitCode: number; signal?: number | undefined }) => void): unknown;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}

export interface PtySpawnOptions {
  readonly name: string;
  readonly cols: number;
  readonly rows: number;
  readonly cwd: string;
  readonly env: Record<string, string>;
}

export type PtySpawn = (file: string, args: readonly string[], options: PtySpawnOptions) => PtyProcess;

export interface TerminalShell {
  readonly file: string;
  readonly args: readonly string[];
}

/** Output kept per terminal; older output is dropped and the next read says so. */
export const TERMINAL_BUFFER_MAX = 256_000;
/** How long killAll waits for the shells to end. */
export const TERMINAL_KILL_WAIT_MS = 1_000;
/** How long a read with nothing new waits for output before it answers empty. */
export const TERMINAL_READ_WAIT_MS = 400;

export interface TerminalManagerOptions {
  /** node-pty's spawn, loaded on first use; null (or a throw) when the native module is missing. */
  readonly loadPty: () => PtySpawn | null;
  /** The chat's worktree folder, or undefined when it has none. */
  readonly cwdFor: (threadId: string) => string | undefined;
  readonly shell?: TerminalShell;
  /**
   * Machines (2026-12-19): the chat's shell on its machine (wsl.exe, ssh, docker exec), started in
   * `cwd`; undefined for this PC's own shell.
   */
  readonly shellFor?: (threadId: string, cwd: string) => TerminalShell | undefined;
  readonly env?: NodeJS.ProcessEnv;
  readonly max?: number;
  readonly bufferMax?: number;
  readonly killWaitMs?: number;
  readonly readWaitMs?: number;
  /** Ends the process tree under pid (taskkill /T on Windows, the process group elsewhere). */
  readonly killTree?: (pid: number) => void;
  readonly newId?: () => string;
  /** Opened and ended, with the program name only: never what was typed or printed. */
  readonly onEvent?: (event: TerminalEvent) => void;
}

export type TerminalEvent =
  | { readonly kind: 'opened'; readonly threadId: string; readonly shell: string }
  | { readonly kind: 'ended'; readonly threadId: string; readonly exitCode: number | null; readonly killed: boolean };

export type TerminalOpenResult = { terminal: TerminalView; problem: null } | { terminal: null; problem: TerminalOpenProblem };

interface Session {
  readonly id: string;
  readonly threadId: string;
  readonly pty: PtyProcess;
  /** Absolute offset of text[0] in everything the shell printed. */
  start: number;
  text: string;
  ended: boolean;
  exitCode: number | null;
  killed: boolean;
  readonly waiters: Set<() => void>;
  readonly exited: Promise<void>;
}

/** The person's shell: PowerShell on Windows, their login shell elsewhere. */
export function defaultTerminalShell(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): TerminalShell {
  if (platform === 'win32') return { file: 'powershell.exe', args: ['-NoLogo'] };
  const shell = env['SHELL'];
  return { file: shell && path.isAbsolute(shell) ? shell : '/bin/bash', args: [] };
}

/** What Majarra itself was started with stays out of the person's shell. */
const DROPPED_ENV = /^(ELECTRON_|MAJARRA_|NODE_OPTIONS$|VSCODE_)/;

export function terminalEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !DROPPED_ENV.test(k)) out[k] = v;
  out['TERM'] = 'xterm-256color';
  out['COLORTERM'] = 'truecolor';
  return out;
}

export function killPidTree(pid: number): void {
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => undefined);
    return;
  }
  // A pty's shell leads its own session and process group.
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

export class TerminalManager {
  readonly #o: TerminalManagerOptions;
  readonly #sessions = new Map<string, Session>();
  #spawn: PtySpawn | null | undefined;

  constructor(options: TerminalManagerOptions) {
    this.#o = options;
  }

  #pty(): PtySpawn | null {
    if (this.#spawn === undefined) {
      try {
        this.#spawn = this.#o.loadPty();
      } catch {
        this.#spawn = null;
      }
    }
    return this.#spawn;
  }

  get openCount(): number {
    return this.#sessions.size;
  }

  open(threadId: string, cols: number, rows: number): TerminalOpenResult {
    const cwd = this.#o.cwdFor(threadId);
    if (cwd === undefined) return { terminal: null, problem: 'no_worktree' };
    if (this.#sessions.size >= (this.#o.max ?? TERMINALS_MAX)) return { terminal: null, problem: 'limit' };
    const spawnPty = this.#pty();
    if (!spawnPty) return { terminal: null, problem: 'unavailable' };
    let there: TerminalShell | undefined;
    try {
      there = this.#o.shellFor?.(threadId, cwd);
    } catch {
      return { terminal: null, problem: 'failed' };
    }
    const shell = there ?? this.#o.shell ?? defaultTerminalShell();
    let pty: PtyProcess;
    try {
      pty = spawnPty(shell.file, shell.args, { name: 'xterm-256color', cols, rows, cwd, env: terminalEnv(this.#o.env) });
    } catch {
      return { terminal: null, problem: 'failed' };
    }
    const id = (this.#o.newId ?? randomUUID)();
    let markExited: () => void = () => undefined;
    const exited = new Promise<void>((resolve) => {
      markExited = resolve;
    });
    const session: Session = { id, threadId, pty, start: 0, text: '', ended: false, exitCode: null, killed: false, waiters: new Set(), exited };
    this.#sessions.set(id, session);
    pty.onData((data) => {
      session.text += data;
      const max = this.#o.bufferMax ?? TERMINAL_BUFFER_MAX;
      if (session.text.length > max) {
        const cut = session.text.length - max;
        session.text = session.text.slice(cut);
        session.start += cut;
      }
      this.#wake(session);
    });
    pty.onExit(({ exitCode }) => {
      if (session.ended) return;
      session.ended = true;
      session.exitCode = session.killed ? null : exitCode;
      this.#o.onEvent?.({ kind: 'ended', threadId, exitCode: session.exitCode, killed: session.killed });
      markExited();
      this.#wake(session);
    });
    const name = path.basename(shell.file);
    this.#o.onEvent?.({ kind: 'opened', threadId, shell: name });
    return { terminal: { terminalId: id, shell: name }, problem: null };
  }

  #wake(session: Session): void {
    for (const w of [...session.waiters]) w();
  }

  write(terminalId: string, data: string): boolean {
    const s = this.#sessions.get(terminalId);
    if (!s || s.ended) return false;
    try {
      s.pty.write(data);
      return true;
    } catch {
      return false;
    }
  }

  resize(terminalId: string, cols: number, rows: number): boolean {
    const s = this.#sessions.get(terminalId);
    if (!s || s.ended) return false;
    try {
      s.pty.resize(cols, rows);
      return true;
    } catch {
      return false;
    }
  }

  async read(terminalId: string, cursor: number): Promise<TerminalReadResponse> {
    const s = this.#sessions.get(terminalId);
    if (!s) return { data: '', cursor, skipped: false, ended: true, exitCode: null, gone: true };
    if (cursor >= s.start + s.text.length && !s.ended) await this.#waitForOutput(s, this.#o.readWaitMs ?? TERMINAL_READ_WAIT_MS);
    const end = s.start + s.text.length;
    const from = Math.min(Math.max(cursor, s.start), end);
    const data = s.text.slice(from - s.start, from - s.start + TERMINAL_READ_MAX);
    const next = from + data.length;
    return { data, cursor: next, skipped: cursor < s.start, ended: s.ended && next >= end, exitCode: s.exitCode, gone: false };
  }

  #waitForOutput(s: Session, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        s.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      s.waiters.add(done);
    });
  }

  /** Ends one terminal and what it started, and forgets it. */
  kill(terminalId: string): boolean {
    const s = this.#sessions.get(terminalId);
    if (!s) return false;
    this.#end(s);
    this.#sessions.delete(terminalId);
    return true;
  }

  #end(s: Session): void {
    if (!s.ended) {
      s.killed = true;
      try {
        (this.#o.killTree ?? killPidTree)(s.pty.pid);
      } catch {
        // pty.kill below still ends the shell.
      }
      try {
        s.pty.kill();
      } catch {
        // Already gone.
      }
    }
    this.#wake(s);
  }

  /** The kill switch and quit: every terminal ends; answers within killWaitMs (one second). */
  async killAll(): Promise<number> {
    const all = [...this.#sessions.values()];
    this.#sessions.clear();
    for (const s of all) this.#end(s);
    await this.#ended(all);
    return all.length;
  }

  /**
   * Before a chat's worktree is deleted: its terminals end first, so no shell still holds the
   * folder (Windows will not delete a process's working folder). Answers within killWaitMs.
   */
  async killThread(threadId: string): Promise<number> {
    const mine = [...this.#sessions.values()].filter((s) => s.threadId === threadId);
    for (const s of mine) this.kill(s.id);
    await this.#ended(mine);
    return mine.length;
  }

  async #ended(sessions: readonly Session[]): Promise<void> {
    const live = sessions.filter((s) => !s.ended);
    if (live.length === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.#o.killWaitMs ?? TERMINAL_KILL_WAIT_MS);
    });
    await Promise.race([Promise.all(live.map((s) => s.exited)), deadline]);
    clearTimeout(timer);
  }
}
