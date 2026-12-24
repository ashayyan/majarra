import { spawn, type ChildProcess } from 'node:child_process';
import type { Machine } from '@majarra/shared';
import { terminalEnv } from '../coding/terminal-manager.js';
import { hasExited, killTree } from '../engines/process-tree.js';
import { leashed } from './leash.js';
import { machineLaunch } from './machine-command.js';

/**
 * Starts one of Majarra's own programs on a machine and gives back what it printed. The program
 * and its arguments arrive as they are: no shell there reads them. It runs on the leash, so at the
 * time limit, past the size limit and on Stop it ends there too, with everything it started.
 */

export interface MachineRunOptions {
  /** A folder of the machine, from its root; else the one the person set for it. */
  readonly cwd?: string;
  /** Text for the program, without NUL. */
  readonly stdin?: string;
  readonly timeoutMs?: number;
  /** For each of the two streams. */
  readonly maxBytes?: number;
  readonly signal?: AbortSignal;
}

export interface MachineRunResult {
  /** Null when it did not end by itself. */
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly ended: 'exit' | 'timeout' | 'cancelled' | 'too_long' | 'not_started';
}

export interface MachineExecDeps {
  readonly machine: (id: string) => Machine | undefined;
  readonly spawn?: typeof spawn;
}

export const MACHINE_RUN_MS = 60_000;
export const MACHINE_RUN_BYTES = 1024 * 1024;
/** How long the leash gets to end the program before the line to it is cut. */
const LET_GO_MS = 400;
/** A stopped run answers by then, even when the line has not closed. */
const GIVE_UP_MS = 900;
/** After the program ended: how long its last words may take to arrive. */
const LAST_WORDS_MS = 500;

export class MachineExec {
  readonly #deps: MachineExecDeps;

  constructor(deps: MachineExecDeps) {
    this.#deps = deps;
  }

  /** Never throws: a machine that cannot be reached answers with ssh's or docker's own code and words. */
  run(machineId: string, argv: readonly string[], options: MachineRunOptions = {}): Promise<MachineRunResult> {
    const { stdin = '', timeoutMs = MACHINE_RUN_MS, maxBytes = MACHINE_RUN_BYTES, signal } = options;
    const nothing = (ended: MachineRunResult['ended']): MachineRunResult => ({ code: null, stdout: '', stderr: '', ended });
    if (signal?.aborted) return Promise.resolve(nothing('cancelled'));
    const child = this.#start(machineId, argv, options.cwd, stdin);
    if (child === null) return Promise.resolve(nothing('not_started'));

    return new Promise((resolve) => {
      const kept: Record<'stdout' | 'stderr', { chunks: Buffer[]; size: number }> = { stdout: { chunks: [], size: 0 }, stderr: { chunks: [], size: 0 } };
      const timers: NodeJS.Timeout[] = [];
      let ended: MachineRunResult['ended'] | null = null;
      let code: number | null = null;
      let over = false;

      const finish = (): void => {
        if (over) return;
        over = true;
        for (const t of timers) clearTimeout(t);
        signal?.removeEventListener('abort', cancel);
        if (!hasExited(child)) killTree(child);
        for (const stream of [child.stdin, child.stdout, child.stderr]) stream?.destroy();
        const text = (name: 'stdout' | 'stderr'): string => Buffer.concat(kept[name].chunks).toString('utf8');
        resolve({ code: ended === 'exit' ? code : null, stdout: text('stdout'), stderr: text('stderr'), ended: ended ?? 'exit' });
      };
      const stop = (why: 'timeout' | 'cancelled' | 'too_long'): void => {
        if (ended !== null) return;
        ended = why;
        child.stdin?.end();
        timers.push(
          setTimeout(() => killTree(child), LET_GO_MS),
          setTimeout(finish, GIVE_UP_MS),
        );
      };
      const cancel = (): void => stop('cancelled');

      for (const name of ['stdout', 'stderr'] as const) {
        child[name]?.on('data', (chunk: Buffer) => {
          const stream = kept[name];
          const part = chunk.subarray(0, maxBytes - stream.size);
          stream.chunks.push(part);
          stream.size += part.length;
          if (part.length < chunk.length) stop('too_long');
        });
      }
      child.stdin?.on('error', () => undefined);
      child.on('error', () => {
        if (child.pid !== undefined) return;
        ended = 'not_started';
        finish();
      });
      child.on('exit', (exitCode) => {
        code = exitCode;
        ended ??= 'exit';
        timers.push(setTimeout(finish, LAST_WORDS_MS));
      });
      child.on('close', finish);
      timers.push(setTimeout(() => stop('timeout'), timeoutMs));
      signal?.addEventListener('abort', cancel, { once: true });
      // The line stays open after the text: closing it is what stops the program.
      if (stdin !== '') child.stdin?.write(stdin);
    });
  }

  #start(machineId: string, argv: readonly string[], cwd: string | undefined, stdin: string): ChildProcess | null {
    const [program, ...args] = argv;
    const machine = this.#deps.machine(machineId);
    if (!machine || program === undefined || program === '' || [...argv, stdin, cwd ?? ''].some((text) => text.includes('\u0000')) || cwd?.startsWith('/') === false) return null;
    try {
      const held = leashed(program, args, Buffer.byteLength(stdin));
      const there = cwd === undefined || machine.kind === 'wsl' ? machine : { ...machine, workdir: cwd };
      const start = machineLaunch(there, held.program, held.args, cwd);
      return (this.#deps.spawn ?? spawn)(start.command, [...start.args], {
        env: terminalEnv(),
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch {
      return null;
    }
  }
}
