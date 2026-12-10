import { DatabaseSync } from 'node:sqlite';

/** How long a writer waits for another connection's lock before failing, in ms. */
const BUSY_TIMEOUT_MS = 5_000;

/**
 * Open the app database with the settings every connection needs:
 * WAL for concurrent readers, foreign keys enforced, and a busy timeout.
 * Uses Node's built-in SQLite (Electron 45 ships Node 24), so there is no native module to rebuild.
 */
export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: true, timeout: BUSY_TIMEOUT_MS });
  try {
    // The first real read happens here, so a corrupt file fails on this line.
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA foreign_keys = ON;');
  } catch (error) {
    // Release the handle, or Windows keeps the file locked and it cannot be moved or repaired.
    db.close();
    throw error;
  }
  return db;
}
