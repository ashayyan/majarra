import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { DOCUMENT_BYTES_MAX, type Machine } from '@majarra/shared';
import { machineCwd } from '../machines/machine-command.js';
import type { MachineExec } from '../machines/machine-exec.js';
import type { NamedCheck } from './evidence.js';
import { createScriptChecks, type ScriptComputer } from './script-checks.js';

/**
 * Where the proof of a step is read: the folder the chat works in on this PC (its own copy of a
 * project when it has one), or the computer the chat works on. A bot on a server that says "done"
 * is checked on that server.
 */
export interface EvidencePlace {
  /** A file's size, or the words for why there is none. */
  size(file: string, signal?: AbortSignal): Promise<{ readonly bytes: number } | { readonly detail: string }>;
  /** A file the size said is there. Null when it could not be read. */
  read(file: string, signal?: AbortSignal): Promise<Uint8Array | null>;
  /** The project scripts of this place, in front of the checker's own. */
  readonly checks: Readonly<Record<string, NamedCheck>>;
  /** The status of a page only that computer can open (its localhost). Null when it did not load. */
  readonly ownPage?: (url: string, signal?: AbortSignal) => Promise<number | null>;
}

const outside = (file: string): { detail: string } => ({ detail: `${file} is outside the workspace` });

/** Folders on this PC; a relative path is read from the first. */
export function placeHere(dirs: readonly string[], checks: Readonly<Record<string, NamedCheck>> = {}): EvidencePlace {
  const [base = ''] = dirs;
  return {
    checks,
    async size(file) {
      if (dirs.length === 0) return { detail: 'no workspace folder to look in' };
      const full = path.resolve(base, file);
      const inside = dirs.some((dir) => {
        const rel = path.relative(path.resolve(dir), full);
        return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
      });
      if (!inside) return outside(file);
      const info = await stat(full).catch(() => null);
      if (!info) return { detail: `${file} does not exist` };
      return info.isFile() ? { bytes: info.size } : { detail: `${file} is not a file` };
    },
    read: (file) => readFile(path.resolve(base, file)),
  };
}

const SIZE = '[ -e "$1" ] || exit 3; [ -f "$1" ] || exit 4; wc -c <"$1"';
const PACKAGE_BYTES_MAX = 1024 * 1024;
/**
 * The command with a short list of variables, as on this PC, and only the end of what it wrote: a
 * long log is not brought over.
 */
const RUN = `o=$(mktemp) || exit 125
env -i PATH="$PWD/node_modules/.bin:$PATH" HOME="$HOME" USER="\${USER:-}" LANG="\${LANG:-}" TMPDIR="\${TMPDIR:-/tmp}" CI=1 NO_COLOR=1 FORCE_COLOR=0 sh -c "$1" >"$o" 2>&1
c=$?; tail -c 4000 "$o"; rm -f "$o"; exit $c`;

/** A folder of another computer. */
export function placeOn(exec: Pick<MachineExec, 'run'>, machineId: string, folder: string): EvidencePlace {
  const say = (script: string, args: readonly string[], options: { readonly signal?: AbortSignal | undefined; readonly maxBytes?: number; readonly timeoutMs?: number } = {}) =>
    exec.run(machineId, ['sh', '-c', script, 'majarra', ...args], {
      cwd: folder,
      ...(options.signal && { signal: options.signal }),
      ...(options.maxBytes !== undefined && { maxBytes: options.maxBytes }),
      ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
    });
  const at = (file: string): string | null => {
    const full = path.posix.resolve(folder, file);
    const rel = path.posix.relative(folder, full);
    return rel === '..' || rel.startsWith('../') ? null : full;
  };
  const computer: ScriptComputer = {
    async readPackage() {
      const said = await say('[ -f package.json ] || exit 3; cat package.json', [], { maxBytes: PACKAGE_BYTES_MAX });
      return said.ended === 'exit' && said.code === 0 ? said.stdout : null;
    },
    async run(command, timeoutMs, signal) {
      const said = await say(RUN, [command], { signal, timeoutMs });
      return { code: said.code, output: said.stdout === '' ? said.stderr : said.stdout, stopped: said.ended === 'timeout' ? 'time' : said.ended === 'cancelled' ? 'cancel' : null };
    },
  };
  return {
    checks: createScriptChecks({ cwd: `${machineId}:${folder}`, computer }),
    async size(file, signal) {
      const full = at(file);
      if (full === null) return outside(file);
      const said = await say(SIZE, [full], { signal });
      if (said.ended === 'exit' && said.code === 3) return { detail: `${file} does not exist` };
      if (said.ended === 'exit' && said.code === 4) return { detail: `${file} is not a file` };
      const bytes = said.ended === 'exit' && said.code === 0 ? Number.parseInt(said.stdout.trim(), 10) : Number.NaN;
      return Number.isNaN(bytes) ? { detail: `${file} could not be read on the connected computer` } : { bytes };
    },
    async read(file, signal) {
      const full = at(file);
      if (full === null) return null;
      // As text, so that no byte is lost on the way.
      const said = await say('base64 <"$1"', [full], { signal, maxBytes: Math.ceil(DOCUMENT_BYTES_MAX * 1.4) });
      return said.ended === 'exit' && said.code === 0 ? Buffer.from(said.stdout, 'base64') : null;
    },
    async ownPage(url, signal) {
      const args = ['curl', '-s', '-L', '--max-redirs', '5', '--proto', '=http,https', '-m', '10', '-o', '/dev/null', '-w', '%{http_code}', '--url', url];
      const said = await exec.run(machineId, args, { cwd: folder, timeoutMs: 15_000, ...(signal && { signal }) });
      return said.ended === 'exit' && said.code === 0 ? Number(said.stdout) : null;
    },
  };
}

export interface EvidencePlacesDeps {
  /** The folder the chat works in, on this PC: its own copy of a project, else the workspace. */
  readonly folderOf: (threadId: string) => string;
  /** The other computer the chat works on; null for this PC. */
  readonly machineOf: (threadId: string) => Machine | null;
  readonly exec: Pick<MachineExec, 'run'>;
}

/** EvidenceChecker's `placeFor`. */
export function createEvidencePlaces(deps: EvidencePlacesDeps): (threadId: string) => EvidencePlace {
  return (threadId) => {
    const folder = deps.folderOf(threadId);
    const machine = deps.machineOf(threadId);
    if (machine === null) return placeHere([folder], createScriptChecks({ cwd: folder }));
    return placeOn(deps.exec, machine.id, machineCwd(machine, folder) ?? '/');
  };
}
