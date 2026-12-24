import { chmodSync, closeSync, existsSync, fsyncSync, openSync, readdirSync, rmSync, statSync, statfsSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { moveIntoNow } from '../workspace-tools/move-into.js';
import { openDatabase } from './db.js';
import { hasMark, setMark } from './file-marks.js';
import { MIGRATIONS, SchemaTooNewError, currentVersion, runMigrations } from './migrations.js';
import { pauseEverything, type Paused } from './pause-everything.js';

/**
 * A copy of the database from before an update, so an update never locks the person out of the
 * older app. An app that finds a database from a newer one can open that copy; the newer database
 * is moved aside and never deleted. docs/BACKUP.md has the same steps by hand.
 *
 * Files beside `majarra.db`:
 * - `majarra.before-update.v58.db`: the copy. A second one of the same version, made because the
 *   data had changed since, is `.v58.2.db`. Its time is when the data in it was last changed. It is
 *   marked, so `openMigrated` pauses it whoever gave it the name `majarra.db`.
 * - `<copy>.<process id>.part`: a copy being made. Never offered and never opened.
 * - `<copy>.opening-<time>`: a copy on its way to become `majarra.db` (see `finishOpening`).
 * - `majarra.newer-<time>.db`: the newer database that was moved aside.
 */

/**
 * So many copies stay; older ones are removed once a new one is whole. None is removed while an
 * update has stopped part-way: the oldest may be the only one that the older app can open.
 */
const KEEP = 3;
/** A `.part` file this old is not being written any more, whichever process has its number now. */
const PART_AGE_MS = 24 * 60 * 60_000;
/** Room an update itself needs beside the copy: a quarter of the database, and never under this. */
const SPARE_BYTES = 50_000_000;
/** How often a held file is tried again; each try waits up to a fifth of a second. */
const HELD_TRIES = 10;
const PROGRESS_MS = 200;

export interface SafetyCopy {
  readonly file: string;
  /** The schema version of the data in it. */
  readonly version: number;
  /** When the data in it was last changed. */
  readonly at: Date;
}

export interface SafetyCopyFailure {
  readonly kind: 'failed';
  readonly why: 'disk_full' | 'other';
  readonly needBytes: number;
}

export type SafetyCopyResult = { readonly kind: 'not_needed' } | { readonly kind: 'kept'; readonly file: string } | SafetyCopyFailure;

type Move = (from: string, to: string) => void;

export interface SafetyCopyDeps {
  /** Free bytes for this user in a folder. */
  readonly free?: (dir: string) => number;
  readonly move?: Move;
}

/** What to tell the person, in the app's question and in the server's log. */
export const safetyCopyWords = ({ why, needBytes }: Pick<SafetyCopyFailure, 'why' | 'needBytes'>): string =>
  why === 'disk_full'
    ? `Majarra needs ${Math.ceil(needBytes / 1e6)} MB of free space to keep a copy of your data before it updates it.`
    : 'Majarra could not keep a copy of your data before it updates it.';

/** The database was not updated, because no copy of it could be made first. */
export class SafetyCopyFailedError extends Error {
  constructor(readonly failure: SafetyCopyFailure) {
    super(safetyCopyWords(failure));
    this.name = 'SafetyCopyFailedError';
  }
}

/** This copy cannot be opened; nothing was moved. */
export class SafetyCopyDamagedError extends Error {
  constructor(options?: ErrorOptions) {
    super('This copy is damaged', options);
    this.name = 'SafetyCopyDamagedError';
  }
}

/** Windows refuses to rename a file while a virus scanner reads it, and a scanner reads every new one. */
const moveHeld: Move = (from, to) => {
  for (let n = 1; ; n++) {
    try {
      moveIntoNow(from, to);
      return;
    } catch (error) {
      if (process.platform !== 'win32' || n === HELD_TRIES) throw error;
    }
  }
};

const nameOf = (dbFile: string): string => path.parse(dbFile).name;

function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isFile() ? [e.name] : []));
  } catch {
    return [];
  }
}

interface FoundCopy extends SafetyCopy {
  /** 1 for `.v58.db`, 2 for `.v58.2.db`. */
  readonly number: number;
}

function findCopies(dbFile: string): FoundCopy[] {
  const dir = path.dirname(dbFile);
  const start = `${nameOf(dbFile)}.before-update.`;
  return namesIn(dir)
    .flatMap((name): FoundCopy[] => {
      const m = name.startsWith(start) ? /^v(\d+)(?:\.(\d+))?\.db$/.exec(name.slice(start.length)) : null;
      if (m === null) return [];
      const file = path.join(dir, name);
      try {
        return [{ file, version: Number(m[1]), number: Number(m[2] ?? 1), at: new Date(Math.round(statSync(file).mtimeMs)) }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.at.getTime() - a.at.getTime() || b.version - a.version || b.number - a.number);
}

/** The copies beside the database, newest first. Whether one is whole shows when it is opened. */
export function listSafetyCopies(dbFile: string): SafetyCopy[] {
  return findCopies(dbFile).map(({ file, version, at }) => ({ file, version, at }));
}

function isRunning(pid: number): boolean {
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Removes a file that is of no use to anyone. One that is held is removed at a later start. */
function drop(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch {
    // Held by another program.
  }
}

/** Removes the `.part` files of starts that stopped, so their space is free for the copy made now. */
function dropOldParts(dbFile: string): void {
  const dir = path.dirname(dbFile);
  const start = `${nameOf(dbFile)}.before-update.`;
  for (const name of namesIn(dir)) {
    const m = name.startsWith(start) ? /\.(\d+)\.part(?:-(?:journal|wal|shm))?$/.exec(name) : null;
    if (m === null) continue;
    const file = path.join(dir, name);
    const made = statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (Date.now() - made > PART_AGE_MS || !isRunning(Number(m[1]))) drop(file);
  }
}

const sizeOf = (file: string): number => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

const freeIn = (dir: string): number => {
  try {
    const { bavail, bsize } = statfsSync(dir);
    return bavail * bsize;
  } catch {
    // Some network drives do not say. A full one is noticed while the copy is written.
    return Number.POSITIVE_INFINITY;
  }
};

/** Puts the bytes on the disk itself, so a power cut after the rename cannot leave an empty file. */
function settle(file: string, flags: 'r' | 'r+'): void {
  const fd = openSync(file, flags);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function settleFolder(dir: string): void {
  if (process.platform === 'win32') return;
  try {
    settle(dir, 'r');
  } catch {
    // Not every file system can; the file itself is written.
  }
}

/** One statement on one file: the two steps of a copy that take long on a large database. */
interface SlowStep {
  readonly file: string;
  readonly sql: string;
  readonly params: readonly string[];
}
type Row = Record<string, unknown> | undefined;

const isFull = (error: unknown): boolean => {
  const { errcode, code } = error as { errcode?: number; code?: string };
  return errcode === 13 || code === 'ENOSPC' || code === 'EDQUOT';
};

/** Whole, and at the version its name says. */
function* isGood(file: string, version: number): Generator<SlowStep, boolean, Row> {
  try {
    if ((yield { file, sql: 'PRAGMA quick_check(1)', params: [] })?.['quick_check'] !== 'ok') return false;
    return (yield { file, sql: 'SELECT MAX(version) AS v FROM schema_migrations', params: [] })?.['v'] === version;
  } catch {
    return false;
  }
}

function askForPause(file: string): void {
  const db = new DatabaseSync(file);
  try {
    setMark(db, 'pause', true);
  } finally {
    db.close();
  }
}

/** Makes the copy. The slow steps are handed out, so they can run here or off the main thread. */
function* copying(db: DatabaseSync, dbFile: string, known: number, deps: SafetyCopyDeps): Generator<SlowStep, SafetyCopyResult, Row> {
  const { free = freeIn, move = moveHeld } = deps;
  const from = currentVersion(db);
  if (from === 0 || from >= known) return { kind: 'not_needed' };
  const dir = path.dirname(dbFile);
  const needed = (): number => {
    const size = sizeOf(dbFile) + sizeOf(`${dbFile}-wal`);
    return size + Math.max(SPARE_BYTES, size / 4);
  };
  let needBytes = needed();
  let part: string | null = null;
  try {
    dropOldParts(dbFile);
    const wal = statSync(`${dbFile}-wal`, { throwIfNoEntry: false });
    // What waits in the wal goes into the file. A full disk refuses that; a reader leaves it undone.
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    let { mtime } = statSync(dbFile);
    const same = findCopies(dbFile).filter((c) => c.version === from);
    if (wal !== undefined && wal.size > 0) {
      // Something was written, and the file's own time may not say so: not while a reader holds it
      // up, and on Windows perhaps not before it is closed.
      if (wal.mtimeMs > mtime.getTime()) mtime = wal.mtime;
    } else {
      for (const copy of same) {
        // Nothing was written since it was made: a start that stopped before the update.
        if (Math.abs(copy.at.getTime() - mtime.getTime()) < 2 && (yield* isGood(copy.file, from))) return { kind: 'kept', file: copy.file };
      }
    }

    needBytes = needed();
    if (free(dir) < needBytes) return { kind: 'failed', why: 'disk_full', needBytes };

    const number = Math.max(0, ...same.map((c) => c.number)) + 1;
    const file = path.join(dir, `${nameOf(dbFile)}.before-update.v${from}${number === 1 ? '' : `.${number}`}.db`);
    part = `${file}.${process.pid}.part`;
    // Made empty first, so nobody else can read it at any moment. SQLite fills an empty file.
    writeFileSync(part, '', { flag: 'wx', mode: 0o600 });
    yield { file: dbFile, sql: 'VACUUM INTO ?', params: [part] };
    askForPause(part);
    if (!(yield* isGood(part, from))) throw new Error('The copy is not whole');
    utimesSync(part, mtime, mtime);
    settle(part, 'r+');
    // Another Majarra on the same data may have been faster; its copy is of the same moment.
    if (existsSync(file)) return { kind: 'kept', file };
    move(part, file);
    part = null;
    settleFolder(dir);
    if (!hasMark(db, 'updating')) for (const old of findCopies(dbFile).filter((c) => c.file !== file).slice(KEEP - 1)) drop(old.file);
    return { kind: 'kept', file };
  } catch (error) {
    return { kind: 'failed', why: isFull(error) ? 'disk_full' : 'other', needBytes };
  } finally {
    if (part !== null) for (const end of ['', '-journal', '-wal', '-shm']) drop(`${part}${end}`);
  }
}

function runHere({ file, sql, params }: SlowStep): Row {
  const db = new DatabaseSync(file, { timeout: 5_000 });
  try {
    return db.prepare(sql).get(...params) as Row;
  } finally {
    db.close();
  }
}

function runAllHere<T>(steps: Generator<SlowStep, T, Row>): T {
  let next = steps.next();
  while (!next.done) {
    let row: Row;
    try {
      row = runHere(next.value);
    } catch (error) {
      next = steps.throw(error);
      continue;
    }
    next = steps.next(row);
  }
  return next.value;
}

/** The same as `runHere`. As text, because the app is bundled into one file and has no second one to start. */
const WORKER = `
const { DatabaseSync } = require('node:sqlite');
const { parentPort, workerData: step } = require('node:worker_threads');
let answer;
try {
  const db = new DatabaseSync(step.file, { timeout: 5000 });
  try {
    const row = db.prepare(step.sql).get(...step.params);
    answer = { row: row && { ...row } };
  } finally {
    db.close();
  }
} catch (error) {
  answer = { errcode: error.errcode ?? 1 };
}
parentPort.postMessage(answer);
`;

function runAside(step: SlowStep): Promise<Row> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER, { eval: true, execArgv: [], workerData: step });
    worker.once('message', ({ row, errcode }: { row?: Row; errcode?: number }) =>
      errcode === undefined ? resolve(row) : reject(Object.assign(new Error('SQLite refused the step'), { errcode })),
    );
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('The step ended without an answer')));
  });
}

/**
 * Keeps a copy of a database that is about to be updated from an older version. An empty database
 * and one that is up to date need none. When it fails the database is as it was, and the caller
 * must not migrate it unless the person says so.
 */
export function copyBeforeMigrating(db: DatabaseSync, dbFile: string, known: number, deps: SafetyCopyDeps = {}): SafetyCopyResult {
  return runAllHere(copying(db, dbFile, known, deps));
}

/**
 * The same copy, made off the main thread so a window can show how far it is: `onProgress` gets 0
 * to 1 and the size of the database, and is not called when no copy is needed. Finishes a stopped
 * `openSafetyCopy` first, as `openMigrated` does. Call `openMigrated` with `withoutCopy` next.
 */
export async function makeSafetyCopy(
  dbFile: string,
  { onProgress, ...deps }: SafetyCopyDeps & { readonly onProgress?: (part: number, bytes: number) => void } = {},
): Promise<SafetyCopyResult> {
  finishOpening(dbFile);
  const db = openDatabase(dbFile);
  try {
    const steps = copying(db, dbFile, MIGRATIONS.at(-1)?.version ?? 0, deps);
    let next = steps.next();
    while (!next.done) {
      const step = next.value;
      const target = step.params[0];
      const size = sizeOf(dbFile);
      const tell = (part: number): void => void (target !== undefined && onProgress?.(Math.min(1, part), size));
      tell(0);
      const timer = setInterval(() => target !== undefined && tell(sizeOf(target) / size), PROGRESS_MS);
      let row: Row;
      try {
        row = await runAside(step);
      } catch (error) {
        next = steps.throw(error);
        continue;
      } finally {
        clearInterval(timer);
      }
      tell(1);
      next = steps.next(row);
    }
    return next.value;
  } finally {
    db.close();
  }
}

/** What SQLite keeps beside a database: they belong to that file and to no other. */
const BESIDE = ['-wal', '-shm'] as const;
const OPENING = '.opening-';
const newerName = (dbFile: string, stamp: string): string => path.join(path.dirname(dbFile), `${nameOf(dbFile)}.newer-${stamp}.db`);

/**
 * Puts a copy in the place of a database that this app cannot open because a newer one used it.
 * The newer database is moved aside with its wal and never deleted. The caller has closed it.
 * Everything in the copy is paused once `openMigrated` opens it.
 *
 * All of it is renames, so it needs no space. The first one gives the copy a name that says it is
 * being opened and which name the newer database gets, so `finishOpening` can go on or go back.
 */
export function openSafetyCopy(dbFile: string, copy: string, { move = moveHeld }: Pick<SafetyCopyDeps, 'move'> = {}): void {
  const found = findCopies(dbFile).find((c) => c.file === copy);
  if (found === undefined || !runAllHere(isGood(copy, found.version))) throw new SafetyCopyDamagedError();
  // A person may mark a backup read-only, and Majarra has to write in its database.
  chmodSync(copy, 0o600);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const opening = `${copy}${OPENING}${stamp}`;
  const newer = newerName(dbFile, stamp);
  const back: (() => void)[] = [];
  const step = (from: string, to: string): void => {
    move(from, to);
    back.unshift(() => move(to, from));
  };
  try {
    step(copy, opening);
    step(dbFile, newer);
    for (const end of BESIDE) if (existsSync(`${dbFile}${end}`)) step(`${dbFile}${end}`, `${newer}${end}`);
    step(opening, dbFile);
  } catch (error) {
    try {
      for (const undo of back) undo();
    } catch {
      // Held as well: `finishOpening` ends it at the next start, one way or the other.
    }
    throw error;
  }
  settleFolder(path.dirname(dbFile));
}

/**
 * Ends an `openSafetyCopy` that was stopped in the middle. While the newer database is still in its
 * place nothing has happened yet, so the copy gets its name back and the person is asked again.
 * Once it was moved aside, the copy goes into its place. Call it before the database is opened: a
 * missing file would be made new and empty.
 */
export function finishOpening(dbFile: string): void {
  const dir = path.dirname(dbFile);
  const start = `${nameOf(dbFile)}.before-update.`;
  for (const name of namesIn(dir)) {
    const at = name.startsWith(start) ? name.indexOf(OPENING) : -1;
    if (at === -1) continue;
    const opening = path.join(dir, name);
    if (existsSync(dbFile)) {
      const copy = path.join(dir, name.slice(0, at));
      try {
        if (!existsSync(copy)) moveHeld(opening, copy);
      } catch {
        // Held: the database in place is whole, so the start goes on.
      }
      continue;
    }
    const newer = newerName(dbFile, name.slice(at + OPENING.length));
    for (const end of BESIDE) if (existsSync(`${dbFile}${end}`)) moveHeld(`${dbFile}${end}`, `${newer}${end}`);
    moveHeld(opening, dbFile);
    settleFolder(dir);
  }
}

export interface OpenedDatabase {
  readonly db: DatabaseSync;
  /** What was paused because this database was put back from a copy; null on an ordinary start. */
  readonly paused: Paused | null;
}

/**
 * Opens a database file for the app or the server: a copy first, then the migrations, then the
 * pause of a database put back from a copy. Throws SchemaTooNewError, SafetyCopyFailedError, or
 * what SQLite says; then nothing was migrated beyond the last whole version, and the file is closed.
 */
export function openMigrated(dbFile: string, { withoutCopy = false, ...deps }: SafetyCopyDeps & { readonly withoutCopy?: boolean } = {}): OpenedDatabase {
  finishOpening(dbFile);
  const db = openDatabase(dbFile);
  try {
    const known = MIGRATIONS.at(-1)?.version ?? 0;
    const from = currentVersion(db);
    if (from > known) throw new SchemaTooNewError(from, known);
    if (!withoutCopy) {
      const made = copyBeforeMigrating(db, dbFile, known, deps);
      if (made.kind === 'failed') throw new SafetyCopyFailedError(made);
    }
    runMigrations(db);
    return { db, paused: hasMark(db, 'pause') ? pauseEverything(db) : null };
  } catch (error) {
    db.close();
    throw error;
  }
}
