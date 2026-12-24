import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { z } from 'zod';
import { commandEnv, POSIX_ENV_NAMES } from '../coding/command-env.js';
import { trimCommandOutput } from '../coding/output-trim.js';
import { hasExited, killTree } from '../engines/process-tree.js';
import { LEASH_MARK, leashed } from '../machines/leash.js';
import type { MachineCommand } from '../machines/machine-command.js';
import type { EngineLauncher } from '../machines/machine-engines.js';
import { OUTSIDE_NOTE, type WorkspaceResult } from './file-tools.js';

/**
 * Bash and PowerShell for models that bring no shell of their own. Each call is a new shell in the
 * chat's folder with no input to read, and with the few environment names a command needs. What it
 * started ends when the command ends, at the time limit, on cancel and on Stop. On Linux, on macOS
 * and on another machine the leash sees to that, and says what it cannot reach. On Windows a
 * program is found by the one that started it, so one whose starter ended first goes on running.
 * Whether a command may run at all is the policy's question, asked before this is called.
 */

export const COMMAND_INPUT = z.strictObject({ command: z.string().min(1).max(20_000), timeout_ms: z.number().int().min(1_000).max(600_000).optional() });
export const COMMAND_TIMEOUT_MS = 120_000;
const KEEP_HEAD = 64_000;
const KEEP_TAIL = 192_000;
/** Kept of each stream: its first 64 KB and its last 192 KB. */
export const COMMAND_KEEP_BYTES = KEEP_HEAD + KEEP_TAIL;

/** After the shell ended: how long what it left behind may still hold the output open. */
const LEFTOVERS_MS = 200;
/** How long the leash gets to end the command before the line to it is cut. */
const LET_GO_MS = 400;
/** A stopped command's result goes out by then, even when the system has not ended it yet. */
const GIVE_UP_MS = 900;

/** What goes to the window while a command runs: at most this many letters, this often. */
const LIVE_CHARS = 4_000;
const LIVE_EVERY_MS = 250;

export interface CommandResult {
  readonly code: number | null;
  readonly ended: 'exit' | 'timeout' | 'cancelled' | 'not_started';
  readonly stdout: string;
  readonly stderr: string;
  readonly droppedBytes: number;
}

export interface CommandRunnerDeps {
  /** The folder a chat works in on this PC: its git copy when it has one. */
  readonly cwdFor: (threadId: string) => string;
  /** The machine a chat works on; null for this PC. */
  readonly machineFor: (threadId: string) => EngineLauncher | null;
  readonly platform?: NodeJS.Platform;
  readonly spawn?: typeof spawn;
}

/** The first and the last part of a stream, however long it gets. */
class HeadAndTail {
  readonly #head: Buffer[] = [];
  readonly #tail: Buffer[] = [];
  #headSize = 0;
  #tailSize = 0;
  dropped = 0;

  push(chunk: Buffer): void {
    const room = KEEP_HEAD - this.#headSize;
    if (room > 0) {
      this.#head.push(chunk.subarray(0, room));
      this.#headSize += Math.min(room, chunk.length);
    }
    if (chunk.length <= room) return;
    this.#tail.push(chunk.subarray(Math.max(0, room)));
    this.#tailSize += chunk.length - Math.max(0, room);
    while (this.#tailSize > KEEP_TAIL) {
      const first = this.#tail[0] as Buffer;
      const cut = Math.min(first.length, this.#tailSize - KEEP_TAIL);
      if (cut === first.length) this.#tail.shift();
      else this.#tail[0] = first.subarray(cut);
      this.#tailSize -= cut;
      this.dropped += cut;
    }
  }

  text(): string {
    if (this.dropped === 0) return Buffer.concat([...this.#head, ...this.#tail]).toString('utf8');
    // A letter cut in half at the gap shows as a mark on each side; nothing else is lost.
    return `${Buffer.concat(this.#head).toString('utf8')}\n[${this.dropped.toLocaleString('en-US')} bytes left out]\n${Buffer.concat(this.#tail).toString('utf8')}`;
  }
}

/** Windows PowerShell prints in the PC's old code page unless told otherwise. */
const POWERSHELL_UTF8 = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8';
/** Without this every failed program ends PowerShell with code 1. Its own line, so a comment cannot swallow it. */
const POWERSHELL_CODE = 'if (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }';

// The bypass holds for one process only. Without it `npm` stops at npm.ps1 on a new PC.
const powershell = (script: string): MachineCommand => ({
  command: 'powershell.exe',
  args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
});

/**
 * Ends what a command on Windows left running. A process there keeps the id of the one that
 * started it, also when that one is gone. The id can be used again by then, so only what began
 * while the command ran counts as its own.
 */
const leftoversOf = (pid: number, from: number, until: number): string => `$from = [DateTimeOffset]::FromUnixTimeMilliseconds(${String(from)}).LocalDateTime
$until = [DateTimeOffset]::FromUnixTimeMilliseconds(${String(until)}).LocalDateTime
$all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate | Where-Object { $_.CreationDate -ge $from })
$found = @()
$next = @(${String(pid)})
$kids = @($all | Where-Object { $next -contains $_.ParentProcessId -and $_.CreationDate -le $until })
while ($kids.Count -gt 0) {
  $next = @($kids | ForEach-Object { $_.ProcessId })
  $found += $next
  $kids = @($all | Where-Object { $next -contains $_.ParentProcessId -and $found -notcontains $_.ProcessId })
}
if ($found.Count -gt 0) { Stop-Process -Id $found -Force -ErrorAction SilentlyContinue }`;

/**
 * Runs `$0` with bash where the machine has it, else with sh. The sign-in shell there may have
 * set keys of its own, so the same few names pass as on this PC, and the leash's mark.
 */
const REMOTE_SHELL = `run=$0
set --
for name in ${[LEASH_MARK, ...POSIX_ENV_NAMES].join(' ')}; do
  eval "value=\\\${$name-}"
  [ -n "$value" ] || continue
  case "$name=$value" in *_[Pp][Rr][Oo][Xx][Yy]=*@*) continue ;; esac
  set -- "$@" "$name=$value"
done
if command -v bash >/dev/null 2>&1; then exec env -i "$@" bash -c "$run"; else exec env -i "$@" sh -c "$run"; fi`;

export class CommandRunner {
  readonly #deps: CommandRunnerDeps;
  readonly #platform: NodeJS.Platform;
  readonly #live = new Set<() => void>();

  constructor(deps: CommandRunnerDeps) {
    this.#deps = deps;
    this.#platform = deps.platform ?? process.platform;
  }

  /** The shell a chat's commands run in: every machine reached from here runs a POSIX one. */
  toolFor(threadId: string): 'Bash' | 'PowerShell' {
    return this.#platform === 'win32' && this.#deps.machineFor(threadId) === null ? 'PowerShell' : 'Bash';
  }

  /** Ends every running command; each call then answers `cancelled`. */
  stopAll(): void {
    for (const stop of [...this.#live]) stop();
  }

  /**
   * Runs one command to its end. Never throws. `onOutput` gets both streams while it runs, a few
   * short pieces a second: of more than fits, the newest part.
   */
  run(threadId: string, command: string, timeoutMs: number, signal: AbortSignal, onOutput?: (text: string) => void): Promise<CommandResult> {
    const nothing = { code: null, stdout: '', stderr: '', droppedBytes: 0 };
    if (signal.aborted) return Promise.resolve({ ...nothing, ended: 'cancelled' });
    let child: ChildProcess;
    let onLeash: boolean;
    try {
      const cwd = this.#deps.cwdFor(threadId);
      const machine = this.#deps.machineFor(threadId);
      onLeash = machine !== null || this.#platform !== 'win32';
      const start = this.#start(machine, command, cwd);
      child = (this.#deps.spawn ?? spawn)(start.command, [...start.args], {
        cwd,
        env: commandEnv(process.env, this.#platform),
        detached: this.#platform !== 'win32',
        windowsHide: true,
        stdio: [onLeash ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      });
    } catch {
      return Promise.resolve({ ...nothing, ended: 'not_started' });
    }
    const from = Date.now();

    return new Promise((resolve) => {
      const out = new HeadAndTail();
      const err = new HeadAndTail();
      const timers: NodeJS.Timeout[] = [];
      let ended: CommandResult['ended'] | null = null;
      let code: number | null = null;
      let over = false;
      let live = '';
      let nextLive: NodeJS.Timeout | null = null;

      const showLive = (): void => {
        nextLive = null;
        if (live === '') return;
        const text = live;
        live = '';
        onOutput?.(text);
        nextLive = setTimeout(showLive, LIVE_EVERY_MS);
      };
      const finish = (): void => {
        if (over) return;
        showLive();
        if (nextLive !== null) clearTimeout(nextLive);
        over = true;
        for (const t of timers) clearTimeout(t);
        signal.removeEventListener('abort', cancel);
        this.#live.delete(cancel);
        // A leash that was killed itself leaves its group behind.
        if (!hasExited(child) || this.#platform !== 'win32') killTree(child);
        if (!onLeash && ended === 'exit' && child.pid !== undefined) this.#endLeftovers(child.pid, from);
        for (const stream of [child.stdin, child.stdout, child.stderr]) stream?.destroy();
        resolve({ code: ended === 'exit' ? code : null, ended: ended ?? 'exit', stdout: out.text(), stderr: err.text(), droppedBytes: out.dropped + err.dropped });
      };
      const stop = (why: 'timeout' | 'cancelled'): void => {
        if (ended !== null) return;
        ended = why;
        child.stdin?.end();
        if (onLeash) timers.push(setTimeout(() => killTree(child), LET_GO_MS));
        else killTree(child);
        timers.push(setTimeout(finish, GIVE_UP_MS));
      };
      const cancel = (): void => stop('cancelled');

      for (const [stream, kept] of [
        [child.stdout, out],
        [child.stderr, err],
      ] as const) {
        const letters = new StringDecoder('utf8');
        stream?.on('data', (chunk: Buffer) => {
          if (over) return;
          kept.push(chunk);
          if (!onOutput) return;
          live = (live + letters.write(chunk)).slice(-LIVE_CHARS).replace(/^[\udc00-\udfff]/, '');
          if (nextLive === null) showLive();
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
        timers.push(setTimeout(finish, LEFTOVERS_MS));
      });
      child.on('close', finish);
      timers.push(setTimeout(() => stop('timeout'), timeoutMs));
      signal.addEventListener('abort', cancel, { once: true });
      this.#live.add(cancel);
    });
  }

  #start(machine: EngineLauncher | null, command: string, cwd: string): MachineCommand {
    if (machine !== null) {
      const held = leashed('sh', ['-c', REMOTE_SHELL, command]);
      return machine.launch(held.program, held.args, cwd);
    }
    if (this.#platform === 'win32') return powershell(`${POWERSHELL_UTF8}\n${command}\n${POWERSHELL_CODE}`);
    const held = leashed(existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh', ['-c', command]);
    return { command: held.program, args: held.args };
  }

  #endLeftovers(pid: number, from: number): void {
    const { command, args } = powershell(leftoversOf(pid, from, Date.now()));
    try {
      (this.#deps.spawn ?? spawn)(command, [...args], { env: commandEnv(process.env, this.#platform), windowsHide: true, stdio: 'ignore' }).on('error', () => undefined);
    } catch {
      // Without PowerShell the command itself had not run.
    }
  }
}

const SHOWN_HEAD = 5_000;
const SHOWN_TAIL = 13_000;

const AND_ITS_PROGRAMS = 'and so were the programs it started that Majarra could find';

function middleOut(text: string): string {
  if (text.length <= SHOWN_HEAD + SHOWN_TAIL) return text;
  const left = text.length - SHOWN_HEAD - SHOWN_TAIL;
  return `${text.slice(0, SHOWN_HEAD)}\n[${left.toLocaleString('en-US')} characters left out]\n${text.slice(-SHOWN_TAIL)}`;
}

/**
 * What the model reads after a command. `keep` is given when token savings are on: the output is
 * then shortened first, and a long one is kept (ToolOutputStore.keep) and only summed up here.
 */
export function commandText(run: { readonly command: string; readonly timeoutMs: number }, result: CommandResult, keep?: (text: string) => string | null): WorkspaceResult {
  const isError = result.ended !== 'exit' || result.code !== 0;
  if (result.ended === 'not_started') return { text: 'The command did not start: its folder, its shell or the machine it runs on is not there.', isError };
  const how =
    result.ended === 'timeout'
      ? `The command was stopped at its time limit of ${(run.timeoutMs / 1_000).toLocaleString('en-US')} seconds, ${AND_ITS_PROGRAMS}`
      : result.ended === 'cancelled'
        ? `The command was stopped, ${AND_ITS_PROGRAMS}`
        : result.code === null
          ? 'The command ended without a code, stopped by the system or another program'
          : `The command ended with code ${String(result.code)}`;
  const { stdout, stderr } = keep ? trimCommandOutput({ command: run.command, stdout: result.stdout, stderr: result.stderr }) : result;
  const printed = [stdout.trimEnd(), ...(stderr.trim() === '' ? [] : [`Printed as errors:\n${stderr.trimEnd()}`])].filter((s) => s !== '').join('\n\n');
  if (printed === '') return { text: `${how} and printed nothing.`, isError };
  return { text: `${how}. This is what it printed. ${OUTSIDE_NOTE}\n\n${keep?.(printed) ?? middleOut(printed)}`, isError };
}
