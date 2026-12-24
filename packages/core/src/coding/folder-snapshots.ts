import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { chmod, lstat, mkdir, open, readFile, readdir, readlink, realpath, rm, rmdir, stat, statfs, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { moveInto } from '../workspace-tools/move-into.js';

/**
 * Copies of a job folder on this PC, taken before a step that could lose something (God mode).
 *
 * Every file is kept once under the hash of what it holds, so a second snapshot costs only what
 * changed. `snapshots/<id>.files.json` lists what was where; `<id>.json` is written last, so a
 * snapshot either has it or never happened. A private git index was tried and does not do: `git
 * add` stops at a repo inside the folder, and its uncommitted work would be lost.
 *
 * Restoring deletes nothing: what came after a snapshot stays and is named, and the folder as it
 * was is a snapshot itself.
 */

export type SnapshotProblem = 'too_big' | 'disk_full' | 'timeout';

export interface SnapshotInfo {
  readonly id: string;
  readonly of: 'folder' | 'file';
  readonly path: string;
  readonly at: string;
  readonly files: number;
  readonly bytes: number;
  /** Folders a command builds again, such as node_modules: left out. */
  readonly skipped: readonly string[];
  /** Files that could not be read: another program holds them, or they belong to someone else. */
  readonly missed: readonly string[];
}
export type SnapshotTaken = Pick<SnapshotInfo, 'id' | 'files' | 'bytes' | 'skipped' | 'missed'>;

export interface SnapshotRestored {
  readonly putBack: number;
  /** What came after the snapshot and is still there, by its path in the folder. */
  readonly keptNewer: readonly string[];
  /** Files another program holds open, or whose copy is damaged. */
  readonly notPutBack: readonly string[];
  /** The snapshot of the moment before: restoring it undoes this. */
  readonly undo: string;
}
/** `gone`: no such snapshot any more. `moved`: the path leads somewhere else now. */
export type RestoreProblem = SnapshotProblem | 'gone' | 'moved';

export interface FolderSnapshotsOptions {
  /** Majarra's own folder for them. */
  readonly root: string;
  readonly maxBytes?: number;
  readonly maxFiles?: number;
  readonly maxMs?: number;
  readonly now?: () => Date;
  /** Free bytes on the disk of `root`. */
  readonly free?: (root: string) => Promise<number>;
  /** Called with each file just before its copy is written. */
  readonly onWrite?: (file: string) => void;
}

interface Entry {
  readonly path: string;
  readonly kind: 'file' | 'folder' | 'link';
  readonly mode: number;
  readonly size: number;
  /** In nanoseconds, as text: a number would round them. */
  readonly changed: string;
  readonly mtimeMs: number;
  readonly hash?: string;
  readonly to?: string;
  /** Windows makes links to folders in another way. */
  readonly toFolder?: true;
}
interface Found {
  readonly path: string;
  readonly at: string;
}
interface Listing {
  readonly entries: Entry[];
  readonly skipped: string[];
  readonly missed: string[];
}

type Kept = SnapshotTaken & { readonly entries: readonly Entry[] };

const MAX_BYTES = 2 * 1024 ** 3;
const MAX_FILES = 200_000;
const MAX_MS = 60_000;
/** Left free on the disk after a snapshot. */
const SPARE_BYTES = 200 * 1024 ** 2;
const CHUNK = 1024 * 1024;
const AT_ONCE = 8;
const NAMED_MAX = 200;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const REBUILT = new Set(['node_modules', 'bower_components', '__pycache__', '.venv', '.tox', '.nox', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.next', '.nuxt', '.turbo', '.parcel-cache', '.svelte-kit', '.angular', '.gradle']);
/** Names a person uses too: left out only next to, or with, the file that shows who made them. */
const REBUILT_WITH: Readonly<Record<string, readonly string[]>> = { target: ['../Cargo.toml', '../pom.xml', '../build.sbt'], venv: ['pyvenv.cfg'], env: ['pyvenv.cfg'] };

class Stopped extends Error {
  constructor(readonly problem: SnapshotProblem) {
    super(problem);
  }
}
const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? '';
const FULL = /^(ENOSPC|EDQUOT)$/;
const UNREADABLE = /^(EACCES|EPERM|EBUSY|EIO)$/;
const slashed = (p: string): string => p.split(path.sep).join('/');

export class FolderSnapshots {
  readonly #o: FolderSnapshotsOptions;
  /** One at a time: a snapshot that fails takes its copies back, and another could rely on them. */
  #last: Promise<unknown> = Promise.resolve();

  constructor(options: FolderSnapshotsOptions) {
    this.#o = options;
  }

  /** A folder that is not there gives an empty snapshot. */
  take(folder: string): Promise<SnapshotTaken | { problem: SnapshotProblem }> {
    return this.#inTurn(async () => withoutEntries(await this.#keep('folder', path.resolve(folder))));
  }

  /** One file outside the job folder; null when it is not there yet. */
  takeFile(file: string): Promise<SnapshotTaken | { problem: SnapshotProblem } | null> {
    return this.#inTurn(async () => {
      const at = path.resolve(file);
      const found = await lstat(at).catch(() => null);
      if (found === null) return null;
      if (found.isDirectory()) throw new Error('takeFile keeps one file, not a folder');
      return withoutEntries(await this.#keep('file', at));
    });
  }

  /** The snapshots of a folder, or of a file, newest first. */
  list(folder: string): SnapshotInfo[] {
    const at = path.resolve(folder);
    return this.#all()
      .filter((s) => s.path === at)
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  restore(id: string): Promise<SnapshotRestored | { problem: RestoreProblem }> {
    return this.#inTurn(async () => {
      const info = ID.test(id) ? this.#all().find((s) => s.id === id) : undefined;
      if (!info) return { problem: 'gone' };
      const real = await realOf(info.of === 'folder' ? info.path : path.dirname(info.path));
      const saved = (JSON.parse(await readFile(this.#file(id, 'files.json'), 'utf8')) as { real: string; entries: Entry[] });
      if (real !== saved.real) return { problem: 'moved' };
      const now = await this.#keep(info.of, info.path);
      if ('problem' in now) return now;
      return { ...(await this.#putBack(info, saved.entries, now.entries)), undo: now.id };
    });
  }

  /** Forgets snapshots older than this, and every copy no snapshot needs. */
  prune(olderThanMs: number): Promise<void> {
    return this.#inTurn(async () => {
      const oldest = (this.#o.now ?? (() => new Date()))().getTime() - olderThanMs;
      const needed = new Set<string>();
      const kept = new Set<string>();
      for (const info of this.#all()) {
        if (Date.parse(info.at) < oldest) continue;
        kept.add(info.id);
        for (const e of (await this.#entries(info.id)) ?? []) if (e.hash) needed.add(e.hash);
      }
      const dir = path.join(this.#o.root, 'snapshots');
      for (const name of await readdir(dir).catch(() => [])) if (!kept.has(name.slice(0, 36))) await rm(path.join(dir, name), { force: true });
      const store = path.join(this.#o.root, 'objects');
      for (const e of await readdir(store, { withFileTypes: true }).catch(() => [])) {
        if (!e.isDirectory()) await rm(path.join(store, e.name), { force: true });
        else for (const name of await readdir(path.join(store, e.name))) if (!needed.has(name)) await rm(path.join(store, e.name, name), { force: true });
      }
    });
  }

  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#last.then(work);
    this.#last = next.catch(() => undefined);
    return next;
  }

  #file(id: string, end: 'json' | 'files.json'): string {
    return path.join(this.#o.root, 'snapshots', `${id}.${end}`);
  }

  #object(hash: string): string {
    return path.join(this.#o.root, 'objects', hash.slice(0, 2), hash);
  }

  #all(): SnapshotInfo[] {
    const dir = path.join(this.#o.root, 'snapshots');
    const names = existsSync(dir) ? readdirSync(dir).filter((n) => n.length === 41 && ID.test(n.slice(0, 36))) : [];
    return names.flatMap((name) => {
      try {
        return [JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as SnapshotInfo];
      } catch {
        return [];
      }
    });
  }

  async #entries(id: string): Promise<Entry[] | null> {
    try {
      return (JSON.parse(await readFile(this.#file(id, 'files.json'), 'utf8')) as { entries: Entry[] }).entries;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- taking

  async #keep(of: SnapshotInfo['of'], at: string): Promise<Kept | { problem: SnapshotProblem }> {
    const started = Date.now();
    const id = randomUUID();
    const made: string[] = [];
    try {
      const listing = of === 'folder' ? await this.#walk(at, started) : await this.#one(at);
      const files = listing.entries.filter((e) => e.kind !== 'folder');
      const bytes = files.reduce((sum, e) => sum + e.size, 0);
      if (bytes > (this.#o.maxBytes ?? MAX_BYTES)) throw new Stopped('too_big');
      const before = await this.#known(at);
      const entries = listing.entries.map((e) => {
        const same = e.kind === 'file' ? before.get(e.path) : undefined;
        return same && same.size === e.size && same.changed === e.changed && same.hash !== undefined ? { ...e, hash: same.hash } : e;
      });
      const wanted = entries.filter((e) => e.kind === 'file' && e.hash === undefined);
      await mkdir(path.join(this.#o.root, 'objects'), { recursive: true, mode: 0o700 });
      await mkdir(path.join(this.#o.root, 'snapshots'), { recursive: true, mode: 0o700 });
      const free = await (this.#o.free ?? freeOn)(this.#o.root);
      if (wanted.reduce((sum, e) => sum + e.size, 0) + SPARE_BYTES > free) throw new Stopped('disk_full');

      const hashes = new Map<string, string | null>();
      let next = 0;
      const worker = async (): Promise<void> => {
        for (let e = wanted[next++]; e; e = wanted[next++]) {
          this.#inTime(started);
          hashes.set(e.path, await this.#copy(of === 'folder' ? path.join(at, e.path) : at, made, started));
        }
      };
      const ends = await Promise.allSettled(Array.from({ length: AT_ONCE }, worker));
      for (const end of ends) if (end.status === 'rejected') throw end.reason;

      const missed = [...listing.missed, ...[...hashes].flatMap(([name, hash]) => (hash === null ? [name] : []))];
      const kept = entries.flatMap((e) => (hashes.get(e.path) === null ? [] : [{ ...e, ...(hashes.get(e.path) && { hash: hashes.get(e.path) as string }) }]));
      const count = kept.filter((e) => e.kind !== 'folder').length;
      const real = await realOf(of === 'folder' ? at : path.dirname(at));
      const now = (this.#o.now ?? (() => new Date()))().toISOString();
      const info: SnapshotInfo = { id, of, path: at, at: now, files: count, bytes, skipped: listing.skipped.slice(0, NAMED_MAX), missed: missed.slice(0, NAMED_MAX) };
      made.push(this.#file(id, 'files.json'), this.#file(id, 'json'));
      await writeFile(this.#file(id, 'files.json'), JSON.stringify({ real, entries: kept }), { mode: 0o600 });
      await writeFile(`${this.#file(id, 'json')}.part`, JSON.stringify(info), { mode: 0o600 });
      await moveInto(`${this.#file(id, 'json')}.part`, this.#file(id, 'json'));
      return { id, files: count, bytes, skipped: info.skipped, missed: info.missed, entries: kept };
    } catch (error) {
      for (const file of [...made, `${this.#file(id, 'json')}.part`]) await rm(file, { force: true }).catch(() => undefined);
      if (error instanceof Stopped) return { problem: error.problem };
      if (FULL.test(codeOf(error))) return { problem: 'disk_full' };
      throw error;
    }
  }

  #inTime(started: number): void {
    if (Date.now() - started > (this.#o.maxMs ?? MAX_MS)) throw new Stopped('timeout');
  }

  /** What the last snapshot of this path held, to copy only what changed since. */
  async #known(at: string): Promise<ReadonlyMap<string, Entry>> {
    const last = this.list(at)[0];
    return new Map(((last && (await this.#entries(last.id))) ?? []).filter((e) => e.hash !== undefined && existsSync(this.#object(e.hash))).map((e) => [e.path, e]));
  }

  async #one(file: string): Promise<Listing> {
    const entry = await entryOf({ path: path.basename(file), at: file }).catch(() => null);
    return { entries: entry ? [entry] : [], skipped: [], missed: [] };
  }

  async #walk(folder: string, started: number): Promise<Listing> {
    const out: Listing = { entries: [], skipped: [], missed: [] };
    // One folder can be written in several ways (a link, a short Windows name), so both sides are the real path.
    const own = await realOf(this.#o.root);
    const top = await realOf(folder);
    let files = 0;
    let bytes = 0;
    const folders: (Found & { readonly git: boolean })[] = [{ path: '', at: folder, git: false }];
    for (let dir = folders.pop(); dir; dir = folders.pop()) {
      this.#inTime(started);
      const { git } = dir;
      let names: string[];
      try {
        names = await readdir(dir.at);
      } catch (error) {
        if (codeOf(error) === 'ENOENT') continue;
        if (!UNREADABLE.test(codeOf(error))) throw error;
        out.missed.push(dir.path === '' ? '.' : dir.path);
        continue;
      }
      const has = (file: string): boolean => existsSync(file);
      for (let i = 0; i < names.length; i += 64) {
        const found = names.slice(i, i + 64).map((name) => ({ path: dir.path === '' ? name : `${dir.path}/${name}`, at: path.join(dir.at, name), name }));
        const entries = await Promise.all(found.map((f) => entryOf(f).catch((error: unknown) => (UNREADABLE.test(codeOf(error)) ? 'unreadable' : null))));
        for (const [n, entry] of entries.entries()) {
          const f = found[n];
          if (!f || entry === null) continue;
          if (entry === 'unreadable') out.missed.push(f.path);
          else if (entry.kind === 'folder') {
            const rebuilt = !git && (REBUILT.has(f.name) || (REBUILT_WITH[f.name] ?? []).some((mark) => has(path.join(f.at, mark))));
            if (rebuilt || path.join(top, f.path) === own) out.skipped.push(f.path);
            else {
              out.entries.push(entry);
              folders.push({ path: f.path, at: f.at, git: git || f.name === '.git' });
            }
          } else {
            out.entries.push(entry);
            files++;
            bytes += entry.size;
          }
        }
        if (files > (this.#o.maxFiles ?? MAX_FILES) || bytes > (this.#o.maxBytes ?? MAX_BYTES)) throw new Stopped('too_big');
      }
    }
    return out;
  }

  /** The hash of the file, with its copy in the store; null when it cannot be read or is gone. */
  async #copy(file: string, made: string[], started: number): Promise<string | null> {
    let from;
    try {
      from = await open(file, 'r');
    } catch (error) {
      if (codeOf(error) === 'ENOENT' || UNREADABLE.test(codeOf(error))) return null;
      throw error;
    }
    const part = path.join(this.#o.root, 'objects', `${randomUUID()}.part`);
    try {
      const hash = createHash('sha256');
      const buffer = Buffer.allocUnsafe(Math.min(CHUNK, (await from.stat()).size + 1));
      let first = await fill(from, buffer);
      hash.update(buffer.subarray(0, first));
      // A small file that is here already is not written again.
      if (first < buffer.length && existsSync(this.#object(hash.copy().digest('hex')))) return hash.digest('hex');
      this.#o.onWrite?.(file);
      made.push(part);
      const to = await open(part, 'wx', 0o600);
      try {
        while (first > 0) {
          this.#inTime(started);
          await to.writeFile(buffer.subarray(0, first));
          first = first < buffer.length ? 0 : await fill(from, buffer);
          hash.update(buffer.subarray(0, first));
        }
      } finally {
        await to.close();
      }
      const name = hash.digest('hex');
      const object = this.#object(name);
      if (existsSync(object)) await rm(part, { force: true });
      else {
        await mkdir(path.dirname(object), { recursive: true, mode: 0o700 });
        made.push(object);
        await moveInto(part, object).catch(async (error: unknown) => {
          // The same words from another file can get there first; what is there is what was wanted.
          if (!existsSync(object)) throw error;
          await rm(part, { force: true });
        });
      }
      return name;
    } finally {
      await from.close();
    }
  }

  // ---------------------------------------------------------------- putting back

  async #putBack(info: SnapshotInfo, before: readonly Entry[], now: readonly Entry[]): Promise<Omit<SnapshotRestored, 'undo'>> {
    const base = info.of === 'folder' ? info.path : path.dirname(info.path);
    const old = new Map(before.map((e) => [e.path, e]));
    const current = new Map(now.map((e) => [e.path, e]));
    const aside = new Map<string, string>();
    const notPutBack: string[] = [];
    let putBack = 0;
    await mkdir(base, { recursive: true });

    const folders = before.filter((e) => e.kind === 'folder').sort((a, b) => a.path.length - b.path.length);
    for (const e of folders) {
      const at = path.join(base, e.path);
      const there = await lstat(at).catch(() => null);
      if (there?.isDirectory()) continue;
      if (there) aside.set(e.path, await moveAside(at));
      await mkdir(at, { recursive: true });
    }
    for (const e of before) {
      if (e.kind === 'folder') continue;
      const same = current.get(e.path);
      if (same && same.kind === e.kind && same.hash === e.hash && same.to === e.to && same.mode === e.mode) continue;
      const at = path.join(base, e.path);
      try {
        if (same?.kind === 'folder' || (await lstat(at).catch(() => null))?.isDirectory()) aside.set(e.path, await moveAside(at));
        if (await this.#place(e, at)) putBack++;
        else notPutBack.push(e.path);
      } catch (error) {
        if (FULL.test(codeOf(error)) || !UNREADABLE.test(codeOf(error))) throw error;
        notPutBack.push(e.path);
      }
    }
    // A folder's own rights last, so one that cannot be written to can be filled first.
    for (const e of folders.reverse()) await chmod(path.join(base, e.path), e.mode).catch(() => undefined);

    const moved = (name: string): string => {
      for (const [from, to] of aside) if (name === from || name.startsWith(`${from}/`)) return `${slashed(path.relative(base, to))}${name.slice(from.length)}`;
      return name;
    };
    const keptNewer = now.filter((e) => e.kind !== 'folder' && (!old.has(e.path) || old.get(e.path)?.kind === 'folder')).map((e) => moved(e.path));
    return { putBack, keptNewer, notPutBack };
  }

  /** Puts a file or a link at `at`, next to it first, so nothing half written is ever there. */
  async #place(e: Entry, at: string): Promise<boolean> {
    const part = `${at}.${randomUUID().slice(0, 8)}.part`;
    try {
      if (e.kind === 'link') await symlink(e.to ?? '', part, e.toFolder ? 'junction' : 'file');
      else {
        const text = await open(this.#object(e.hash ?? ''), 'r').catch(() => null);
        if (text === null) return false;
        const hash = createHash('sha256');
        const to = await open(part, 'wx', 0o600);
        try {
          const buffer = Buffer.allocUnsafe(Math.min(CHUNK, e.size + 1));
          for (let n = await fill(text, buffer); n > 0; n = n < buffer.length ? 0 : await fill(text, buffer)) {
            hash.update(buffer.subarray(0, n));
            await to.writeFile(buffer.subarray(0, n));
          }
        } finally {
          await to.close();
          await text.close();
        }
        if (hash.digest('hex') !== e.hash) return false;
        await chmod(part, e.mode);
        await utimes(part, new Date(e.mtimeMs), new Date(e.mtimeMs));
      }
      // Windows does not replace a file that is marked read-only, nor a link to a folder.
      if (process.platform === 'win32') {
        const there = await lstat(at).catch(() => null);
        if (there?.isSymbolicLink()) await unlink(at).catch(() => rmdir(at));
        else if (there) await chmod(at, 0o666);
      }
      await moveInto(part, at);
      return true;
    } finally {
      await rm(part, { force: true });
    }
  }
}

function withoutEntries(kept: Kept | { problem: SnapshotProblem }): SnapshotTaken | { problem: SnapshotProblem } {
  if ('problem' in kept) return kept;
  const { id, files, bytes, skipped, missed } = kept;
  return { id, files, bytes, skipped, missed };
}

/** Where a path really leads; the part of it that is not there stays as it is written. */
async function realOf(at: string): Promise<string> {
  const real = await realpath(at).catch(() => null);
  if (real !== null) return real;
  const parent = path.dirname(at);
  return parent === at ? at : path.join(await realOf(parent), path.basename(at));
}

async function freeOn(root: string): Promise<number> {
  const disk = await statfs(root);
  return disk.bavail * disk.bsize;
}

/** Reads until the buffer is full or the file ends. */
async function fill(from: Awaited<ReturnType<typeof open>>, buffer: Buffer): Promise<number> {
  let size = 0;
  while (size < buffer.length) {
    const { bytesRead } = await from.read(buffer, size, buffer.length - size, null);
    if (bytesRead === 0) break;
    size += bytesRead;
  }
  return size;
}

/** Null for what is no file: a socket, a pipe, a device. */
async function entryOf({ path: name, at }: Found): Promise<Entry | null> {
  const s = await lstat(at, { bigint: true });
  const entry = { path: name, mode: Number(s.mode) & 0o7777, size: Number(s.size), changed: `${String(s.mtimeNs)}.${String(s.ctimeNs)}`, mtimeMs: Number(s.mtimeMs) };
  if (s.isDirectory()) return { ...entry, kind: 'folder', size: 0 };
  if (s.isFile()) return { ...entry, kind: 'file' };
  if (!s.isSymbolicLink()) return null;
  const toFolder = process.platform === 'win32' && (await stat(at).then((t) => t.isDirectory(), () => false));
  return { ...entry, kind: 'link', size: 0, to: await readlink(at), ...(toFolder && { toFolder: true as const }) };
}

async function moveAside(at: string): Promise<string> {
  for (let n = 1; ; n++) {
    const to = `${at}.newer${n === 1 ? '' : String(n)}`;
    if ((await lstat(to).catch(() => null)) !== null) continue;
    await moveInto(at, to);
    return to;
  }
}
