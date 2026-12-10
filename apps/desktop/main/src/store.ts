import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { ThreadStore, openDatabase, runMigrations } from '@majarra/core';

export const DB_FILE_NAME = 'majarra.db';

export interface AppStore {
  threads: ThreadStore;
  close(): void;
}

/**
 * Open (or create) the app database in the per-user data folder and bring its schema up to date.
 * Throws on a corrupt file, a failed migration or a schema from a newer app, so the caller can
 * stop instead of running on an empty or half-migrated store.
 */
export function openAppStore(dataDir: string): AppStore {
  mkdirSync(dataDir, { recursive: true });
  const db = openDatabase(path.join(dataDir, DB_FILE_NAME));
  try {
    runMigrations(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return { threads: new ThreadStore(db), close: () => db.close() };
}
