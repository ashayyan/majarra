import { MACHINE_CLIS, WSL_DISTRO, type Machine, type MachineCheck, type MachineCli, type MachineProblem } from '@majarra/shared';

/**
 * Machines (owner, 2026-12-19): how a program starts on a machine. Pure functions, so every
 * command line is tested.
 *
 * Everything is a list of arguments for a local spawn with no shell. Only an SSH machine needs a
 * command string (ssh hands its remote command to the login shell there): every part of it is
 * single-quoted for a POSIX shell, so no text in a prompt or an argument is ever read as syntax.
 * The program itself is started by `sh -lc 'cd "$0" && exec "$@"' <folder> <program> <args…>`,
 * so the folder and every argument travel as positional parameters, never inside the script; the
 * login shell (`-l`) gives the PATH the person set there, where their CLIs usually live.
 *
 * Host keys are always checked (ssh's own known_hosts; BatchMode refuses an unknown key instead
 * of asking), and no password is ever asked for: BatchMode also turns password prompts off.
 */

/** A spawnable command: no shell, each argument as it is. */
export interface MachineCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/** Starts `$@` in the folder `$0`. The script is fixed: nothing from outside is ever spliced into it. */
export const POSIX_RUN = 'cd "$0" && exec "$@"';

/** One argument for a POSIX shell: single-quoted, with each `'` closed, escaped and reopened. */
export function shQuote(value: string): string {
  if (value.includes('\u0000')) throw new Error('A NUL character cannot be passed to a shell');
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The options every ssh call uses: no tty, no prompt of any kind, host keys checked, short timeouts. */
export function sshOptions(m: Extract<Machine, { kind: 'ssh' }>, connectTimeoutSec = 10): string[] {
  return [
    '-o',
    'BatchMode=yes',
    '-o',
    `ConnectTimeout=${String(connectTimeoutSec)}`,
    '-o',
    'ServerAliveInterval=30',
    '-p',
    String(m.port),
    ...(m.keyFile !== null ? ['-i', m.keyFile, '-o', 'IdentitiesOnly=yes'] : []),
  ];
}

const sshTarget = (m: Extract<Machine, { kind: 'ssh' }>): string => `${m.user}@${m.host}`;

const dockerBase = (m: Extract<Machine, { kind: 'docker' }>): string[] => (m.context !== null ? ['--context', m.context] : []);

/** `C:\\a\\b` → `/mnt/c/a/b`, `\\\\wsl$\\Ubuntu\\home\\me` → `/home/me`; null when there is no such path in WSL. */
export function toWslPath(windowsPath: string): string | null {
  const drive = /^([A-Za-z]):[\\/](.*)$/.exec(windowsPath);
  if (drive) {
    const rest = (drive[2] ?? '').split(/[\\/]+/).filter((p) => p.length > 0);
    return `/mnt/${(drive[1] ?? 'c').toLowerCase()}${rest.length > 0 ? `/${rest.join('/')}` : ''}`;
  }
  const unc = /^\\\\(?:wsl\$|wsl\.localhost)\\[^\\]+((?:\\[^\\]+)*)\\?$/i.exec(windowsPath);
  if (unc) return (unc[1] ?? '').replace(/\\/g, '/') || '/';
  if (windowsPath.startsWith('/')) return windowsPath;
  return null;
}

/**
 * The folder a CLI works in on the machine: this PC's folder seen from WSL, or the folder the
 * person set for a server or a container. Undefined for this PC (the caller keeps its own).
 */
export function machineCwd(m: Machine | null, localCwd: string | undefined): string | undefined {
  if (m === null) return localCwd;
  if (m.kind === 'wsl') return (localCwd !== undefined ? toWslPath(localCwd) : null) ?? '/';
  return m.workdir;
}

export class MachineUnsupportedError extends Error {
  override readonly name = 'MachineUnsupportedError';
}

/** A Windows server over SSH takes no CLI bot yet: cmd.exe and PowerShell cannot be quoted safely for any text. */
export function runsPrograms(m: Machine | null): boolean {
  return !(m?.kind === 'ssh' && m.os === 'windows');
}

/**
 * The local command that starts `program args…` on the machine, in `localCwd` (this PC's folder;
 * WSL sees it at /mnt/…, a server or a container uses the folder the person set). For this PC
 * it is the program itself. Throws MachineUnsupportedError for a Windows server.
 */
export function machineLaunch(m: Machine | null, program: string, args: readonly string[], localCwd?: string): MachineCommand {
  if (m === null) return { command: program, args: [...args] };
  const dir = machineCwd(m, localCwd) ?? '/';
  switch (m.kind) {
    case 'wsl':
      return { command: 'wsl.exe', args: ['-d', m.distro, '--exec', 'sh', '-lc', POSIX_RUN, dir, program, ...args] };
    case 'docker':
      return { command: 'docker', args: [...dockerBase(m), 'exec', '-i', m.container, 'sh', '-lc', POSIX_RUN, dir, program, ...args] };
    case 'ssh': {
      if (!runsPrograms(m)) throw new MachineUnsupportedError('A Windows server over SSH cannot run a bot yet');
      const remote = ['sh', '-lc', POSIX_RUN, dir, program, ...args].map(shQuote).join(' ');
      return { command: 'ssh', args: ['-T', ...sshOptions(m), '--', sshTarget(m), remote] };
    }
  }
}

/**
 * The person's own terminal on the machine (an interactive shell in a pty). WSL opens in this PC's
 * folder; a Linux server or a container in the folder the person set; a Windows server in its
 * default folder.
 */
export function machineTerminal(m: Extract<Machine, { kind: 'wsl' | 'ssh' | 'docker' }>, localCwd: string): MachineCommand {
  const interactive = 'cd "$0" 2>/dev/null; exec "${SHELL:-/bin/sh}" -l';
  switch (m.kind) {
    case 'wsl':
      return { command: 'wsl.exe', args: ['-d', m.distro, '--cd', localCwd] };
    case 'docker':
      return { command: 'docker', args: [...dockerBase(m), 'exec', '-it', m.container, 'sh', '-lc', 'cd "$0" 2>/dev/null; exec sh -l', m.workdir] };
    case 'ssh':
      if (m.os === 'windows') return { command: 'ssh', args: ['-t', ...sshOptions(m), '--', sshTarget(m)] };
      return { command: 'ssh', args: ['-t', ...sshOptions(m), '--', sshTarget(m), ['sh', '-c', interactive, m.workdir].map(shQuote).join(' ')] };
  }
}

/** The marker the probe prints last, so a reply that stops early never reads as reachable. */
export const PROBE_DONE = 'majarra-probe-ok';

const POSIX_PROBE = `for c in ${MACHINE_CLIS.join(' ')}; do command -v "$c" >/dev/null 2>&1 && echo "cli:$c"; done; echo "os:$(uname -s)"; echo ${PROBE_DONE}`;
const WINDOWS_PROBE = `(for %c in (${MACHINE_CLIS.join(' ')}) do @where %c >nul 2>nul && @echo cli:%c) & echo os:Windows & echo ${PROBE_DONE}`;

/** The fixed command that checks a machine: no text from the person or a bot is in it. */
export function machineProbe(m: Machine, timeoutSec = 8): MachineCommand {
  switch (m.kind) {
    case 'wsl':
      return { command: 'wsl.exe', args: ['-d', m.distro, '--exec', 'sh', '-lc', POSIX_PROBE] };
    case 'docker':
      return { command: 'docker', args: [...dockerBase(m), 'exec', m.container, 'sh', '-lc', POSIX_PROBE] };
    case 'ssh':
      return {
        command: 'ssh',
        // A Windows server's OpenSSH hands the command to cmd.exe; a Linux one to the login shell.
        args: ['-T', ...sshOptions(m, timeoutSec), '--', sshTarget(m), m.os === 'windows' ? WINDOWS_PROBE : ['sh', '-lc', POSIX_PROBE].map(shQuote).join(' ')],
      };
  }
}

const isCli = (v: string): v is MachineCli => (MACHINE_CLIS as readonly string[]).includes(v);

/** Reads a probe's output and how it ended into codes only (nothing the machine printed is kept). */
export function parseProbe(machineId: string, out: { stdout: string; stderr: string; code: number | null; spawnError?: string; timedOut?: boolean }): MachineCheck {
  const fail = (problem: MachineProblem): MachineCheck => ({ machineId, reachable: false, os: null, clis: [], problem });
  if (out.spawnError === 'ENOENT') return fail('tool_missing');
  if (out.timedOut === true) return fail('unreachable');
  const lines = out.stdout.split(/\r?\n/).map((l) => l.trim());
  if (!lines.includes(PROBE_DONE)) return fail(problemOf(out.stderr));
  const clis = [...new Set(lines.filter((l) => l.startsWith('cli:')).map((l) => l.slice(4)).filter(isCli))];
  const osLine = lines.find((l) => l.startsWith('os:'))?.slice(3).toLowerCase() ?? '';
  const os = osLine === 'linux' ? 'linux' : osLine.startsWith('windows') ? 'windows' : osLine === '' ? null : 'other';
  return { machineId, reachable: true, os, clis: MACHINE_CLIS.filter((c) => clis.includes(c)), problem: null };
}

/** What a failed ssh, docker or wsl call said, as a code. */
export function problemOf(stderr: string): MachineProblem {
  const s = stderr.toLowerCase();
  if (/host key verification failed|remote host identification has changed|no .*host key is known/.test(s)) return 'host_key';
  if (/permission denied|too many authentication failures|no supported authentication/.test(s)) return 'auth';
  if (/no such container|is not running|container .* not found/.test(s)) return 'no_container';
  if (/there is no distribution|wsl_e_distro_not_found|distribution with the supplied name/.test(s)) return 'no_distro';
  if (/could not resolve|connection refused|timed out|no route to host|network is unreachable|cannot connect to the docker daemon|error during connect/.test(s)) {
    return 'unreachable';
  }
  return 'unknown';
}

/**
 * `wsl.exe -l -q` writes UTF-16LE (with a BOM, and NULs when read as UTF-8). The distro names it
 * lists, in order; anything that is not a plain name is left out.
 */
export function parseWslList(raw: Buffer): string[] {
  const utf16 = (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) || raw.includes(0);
  const text = (utf16 ? raw.toString('utf16le') : raw.toString('utf8')).replace(/^\uFEFF/, '');
  const names = text
    .split(/\r?\n/)
    .map((l) => l.split(String.fromCharCode(0)).join('').trim())
    .filter((l) => WSL_DISTRO.test(l));
  return [...new Set(names)];
}
