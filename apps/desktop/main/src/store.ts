import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { BotFiles, BotPcApps, BotStore, RoomStore, ThreadStore, ensureStarterTeam, openMigrated, type OpenedDatabase, type Redactor } from '@majarra/core';

export const DB_FILE_NAME = 'majarra.db';

export interface AppStore {
  /** The open connection, for the orchestrator's run and usage rows. */
  db: DatabaseSync;
  threads: ThreadStore;
  /** Bots (P2-B1). */
  bots: BotStore;
  /** Rooms (P2-B2). */
  rooms: RoomStore;
  /** The PC apps each bot may use (P11-B10), off by default. */
  pcApps: BotPcApps;
  /** Files each bot remembers (P12-M1b): references only. */
  botFiles: BotFiles;
  /** What was paused because the database was put back from a copy; null on an ordinary start. */
  paused: OpenedDatabase['paused'];
  close(): void;
}

/**
 * Open (or create) the app database in the per-user data folder and bring its schema up to date,
 * after keeping a copy of it. Throws on a corrupt file, a copy that cannot be made, a failed
 * migration or a schema from a newer app, so the caller can stop instead of running on an empty or
 * half-migrated store. `startStore` asks the person what to do then.
 */
export function openAppStore(dataDir: string, options: { redactor?: Redactor; withoutCopy?: boolean } = {}): AppStore {
  mkdirSync(dataDir, { recursive: true });
  const { db, paused } = openMigrated(path.join(dataDir, DB_FILE_NAME), { withoutCopy: options.withoutCopy ?? false });
  // P4-B3: tool.get and tool row targets leave main redacted.
  const threads = new ThreadStore(db, options.redactor ? { redactor: options.redactor } : {});
  return { db, threads, bots: new BotStore(db), rooms: new RoomStore(db), pcApps: new BotPcApps(db), botFiles: new BotFiles(db), paused, close: () => db.close() };
}

/**
 * P2-B6: on a fresh database, create the starter team (General, Researcher, Computer operator and
 * one room). Once per database, never again, even after every bot is
 * deleted. Never throws: the app runs without the team, and the failure is logged by event only.
 */
export function seedStarterTeam(store: AppStore, log: (entry: { event: 'starter-team-failed' }) => void): void {
  try {
    ensureStarterTeam(store.db, store.bots);
  } catch {
    log({ event: 'starter-team-failed' });
  }
}
