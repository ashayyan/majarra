import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MIGRATIONS,
  SafetyCopyDamagedError,
  SafetyCopyFailedError,
  SchemaTooNewError,
  ThreadStore,
  copyBeforeMigrating,
  currentVersion,
  finishOpening,
  listSafetyCopies,
  makeSafetyCopy,
  openDatabase,
  openMigrated,
  openSafetyCopy,
  runMigrations,
} from '../../src/store/index.js';
import { AT, everyRow, fullV58, rows } from './full-v58.js';

const known = MIGRATIONS.at(-1)?.version ?? 0;
const dirs: string[] = [];
/** A quote and a space in the path, as in a person's name. */
function newDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "majarra o'copy "));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The data folder of an app at version 58, with chats, a routine that is on and a goal at work. */
function v58Folder(): { dir: string; file: string } {
  const dir = newDir();
  const file = join(dir, 'majarra.db');
  const db = fullV58();
  db.prepare('VACUUM INTO ?').run(file);
  db.close();
  return { dir, file };
}
const COPY = 'majarra.before-update.v58.db';
const read = (file: string, sql: string): unknown[] => {
  // As it is: `openDatabase` would switch a copy to WAL and so change its time.
  const db = new DatabaseSync(file);
  try {
    return rows(db, sql);
  } finally {
    db.close();
  }
};
const version = (file: string): unknown => read(file, 'SELECT MAX(version) AS v FROM schema_migrations')[0];
const say = (file: string, id: string, text: string): void => void read(file, `INSERT INTO message (id, thread_id, role, text, created_at) VALUES ('${id}', 't1', 'user', '${text}', '${AT}')`);
const texts = (file: string): string[] => (read(file, 'SELECT text FROM message ORDER BY rowid') as { text: string }[]).map((r) => r.text);
/** As a newer app leaves it: one more schema version than this app knows, and a newer chat. */
function usedByNewer(file: string): void {
  read(file, `INSERT INTO schema_migrations (version, name, applied_at) VALUES (${known + 1}, 'later', '${AT}')`);
  say(file, 'new', 'Said in the newer app');
}

describe('the copy before an update', () => {
  it('a v58 database is copied once and then migrated', () => {
    const { dir, file } = v58Folder();
    const before = fullV58();
    const { db, paused } = openMigrated(file);
    expect(currentVersion(db)).toBe(known);
    expect(paused).toBeNull();
    db.close();
    expect(readdirSync(dir).sort()).toEqual([COPY, 'majarra.db']);
    expect(version(join(dir, COPY))).toEqual({ v: 58 });
    const copy = openDatabase(join(dir, COPY));
    expect(everyRow(copy)).toEqual(everyRow(before));
    copy.close();
    before.close();
  });

  it('the app of any version since then finds its own data, whole, in the copy of the update that left it behind', () => {
    for (const { version: older } of MIGRATIONS.filter((m) => m.version >= 58 && m.version < known)) {
      const app = MIGRATIONS.filter((m) => m.version <= older);
      const { dir, file } = v58Folder();
      const db = openDatabase(file);
      runMigrations(db, app);
      const before = everyRow(db);
      db.close();
      const updated = openMigrated(file);
      expect(updated.paused).toBeNull();
      expect(() => runMigrations(updated.db, app)).toThrow(SchemaTooNewError);
      updated.db.close();
      const copy = openDatabase(join(dir, `majarra.before-update.v${older}.db`));
      expect(runMigrations(copy, app)).toEqual([]);
      expect(everyRow(copy)).toEqual(before);
      copy.close();
    }
  });

  it('search in the copy still points at the right messages', () => {
    const { dir, file } = v58Folder();
    // The search index knows a message by its row number, and deleted messages leave gaps in them.
    read(file, "UPDATE message SET rowid = 700 WHERE id = 'g2'");
    read(file, "INSERT INTO message_fts (rowid, search_text, message_id) VALUES (700, 'hi', 'g2')");
    openMigrated(file).db.close();
    const found = "SELECT m.id FROM message_fts f JOIN message m ON m.rowid = f.rowid WHERE message_fts MATCH 'hi'";
    expect(read(join(dir, COPY), found)).toEqual([{ id: 'g2' }]);
  });

  it.skipIf(process.platform === 'win32')('only the person can read the copy', () => {
    const { dir, file } = v58Folder();
    openMigrated(file).db.close();
    expect(statSync(join(dir, COPY)).mode & 0o777).toBe(0o600);
  });

  it('what was only in the wal is in the copy', () => {
    const { dir, file } = v58Folder();
    // Left as after a crash: the message is in the wal, and the main file does not have it.
    const old = openDatabase(file);
    old.exec('PRAGMA wal_autocheckpoint = 0');
    old.exec(`INSERT INTO message (id, thread_id, role, text, created_at) VALUES ('w', 't1', 'user', 'Only in the wal', '${AT}')`);
    const crashed = newDir();
    for (const name of ['majarra.db', 'majarra.db-wal']) writeFileSync(join(crashed, name), readFileSync(join(dir, name)));
    old.close();
    const db = openDatabase(join(crashed, 'majarra.db'));
    expect(copyBeforeMigrating(db, join(crashed, 'majarra.db'), known)).toEqual({ kind: 'kept', file: join(crashed, COPY) });
    db.close();
    expect(texts(join(crashed, COPY))).toContain('Only in the wal');
  });

  it('a second start makes no second copy', () => {
    const { dir, file } = v58Folder();
    openMigrated(file).db.close();
    openMigrated(file).db.close();
    expect(listSafetyCopies(file)).toHaveLength(1);
    expect(readdirSync(dir)).toHaveLength(2);
  });

  it('starts that stop before the update share one copy', () => {
    const { file } = v58Folder();
    // An update that fails: a table it wants to make is there already.
    read(file, 'CREATE TABLE god_session (x)');
    for (let i = 0; i < 4; i++) expect(() => openMigrated(file)).toThrow(/Migration 59/);
    expect(listSafetyCopies(file)).toHaveLength(1);
  });

  it('a new database makes none', () => {
    const file = join(newDir(), 'majarra.db');
    openMigrated(file).db.close();
    expect(listSafetyCopies(file)).toEqual([]);
  });

  it('a full disk changes nothing in the database', () => {
    const { dir, file } = v58Folder();
    const bytes = readFileSync(file);
    const db = openDatabase(file);
    const result = copyBeforeMigrating(db, file, known, { free: () => 1000 });
    db.close();
    expect(result).toMatchObject({ kind: 'failed', why: 'disk_full' });
    expect(result.kind === 'failed' && result.needBytes).toBeGreaterThan(bytes.length);
    expect(readdirSync(dir)).toEqual(['majarra.db']);
    expect(version(file)).toEqual({ v: 58 });
    expect(texts(file)).toEqual(['Hello', 'Hi']);
  });

  it('an update whose copy cannot be made does not start, and says how much space it needs', () => {
    const { file } = v58Folder();
    let error: unknown;
    try {
      openMigrated(file, { free: () => 0 });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(SafetyCopyFailedError);
    expect((error as Error).message).toMatch(/^Majarra needs \d+ MB of free space to keep a copy of your data before it updates it\.$/);
    expect(version(file)).toEqual({ v: 58 });
    // The person may still say: update without a copy.
    openMigrated(file, { withoutCopy: true, free: () => 0 }).db.close();
    expect(version(file)).toEqual({ v: known });
    expect(listSafetyCopies(file)).toEqual([]);
  });

  it('a file that cannot get its name leaves nothing behind and the database as it was', () => {
    const { dir, file } = v58Folder();
    const db = openDatabase(file);
    const move = (from: string): void => {
      // SQLite leaves this one when the disk fills up while it writes.
      writeFileSync(`${from}-journal`, '');
      throw Object.assign(new Error('held'), { code: 'EPERM' });
    };
    expect(copyBeforeMigrating(db, file, known, { move })).toMatchObject({ kind: 'failed', why: 'other' });
    db.close();
    expect(readdirSync(dir)).toEqual(['majarra.db']);
  });

  it('a half-made copy from a start that stopped is thrown away, not used', () => {
    const { dir, file } = v58Folder();
    // 4194305 is above every process id Linux gives, and no such process runs on Windows.
    writeFileSync(join(dir, `${COPY}.4194305.part`), 'half');
    openMigrated(file).db.close();
    expect(readdirSync(dir).sort()).toEqual([COPY, 'majarra.db']);
    expect(version(join(dir, COPY))).toEqual({ v: 58 });
  });

  it('leaves the half-made copy of another Majarra that is still at it', () => {
    const { dir, file } = v58Folder();
    const theirs = `${COPY}.${process.ppid}.part`;
    writeFileSync(join(dir, theirs), 'half');
    openMigrated(file).db.close();
    expect(readdirSync(dir).sort()).toEqual([COPY, theirs, 'majarra.db'].sort());
  });

  it('a damaged copy of the same version is not trusted: a good one lands beside it', () => {
    const { dir, file } = v58Folder();
    const db = openDatabase(file);
    copyBeforeMigrating(db, file, known);
    const { mtime } = statSync(join(dir, COPY));
    writeFileSync(join(dir, COPY), readFileSync(join(dir, COPY)).fill(7, 4096, 40_000));
    utimesSync(join(dir, COPY), mtime, mtime);
    expect(copyBeforeMigrating(db, file, known)).toEqual({ kind: 'kept', file: join(dir, 'majarra.before-update.v58.2.db') });
    db.close();
    expect(texts(join(dir, 'majarra.before-update.v58.2.db'))).toEqual(['Hello', 'Hi']);
  });

  it('a copy of that version from before the person went on with the older app is kept, and a new one is made', () => {
    const { dir, file } = v58Folder();
    const db = openDatabase(file);
    copyBeforeMigrating(db, file, known);
    db.close();
    say(file, 'm', 'A month later');
    utimesSync(file, new Date(), new Date(Date.now() + 60_000));
    openMigrated(file).db.close();
    expect(texts(join(dir, COPY))).toEqual(['Hello', 'Hi']);
    expect(texts(join(dir, 'majarra.before-update.v58.2.db'))).toEqual(['Hello', 'Hi', 'A month later']);
    expect(listSafetyCopies(file).map((c) => c.file)).toEqual([join(dir, 'majarra.before-update.v58.2.db'), join(dir, COPY)]);
  });

  it('a chat erased for good stays in the copy from before that, as the delete question says', () => {
    const { dir, file } = v58Folder();
    const { db } = openMigrated(file);
    const threads = new ThreadStore(db);
    threads.markDeleted('t2', { forgetFacts: false });
    threads.erase('t2');
    expect(threads.summary('t2')).toBeNull();
    db.close();
    expect(read(join(dir, COPY), "SELECT title FROM thread WHERE id = 't2'")).toEqual([{ title: 'Second' }]);
  });

  it('keeps the three newest', () => {
    const { dir, file } = v58Folder();
    for (const [v, year] of [[30, 2021], [40, 2022], [50, 2023]] as const) {
      const old = join(dir, `majarra.before-update.v${v}.db`);
      writeFileSync(old, 'x');
      utimesSync(old, new Date(year, 1, 1), new Date(year, 1, 1));
    }
    openMigrated(file).db.close();
    expect(listSafetyCopies(file).map((c) => c.version)).toEqual([58, 50, 40]);
  });

  it('updates that stop part-way do not push out the copy the older app can open', () => {
    const { file } = v58Folder();
    for (const stop of [60, 61, 62]) {
      const db = openDatabase(file);
      expect(copyBeforeMigrating(db, file, known).kind).toBe('kept');
      const broken = MIGRATIONS.map((m) => (m.version === stop ? { ...m, up: 'this is no sql' } : m));
      expect(() => runMigrations(db, broken)).toThrow(`Migration ${stop}`);
      db.close();
    }
    openMigrated(file).db.close();
    expect(listSafetyCopies(file).map((c) => c.version).sort()).toEqual([58, 59, 60, 61]);
    // The next update starts from a whole one, so the oldest go again.
    const db = openDatabase(file);
    copyBeforeMigrating(db, file, known + 1);
    db.close();
    expect(listSafetyCopies(file).map((c) => c.version)).toEqual([known, 61, 60]);
  });

  it('a copy is not used again when newer chats waited in the wal', () => {
    const { dir, file } = v58Folder();
    const first = openDatabase(file);
    copyBeforeMigrating(first, file, known);
    first.close();
    // Another program reads, so the wal cannot be emptied and the time of the file stays the same.
    const reader = openDatabase(file);
    reader.exec('BEGIN');
    reader.prepare('SELECT COUNT(*) FROM message').get();
    say(file, 'late', 'Written later');
    const db = openDatabase(file);
    db.exec('PRAGMA busy_timeout = 0');
    expect(copyBeforeMigrating(db, file, known)).toEqual({ kind: 'kept', file: join(dir, 'majarra.before-update.v58.2.db') });
    db.close();
    reader.close();
    expect(texts(join(dir, 'majarra.before-update.v58.2.db'))).toContain('Written later');
  });

  it('a copy is not used again when the wal was emptied but the file still shows its old time', () => {
    const { dir, file } = v58Folder();
    const first = openDatabase(file);
    copyBeforeMigrating(first, file, known);
    first.close();
    const { mtime } = statSync(file);
    const db = openDatabase(file);
    db.exec(`INSERT INTO message (id, thread_id, role, text, created_at) VALUES ('late', 't1', 'user', 'Written later', '${AT}')`);
    // Windows may tell a file's new time only once it is closed.
    db.exec = (sql) => {
      DatabaseSync.prototype.exec.call(db, sql);
      utimesSync(file, mtime, mtime);
    };
    expect(copyBeforeMigrating(db, file, known)).toEqual({ kind: 'kept', file: join(dir, 'majarra.before-update.v58.2.db') });
    db.close();
    expect(texts(join(dir, 'majarra.before-update.v58.2.db'))).toContain('Written later');
  });

  it('says how much space it needs when the disk is too full to empty the wal', () => {
    const { file } = v58Folder();
    const db = openDatabase(file);
    db.exec = (sql) => {
      if (sql.includes('wal_checkpoint')) throw Object.assign(new Error('database or disk is full'), { errcode: 13 });
      DatabaseSync.prototype.exec.call(db, sql);
    };
    const result = copyBeforeMigrating(db, file, known);
    db.close();
    expect(result).toMatchObject({ kind: 'failed', why: 'disk_full' });
    expect(result.kind === 'failed' && result.needBytes).toBeGreaterThan(statSync(file).size);
  });

  it('says when the data in a copy was last changed', () => {
    const { file } = v58Folder();
    const last = new Date('2026-11-02T08:00:00.000Z');
    const db = openDatabase(file);
    utimesSync(file, last, last);
    copyBeforeMigrating(db, file, known);
    db.close();
    expect(listSafetyCopies(file)[0]?.at).toEqual(last);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a read-only folder: no copy, and nothing changes', () => {
    const { dir, file } = v58Folder();
    const db = openDatabase(file);
    chmodSync(dir, 0o500);
    try {
      expect(copyBeforeMigrating(db, file, known)).toMatchObject({ kind: 'failed', why: 'other' });
    } finally {
      chmodSync(dir, 0o700);
      db.close();
    }
  });

  it('a file that is no database is left as it is, and no copy is made', () => {
    const dir = newDir();
    const file = join(dir, 'majarra.db');
    const bytes = 'this is not a sqlite file, just text padding'.repeat(200);
    writeFileSync(file, bytes);
    expect(() => openMigrated(file)).toThrow();
    expect(readFileSync(file, 'utf8')).toBe(bytes);
    expect(readdirSync(dir)).toEqual(['majarra.db']);
  });

  it('a damaged database is not updated, because its copy would be damaged too', () => {
    const { dir, file } = v58Folder();
    // Break one table's page and keep the rest: the file still opens.
    const db = openDatabase(file);
    const page = (db.prepare("SELECT rootpage AS p FROM sqlite_master WHERE name = 'message'").get() as { p: number }).p;
    const size = (db.prepare('PRAGMA page_size').get() as { page_size: number }).page_size;
    db.close();
    const bytes = readFileSync(file);
    bytes.fill(0xff, (page - 1) * size, page * size);
    writeFileSync(file, bytes);
    expect(() => openMigrated(file)).toThrow(SafetyCopyFailedError);
    expect(version(file)).toEqual({ v: 58 });
    expect(readdirSync(dir)).toEqual(['majarra.db']);
  });
});

describe('the copy made while a window shows how far it is', () => {
  it('makes the same copy off the main thread and tells how far it is', async () => {
    const { dir, file } = v58Folder();
    const seen: number[] = [];
    expect(await makeSafetyCopy(file, { onProgress: (part) => seen.push(part) })).toEqual({ kind: 'kept', file: join(dir, COPY) });
    expect(texts(join(dir, COPY))).toEqual(['Hello', 'Hi']);
    expect(seen.at(-1)).toBe(1);
    expect(seen.every((n) => n >= 0 && n <= 1)).toBe(true);
    // The update that follows needs no other copy.
    openMigrated(file).db.close();
    expect(listSafetyCopies(file)).toHaveLength(1);
  });

  it('says when the disk is full, and needs nothing at the version it knows', async () => {
    const { file } = v58Folder();
    expect(await makeSafetyCopy(file, { free: () => 0 })).toMatchObject({ kind: 'failed', why: 'disk_full' });
    openMigrated(file, { withoutCopy: true }).db.close();
    expect(await makeSafetyCopy(file, { free: () => 0 })).toEqual({ kind: 'not_needed' });
  });
});

describe('opening the copy from before an update', () => {
  function updatedByNewer(): { dir: string; file: string; copy: string } {
    const { dir, file } = v58Folder();
    openMigrated(file).db.close();
    usedByNewer(file);
    return { dir, file, copy: join(dir, COPY) };
  }

  it('a database from a newer app is not copied, not migrated and not changed', () => {
    const { dir, file } = updatedByNewer();
    const names = readdirSync(dir);
    expect(() => openMigrated(file)).toThrow(SchemaTooNewError);
    expect(readdirSync(dir)).toEqual(names);
  });

  it('opening the copy moves the newer file and its wal aside', () => {
    const { dir, file, copy } = updatedByNewer();
    writeFileSync(`${file}-wal`, 'wal');
    writeFileSync(`${file}-shm`, 'shm');
    openSafetyCopy(file, copy);
    const aside = readdirSync(dir).filter((n) => n.startsWith('majarra.newer-'));
    const base = aside.find((n) => n.endsWith('.db')) ?? '';
    expect(aside.sort()).toEqual([base, `${base}-shm`, `${base}-wal`]);
    expect(readdirSync(dir).filter((n) => !aside.includes(n))).toEqual(['majarra.db']);
    expect(version(file)).toEqual({ v: 58 });
    rmSync(join(dir, `${base}-wal`));
    rmSync(join(dir, `${base}-shm`));
    expect(texts(join(dir, base))).toContain('Said in the newer app');
  });

  it('an app opened from the safety copy starts nothing by itself', () => {
    const { file, copy } = updatedByNewer();
    openSafetyCopy(file, copy);
    const { db, paused } = openMigrated(file);
    expect(paused).toEqual({ routines: 1, jobs: 1, messages: 0 });
    expect(rows(db, 'SELECT enabled, next_run_at FROM routine')).toEqual([{ enabled: 0, next_run_at: null }]);
    expect(rows(db, 'SELECT status FROM goal_job')).toEqual([{ status: 'blocked' }]);
    db.close();
    // Told once: what the person turns on again stays on.
    read(file, 'UPDATE routine SET enabled = 1');
    const again = openMigrated(file);
    expect(again.paused).toBeNull();
    expect(rows(again.db, 'SELECT enabled FROM routine')).toEqual([{ enabled: 1 }]);
    again.db.close();
  });

  it('a copy renamed by hand starts nothing by itself either', () => {
    const { dir, file, copy } = updatedByNewer();
    renameSync(file, join(dir, 'majarra.newer.db'));
    renameSync(copy, file);
    const { db, paused } = openMigrated(file);
    expect(paused).toEqual({ routines: 1, jobs: 1, messages: 0 });
    expect(rows(db, 'SELECT enabled, next_run_at FROM routine')).toEqual([{ enabled: 0, next_run_at: null }]);
    db.close();
  });

  it('opens a copy that the person marked read-only', () => {
    const { file, copy } = updatedByNewer();
    chmodSync(copy, 0o400);
    openSafetyCopy(file, copy);
    expect(statSync(file).mode & 0o200).toBe(0o200);
    openMigrated(file).db.close();
  });

  it('a stop between opening the copy and the pause still pauses at the next start', () => {
    const { file, copy } = updatedByNewer();
    openSafetyCopy(file, copy);
    // The update of the copy fails once, so the pause is not reached.
    read(file, 'CREATE TABLE god_session (x)');
    expect(() => openMigrated(file)).toThrow(/Migration 59/);
    read(file, 'DROP TABLE god_session');
    const { db, paused } = openMigrated(file);
    db.close();
    expect(paused).toEqual({ routines: 1, jobs: 1, messages: 0 });
  });

  it('a damaged copy is not opened and nothing moves', () => {
    const { dir, file, copy } = updatedByNewer();
    writeFileSync(copy, readFileSync(copy).fill(7, 4096, 40_000));
    const names = readdirSync(dir).sort();
    expect(() => openSafetyCopy(file, copy)).toThrow(SafetyCopyDamagedError);
    expect(readdirSync(dir).sort()).toEqual(names);
    expect(texts(file)).toContain('Said in the newer app');
  });

  it('refuses a file that is not one of its copies', () => {
    const { dir, file } = updatedByNewer();
    const other = join(dir, 'other.db');
    writeFileSync(other, readFileSync(join(dir, COPY)));
    expect(() => openSafetyCopy(file, other)).toThrow(SafetyCopyDamagedError);
    expect(existsSync(other)).toBe(true);
  });

  it.each([0, 1, 2, 3, 4])('a file held at step %i puts everything back', (held) => {
    const { dir, file, copy } = updatedByNewer();
    writeFileSync(`${file}-wal`, '');
    writeFileSync(`${file}-shm`, '');
    const names = readdirSync(dir).sort();
    let n = 0;
    const move = (from: string, to: string): void => {
      if (n++ === held) throw Object.assign(new Error('held'), { code: 'EBUSY' });
      renameSync(from, to);
    };
    expect(() => openSafetyCopy(file, copy, { move })).toThrow('held');
    expect(readdirSync(dir).sort()).toEqual(names);
    expect(texts(file)).toContain('Said in the newer app');
  });

  it.each([
    [0, 'old'],
    [1, 'old'],
    [2, 'new'],
    [3, 'new'],
    [4, 'new'],
    [5, 'new'],
  ])('a stop after step %i leaves a whole copy, in the %s state', (steps, outcome) => {
    const { dir, file, copy } = updatedByNewer();
    writeFileSync(`${file}-wal`, '');
    writeFileSync(`${file}-shm`, '');
    let n = 0;
    // After the stop nothing moves any more, so not even the way back.
    const move = (from: string, to: string): void => {
      if (n++ >= steps) throw new Error('stopped');
      renameSync(from, to);
    };
    try {
      openSafetyCopy(file, copy, { move });
    } catch {
      // The stop.
    }
    finishOpening(file);
    const aside = readdirSync(dir).filter((name) => /^majarra\.newer-.*\.db$/.test(name));
    if (aside.length === 0) {
      // The old state: the newer database in place, the copy still offered.
      expect(texts(file)).toContain('Said in the newer app');
      expect(listSafetyCopies(file).map((c) => c.file)).toEqual([copy]);
      expect(outcome).toBe('old');
    } else {
      // The new state: the copy in place, the newer database whole beside it.
      expect(version(file)).toEqual({ v: 58 });
      expect(texts(join(dir, aside[0] ?? ''))).toContain('Said in the newer app');
      expect(outcome).toBe('new');
    }
    expect(readdirSync(dir).filter((name) => name.includes('opening'))).toEqual([]);
    expect(openMigratedOrNewer(file)).toBe(aside.length === 0 ? 'newer' : 'opened');
  });

  const openMigratedOrNewer = (file: string): string => {
    try {
      openMigrated(file).db.close();
      return 'opened';
    } catch (error) {
      if (error instanceof SchemaTooNewError) return 'newer';
      throw error;
    }
  };

  it('lists nothing where there is no folder or only other files', () => {
    const dir = newDir();
    expect(listSafetyCopies(join(dir, 'gone', 'majarra.db'))).toEqual([]);
    mkdirSync(join(dir, 'majarra.before-update.v3.db'));
    writeFileSync(join(dir, 'majarra.before-update.vx.db'), '');
    writeFileSync(join(dir, `${COPY}.12.part`), '');
    expect(listSafetyCopies(join(dir, 'majarra.db'))).toEqual([]);
  });

  it('offers the copy of the last update first', () => {
    const { dir, file } = v58Folder();
    openMigrated(file).db.close();
    const old = join(dir, 'majarra.before-update.v40.db');
    writeFileSync(old, 'x');
    utimesSync(old, new Date(2020, 1, 1), new Date(2020, 1, 1));
    expect(listSafetyCopies(file).map((c) => c.version)).toEqual([58, 40]);
  });
});
