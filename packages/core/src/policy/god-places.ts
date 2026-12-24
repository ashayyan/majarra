import { createHash, randomUUID } from 'node:crypto';
import { open, readlink, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { GodModeTarget, Machine } from '@majarra/shared';
import type { FolderSnapshots } from '../coding/folder-snapshots.js';
import { machineCwd, runsPrograms, toWslPath } from '../machines/machine-command.js';
import type { MachineExec } from '../machines/machine-exec.js';
import { exportRegistryKeys, type MachineCopies } from '../machines/system-record.js';
import type { Keep } from './command-judge.js';
import type { JudgePlace, ScriptReader } from './command-paths.js';
import type { GodSnapshotRef } from './god-store.js';

/**
 * Where a session works, for the judge: the folder, the home and what is Majarra's own there; a
 * reader of the files a command names; and the copies kept before a step changes something.
 */

export interface GodPlace {
  readonly place: JudgePlace;
  readonly reader: ScriptReader;
}

export interface GodPlaces {
  /** Null when it cannot be told where the chat works. */
  of(threadId: string, target: GodModeTarget): Promise<GodPlace | null>;
  /** Null when one of the copies could not be made; then the step does not run. */
  copy(sessionId: string, target: GodModeTarget, place: JudgePlace, copies: readonly Keep[], signal: AbortSignal): Promise<readonly GodSnapshotRef[] | null>;
}

/** A longer file is not read by the judge. */
const SCRIPT_BYTES_MAX = 256 * 1024;
const LINKS_MAX = 40;

const hashOf = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');

// ---------------------------------------------------------------- this PC

async function readHere(file: string): ReturnType<ScriptReader['read']> {
  let handle;
  try {
    handle = await open(file, 'r');
  } catch (error) {
    return { problem: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'binary' };
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return { problem: 'missing' };
    if (info.size > SCRIPT_BYTES_MAX) return { problem: 'too_big' };
    const bytes = await handle.readFile();
    if (bytes.length > SCRIPT_BYTES_MAX) return { problem: 'too_big' };
    return bytes.includes(0) ? { problem: 'binary' } : { text: bytes.toString('utf8'), hash: hashOf(bytes) };
  } catch {
    return { problem: 'binary' };
  } finally {
    await handle.close();
  }
}

async function realHere(file: string): Promise<string | null> {
  if (!path.isAbsolute(file)) return null;
  const { root } = path.parse(file);
  const split = (rest: string): string[] => rest.split(path.sep === '/' ? '/' : /[/\\]/).filter((part) => part !== '' && part !== '.');
  const parts = split(file.slice(root.length));
  let at = root;
  let links = 0;
  while (parts.length > 0) {
    const part = parts.shift() ?? '';
    if (part === '..') {
      at = path.dirname(at);
      continue;
    }
    const next = path.join(at, part);
    try {
      at = await realpath(next);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
      // Not there, or a link to something that is not there yet: writing to it makes that.
      const to = await readlink(next).catch(() => null);
      if (to === null) {
        at = next;
        continue;
      }
      if (++links > LINKS_MAX) return null;
      const target = path.resolve(at, to);
      const base = path.parse(target).root;
      parts.unshift(...split(target.slice(base.length)));
      at = base;
    }
  }
  return at;
}

export const readerHere: ScriptReader = { read: readHere, real: realHere };

// ---------------------------------------------------------------- another computer

/** Prints the file as it is; its own code says why it does not. */
const READ = '[ -f "$1" ] || exit 3; [ -r "$1" ] || exit 5; [ "$(wc -c <"$1")" -le "$2" ] || exit 4; cat -- "$1"';
/** Follows each link in turn, so `..` after a link leaves the link's target, as the system has it. */
const REAL = `at=; for part do
case $part in ..) at=\${at%/*} ;; *) next=$at/$part
if [ -L "$next" ]; then next=$(readlink -f -- "$next"; echo .) || exit 5; next=\${next%.}; next=\${next%?}; [ -n "$next" ] || exit 5; fi
[ "$next" = / ] && next=; at=$next ;; esac; done; printf '%s' "\${at:-/}"`;

function readerOn(exec: Pick<MachineExec, 'run'>, machineId: string): ScriptReader {
  const say = (script: string, args: readonly string[], maxBytes?: number) =>
    exec.run(machineId, ['sh', '-c', script, 'majarra', ...args], { cwd: '/', timeoutMs: 20_000, ...(maxBytes !== undefined && { maxBytes }) });
  return {
    async read(file) {
      const said = await say(READ, [file, String(SCRIPT_BYTES_MAX)], SCRIPT_BYTES_MAX * 2);
      if (said.ended === 'too_long' || said.code === 4) return { problem: 'too_big' };
      if (said.code === 3) return { problem: 'missing' };
      if (said.ended !== 'exit' || said.code !== 0 || /[\0\uFFFD]/.test(said.stdout)) return { problem: 'binary' };
      return { text: said.stdout, hash: hashOf(said.stdout) };
    },
    async real(file) {
      if (!file.startsWith('/') || file.includes('\0')) return null;
      const said = await say(REAL, file.split('/').filter((part) => part !== '' && part !== '.'));
      return said.ended === 'exit' && said.code === 0 && said.stdout.startsWith('/') ? said.stdout : null;
    },
  };
}

// ---------------------------------------------------------------- both

export interface GodPlacesDeps {
  /** The folder the chat works in, on this PC. */
  readonly folderOf: (threadId: string) => string | undefined;
  readonly home: string;
  readonly temp: readonly string[];
  /** Majarra's own folders on this PC. Its name and process number are added here. */
  readonly ownFolders: readonly string[];
  /** Copies of files and folders of this PC. */
  readonly snapshots: Pick<FolderSnapshots, 'take' | 'takeFile'>;
  /** A folder of the app for the settings of Windows that are kept. */
  readonly settingsFolder: string;
  readonly machines: { get(id: string): Machine | undefined };
  readonly exec: Pick<MachineExec, 'run'>;
  readonly machineCopies: Pick<MachineCopies, 'folder' | 'file' | 'system'>;
}

export function createGodPlaces(deps: GodPlacesDeps): GodPlaces {
  /** Machine id → the person's home there. */
  const homes = new Map<string, string>();
  const homeOn = async (machineId: string): Promise<string | null> => {
    const known = homes.get(machineId);
    if (known !== undefined) return known;
    const said = await deps.exec.run(machineId, ['sh', '-c', 'printf %s "$HOME"'], { cwd: '/', timeoutMs: 20_000 });
    if (said.ended !== 'exit' || said.code !== 0 || !said.stdout.startsWith('/')) return null;
    homes.set(machineId, said.stdout);
    return said.stdout;
  };

  const here = async (sessionId: string, keep: Keep, place: JudgePlace): Promise<GodSnapshotRef[] | null> => {
    if (keep.of === 'system') {
      const kept = await exportRegistryKeys(keep.paths, path.join(deps.settingsFolder, sessionId, randomUUID()));
      return kept.map((k) => ({ id: randomUUID(), of: 'system', path: k.key, kept: k.kept }));
    }
    const refs: GodSnapshotRef[] = [];
    for (const at of keep.of === 'folder' ? [place.folder] : keep.paths) {
      const taken = await (keep.of === 'folder' ? deps.snapshots.take(at) : deps.snapshots.takeFile(at));
      if (taken === null) continue;
      if ('problem' in taken) return null;
      refs.push({ id: taken.id, of: keep.of, path: at, kept: taken.id });
    }
    return refs;
  };

  const there = async (sessionId: string, machineId: string, keep: Keep, place: JudgePlace, signal: AbortSignal): Promise<GodSnapshotRef[] | null> => {
    const made = [
      ...(keep.of === 'folder' ? [() => deps.machineCopies.folder(machineId, sessionId, place.folder, signal)] : []),
      ...(keep.of === 'system' ? [() => deps.machineCopies.system(machineId, sessionId, signal)] : []),
      ...(keep.of === 'folder' ? [] : keep.paths.map((file) => () => deps.machineCopies.file(machineId, sessionId, file, signal))),
    ];
    const refs: GodSnapshotRef[] = [];
    for (const make of made) {
      const copy = await make();
      if (copy === null) continue;
      if ('problem' in copy) return null;
      refs.push({ id: randomUUID(), of: copy.of, path: copy.path, kept: copy.kept });
    }
    return refs;
  };

  return {
    async of(threadId, target) {
      const folder = deps.folderOf(threadId);
      if (target.kind === 'pc') {
        if (folder === undefined) return null;
        const place: JudgePlace = {
          kind: 'pc',
          shell: /^([a-z]:|\\\\)/i.test(folder) ? 'powershell' : 'posix',
          home: deps.home,
          folder,
          temp: deps.temp,
          ownApp: [...deps.ownFolders, 'majarra', String(process.pid)],
        };
        return { place, reader: readerHere };
      }
      const machine = deps.machines.get(target.machineId);
      if (machine === undefined || !runsPrograms(machine)) return null;
      const home = await homeOn(target.machineId);
      const at = machineCwd(machine, folder);
      if (home === null || at === undefined || !at.startsWith('/')) return null;
      // The disks of this PC are there in WSL too.
      const ownApp = machine.kind === 'wsl' ? deps.ownFolders.flatMap((own) => toWslPath(own) ?? []) : [];
      return { place: { kind: 'server', shell: 'posix', home, folder: at, temp: ['/tmp', '/var/tmp'], ownApp }, reader: readerOn(deps.exec, target.machineId) };
    },
    async copy(sessionId, target, place, copies, signal) {
      const refs: GodSnapshotRef[] = [];
      for (const keep of copies) {
        if (signal.aborted) return null;
        const made = await (target.kind === 'pc' ? here(sessionId, keep, place) : there(sessionId, target.machineId, keep, place, signal)).catch(() => null);
        if (made === null) return null;
        refs.push(...made);
      }
      return refs;
    },
  };
}
