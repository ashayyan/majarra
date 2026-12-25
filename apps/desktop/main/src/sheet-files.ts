import { constants } from 'node:fs';
import * as disk from 'node:fs/promises';
import path from 'node:path';
import type { DeskProblem } from '@majarra/core';
import { SHEET_EXTENSIONS, SHEET_FILE_BYTES_MAX } from '@majarra/shared';
import { sha256, type SheetOriginals } from './sheet-originals.js';

/** Spreadsheet files on the disk: where one really is, and how it is written without losing what was there. */

export type SheetFs = Pick<typeof disk, 'lstat' | 'realpath' | 'readFile' | 'open' | 'access'>;
export type SheetKind = (typeof SHEET_EXTENSIONS)[number];

export interface Stamp {
  readonly size: number;
  readonly mtimeMs: number;
}
/** A file by its real path. `key` is one for each file, whatever way it was named. */
export interface SheetPlace {
  readonly path: string;
  readonly key: string;
  readonly name: string;
}
export interface FileNow {
  readonly bytes: Uint8Array;
  readonly hash: string;
  readonly stamp: Stamp;
}
export type Written = { readonly ok: true; readonly hash: string; readonly stamp: Stamp } | DeskProblem;

export const refuse = (problem: DeskProblem['problem'], detail?: string): DeskProblem => ({ ok: false, problem, ...(detail !== undefined && { detail }) });

export function sheetKindOf(name: string): SheetKind | null {
  const extension = path.extname(name).slice(1).toLowerCase();
  return SHEET_EXTENSIONS.find((e) => e === extension) ?? null;
}

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

/** Why the disk said no, in the words the person reads. */
export function diskProblem(error: unknown): DeskProblem {
  const code = codeOf(error);
  if (code === 'ENOENT' || code === 'ENOTDIR') return refuse('gone');
  if (code === 'EBUSY' || code === 'ETXTBSY') return refuse('open_elsewhere', 'It is open in another program. Close it there, or save a copy.');
  if (code === 'ENOSPC' || code === 'EDQUOT') return refuse('unwritable', 'The disk is full.');
  return refuse('unwritable');
}

function failed(error: unknown, now: string): DeskProblem {
  const { problem, detail = 'It could not be written.' } = diskProblem(error);
  return refuse(problem, `${detail} ${now}`);
}
const damaged = (error: unknown): DeskProblem => failed(error, 'The file is damaged. Use Go back to the original.');
const MOVED = 'The path leads to another place now.';

/** Links are followed only when a file is opened, never when it is written. */
const READ_AND_WRITE = constants.O_RDWR | (constants.O_NOFOLLOW ?? 0);

async function readAll(file: disk.FileHandle): Promise<Buffer> {
  const { size } = await file.stat();
  const bytes = Buffer.alloc(size);
  let at = 0;
  while (at < size) {
    const { bytesRead } = await file.read(bytes, at, size - at, at);
    if (bytesRead === 0) break;
    at += bytesRead;
  }
  return bytes.subarray(0, at);
}

/** Puts these bytes in the file and proves that they are there. */
async function put(file: disk.FileHandle, bytes: Uint8Array): Promise<void> {
  let at = 0;
  while (at < bytes.byteLength) at += (await file.write(bytes, at, bytes.byteLength - at, at)).bytesWritten;
  await file.truncate(bytes.byteLength);
  await file.sync();
  if (!(await readAll(file)).equals(bytes)) throw new Error('the file does not hold what was written');
}

export class SheetFiles {
  readonly #turns = new Map<string, Promise<unknown>>();

  constructor(
    private readonly originals: SheetOriginals,
    private readonly fs: SheetFs = disk,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  place(real: string): SheetPlace {
    return { path: real, key: this.platform === 'win32' ? real.toLowerCase() : real, name: path.basename(real) };
  }

  /** The file a path leads to, when it is a spreadsheet that is not too large. */
  async find(asked: string): Promise<SheetPlace | DeskProblem> {
    try {
      const real = await this.fs.realpath(asked);
      const stat = await this.fs.lstat(real);
      if (!stat.isFile()) return refuse('unreadable');
      if (sheetKindOf(real) === null) return refuse('not_supported');
      return stat.size > SHEET_FILE_BYTES_MAX ? refuse('too_large') : this.place(real);
    } catch (error) {
      return codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR' ? refuse('gone') : refuse('unreadable');
    }
  }

  /** What the file holds. One that a write of Majarra's left damaged is as it was before that write. */
  read(place: SheetPlace): Promise<FileNow | DeskProblem> {
    return this.#inTurn(place, async () => {
      try {
        const { size, mtimeMs } = await this.fs.lstat(place.path);
        if (size > SHEET_FILE_BYTES_MAX) return refuse('too_large');
        const found = await this.fs.readFile(place.path);
        const bytes = await this.originals.meant(place.key, found);
        const stamp = { size, mtimeMs };
        // A disk that does not take it now is asked again at the next read or write.
        const mended = bytes !== found && (await this.#open(place, (file) => this.#mend(place, file, bytes)).catch(() => null));
        return { bytes, hash: sha256(bytes), stamp: mended ? ((await this.stamp(place)) ?? stamp) : stamp };
      } catch (error) {
        const why = diskProblem(error);
        return why.problem === 'unwritable' ? refuse('unreadable') : why;
      }
    });
  }

  /** The size and time of a file; null when it is not there. */
  async stamp({ path: at }: SheetPlace): Promise<Stamp | null> {
    const stat = await this.fs.lstat(at).catch(() => null);
    return stat && { size: stat.size, mtimeMs: stat.mtimeMs };
  }

  async writable({ path: at }: SheetPlace): Promise<boolean> {
    return this.fs.access(at, constants.W_OK).then(
      () => true,
      () => false,
    );
  }

  moved(from: SheetPlace, to: SheetPlace): Promise<void> {
    return this.originals.moved(from.key, to.key);
  }

  original({ key }: SheetPlace): Promise<Uint8Array | null> {
    return this.originals.get(key);
  }

  /**
   * Writes into the file that is there, so its permissions and the mark Windows puts on a file from
   * the internet stay. The file as it was is kept first, and put back when anything fails, or later
   * when the app ends halfway. `hash` is what the file must still hold; null writes over whatever is
   * there.
   */
  write(place: SheetPlace, bytes: Uint8Array, hash: string | null): Promise<Written> {
    const { path: at, key } = place;
    return this.#inTurn(place, () =>
      this.#open(place, async (file): Promise<Written> => {
        const found = await readAll(file);
        const before = await this.originals.meant(key, found);
        if (hash !== null && sha256(before) !== hash) return refuse('changed');
        try {
          if (before !== found) await this.#mend(place, file, before);
          await this.originals.begin(key, path.extname(at).slice(1).toLowerCase(), before, bytes);
        } catch (error) {
          return before === found ? diskProblem(error) : damaged(error);
        }
        try {
          await put(file, bytes);
        } catch (error) {
          return this.#mend(place, file, before).then(
            () => failed(error, 'The file is as it was before.'),
            () => damaged(error),
          );
        }
        const now = sha256(bytes);
        await this.#ended(key, now);
        const { size, mtimeMs } = await file.stat();
        return { ok: true, hash: now, stamp: { size, mtimeMs } };
      }).catch(diskProblem),
    );
  }

  /** Puts back what a write that did not end wrote over. */
  async #mend({ key }: SheetPlace, file: disk.FileHandle, before: Uint8Array): Promise<true> {
    await put(file, before);
    await this.#ended(key, sha256(before));
    return true;
  }

  /** The file is right already. What cannot be noted now is seen from its bytes the next time. */
  #ended(key: string, hash: string): Promise<void> {
    return this.originals.wrote(key, hash).catch(() => undefined);
  }

  /** Works on the file itself, unless the path leads to another one now. */
  async #open<T>({ path: at }: SheetPlace, work: (file: disk.FileHandle) => Promise<T>): Promise<T | DeskProblem> {
    const there = await this.fs.lstat(at);
    if (!there.isFile() || (await this.fs.realpath(at)) !== at) return refuse('unwritable', MOVED);
    const file = await this.fs.open(at, READ_AND_WRITE);
    try {
      return (await file.stat()).ino === there.ino ? await work(file) : refuse('unwritable', MOVED);
    } finally {
      await file.close().catch(() => undefined);
    }
  }

  /** One at a time for each file: nothing reads or writes one that is half written. */
  #inTurn<T>({ key }: SheetPlace, work: () => Promise<T>): Promise<T> {
    const done = (this.#turns.get(key) ?? Promise.resolve()).then(work);
    const settled = done.then(
      () => undefined,
      () => undefined,
    );
    this.#turns.set(key, settled);
    void settled.then(() => {
      if (this.#turns.get(key) === settled) this.#turns.delete(key);
    });
    return done;
  }
}
