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

  async read({ path: at }: SheetPlace): Promise<FileNow | DeskProblem> {
    try {
      const { size, mtimeMs } = await this.fs.lstat(at);
      if (size > SHEET_FILE_BYTES_MAX) return refuse('too_large');
      const bytes = await this.fs.readFile(at);
      return { bytes, hash: sha256(bytes), stamp: { size, mtimeMs } };
    } catch (error) {
      const why = diskProblem(error);
      return why.problem === 'unwritable' ? refuse('unreadable') : why;
    }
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
   * the internet stay. The file as it was is kept first, and put back when anything fails. `hash` is
   * what the file must still hold; null writes over whatever is there.
   */
  async write({ path: at, key }: SheetPlace, bytes: Uint8Array, hash: string | null): Promise<Written> {
    let file: disk.FileHandle | undefined;
    try {
      const there = await this.fs.lstat(at);
      if (!there.isFile() || (await this.fs.realpath(at)) !== at) return refuse('unwritable', 'The path leads to another place now.');
      file = await this.fs.open(at, READ_AND_WRITE);
      if ((await file.stat()).ino !== there.ino) return refuse('unwritable', 'The path leads to another place now.');
      const before = await readAll(file);
      if (hash !== null && sha256(before) !== hash) return refuse('changed');
      await this.originals.keep(key, path.extname(at).slice(1).toLowerCase(), before);
      try {
        await put(file, bytes);
      } catch (error) {
        const { problem, detail = 'It could not be written.' } = diskProblem(error);
        const back = await put(file, before).then(
          () => 'The file is as it was before.',
          () => 'The file is damaged. Use Go back to the original.',
        );
        return refuse(problem, `${detail} ${back}`);
      }
      const now = sha256(bytes);
      await this.originals.wrote(key, now);
      const { size, mtimeMs } = await file.stat();
      return { ok: true, hash: now, stamp: { size, mtimeMs } };
    } catch (error) {
      return diskProblem(error);
    } finally {
      await file?.close().catch(() => undefined);
    }
  }
}
