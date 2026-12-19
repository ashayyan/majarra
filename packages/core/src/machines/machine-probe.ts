import { spawn } from 'node:child_process';
import { LOCAL_MACHINE_ID, MACHINE_CLIS, type Machine, type MachineCheck } from '@majarra/shared';
import { resolveCliCommand, type ResolveClaudeDeps } from '../engines/claude/resolve-claude.js';
import { killTree } from '../engines/process-tree.js';
import { machineProbe, parseProbe, parseWslList, type MachineCommand } from './machine-command.js';

/** Longest a machine check may take before it counts as unreachable. */
export const MACHINE_CHECK_MS = 15_000;
/** Most output kept from a check; the rest is dropped (only markers are read). */
const OUTPUT_MAX = 64 * 1024;

export interface CommandOutput {
  readonly stdout: string;
  readonly stderr: string;
  readonly raw: Buffer;
  readonly code: number | null;
  readonly spawnError?: string;
  readonly timedOut?: boolean;
}

/** Runs a fixed command with no shell and no stdin, killed after `timeoutMs`. Never throws. */
export function runCommand(cmd: MachineCommand, timeoutMs: number): Promise<CommandOutput> {
  return new Promise((resolve) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outSize = 0;
    let errSize = 0;
    let timedOut = false;
    let child;
    try {
      child = spawn(cmd.command, [...cmd.args], { stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true, detached: process.platform !== 'win32' });
    } catch (error) {
      resolve({ stdout: '', stderr: '', raw: Buffer.alloc(0), code: null, spawnError: (error as NodeJS.ErrnoException).code ?? 'UNKNOWN' });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    timer.unref();
    child.stdout.on('data', (b: Buffer) => {
      if (outSize < OUTPUT_MAX) out.push(b);
      outSize += b.length;
    });
    child.stderr.on('data', (b: Buffer) => {
      if (errSize < OUTPUT_MAX) err.push(b);
      errSize += b.length;
    });
    let settled = false;
    const done = (result: CommandOutput): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    child.on('error', (error: NodeJS.ErrnoException) => {
      done({ stdout: '', stderr: '', raw: Buffer.alloc(0), code: null, spawnError: error.code ?? 'UNKNOWN' });
    });
    child.on('close', (code) => {
      const raw = Buffer.concat(out);
      done({ stdout: raw.toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), raw, code, ...(timedOut && { timedOut }) });
    });
  });
}

export interface MachineCheckDeps {
  /** How to look for CLIs on this PC (systemResolveDeps in main). */
  readonly resolveDeps: ResolveClaudeDeps;
  /** Tests pass their own. */
  readonly run?: (cmd: MachineCommand, timeoutMs: number) => Promise<CommandOutput>;
}

/** The CLIs found on this PC's PATH; only file checks, the CLI is never started. */
export function localClis(deps: ResolveClaudeDeps): MachineCheck['clis'] {
  return MACHINE_CLIS.filter((name) => resolveCliCommand(name, deps) !== null);
}

/** Reachable? Which CLIs are there? Codes only, whatever the machine printed. */
export async function checkMachine(machine: Machine | null, deps: MachineCheckDeps): Promise<MachineCheck> {
  if (machine === null) {
    const os = deps.resolveDeps.platform === 'win32' ? 'windows' : deps.resolveDeps.platform === 'linux' ? 'linux' : 'other';
    return { machineId: LOCAL_MACHINE_ID, reachable: true, os, clis: localClis(deps.resolveDeps), problem: null };
  }
  const run = deps.run ?? runCommand;
  const out = await run(machineProbe(machine), MACHINE_CHECK_MS);
  return parseProbe(machine.id, out);
}

/** The WSL distros on this PC; `available` is false off Windows or without WSL. */
export async function listWslDistros(
  platform: NodeJS.Platform = process.platform,
  run: (cmd: MachineCommand, timeoutMs: number) => Promise<CommandOutput> = runCommand,
): Promise<{ available: boolean; distros: string[] }> {
  if (platform !== 'win32') return { available: false, distros: [] };
  const out = await run({ command: 'wsl.exe', args: ['-l', '-q'] }, 8_000);
  if (out.spawnError !== undefined || out.timedOut === true || out.code !== 0) return { available: false, distros: [] };
  return { available: true, distros: parseWslList(out.raw).slice(0, 64) };
}
