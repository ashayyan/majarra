import { mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  SafetyCopyDamagedError,
  SchemaTooNewError,
  listSafetyCopies,
  makeSafetyCopy,
  openSafetyCopy,
  type OpenedDatabase,
  type Redactor,
  type SafetyCopy,
  type SafetyCopyFailure,
} from '@majarra/core';
import type { Logger } from './log.js';
import { DB_FILE_NAME, openAppStore, type AppStore } from './store.js';

/** What main asks and shows while there is no window yet. */
export interface StartQuestions {
  /** No copy could be made, so nothing was updated. */
  copyFailed(failure: SafetyCopyFailure): Promise<'quit' | 'go_on'>;
  /** A newer Majarra used the data. Null: there is no copy that this one can open. */
  tooNew(copy: SafetyCopy | null): Promise<'open' | 'quit'>;
  /** The chosen copy did not open and nothing was moved. */
  copyNotOpened(damaged: boolean): Promise<void>;
  /** The database cannot be opened or updated at all. */
  failed(): Promise<void>;
  /** The data came from a copy, so what ran by itself is off. */
  paused(paused: NonNullable<OpenedDatabase['paused']>): Promise<void>;
  /** How far the copy is, 0 to 1, with the size of the database; null once the store is open or the start ended. */
  copying(part: number | null, bytes: number): void;
}

export interface StartOptions {
  readonly ask: StartQuestions;
  readonly redactor?: Redactor;
  /** Codes only, never a path: it holds the person's name. */
  readonly log?: Logger;
  /** Free bytes in a folder; tests pass their own. */
  readonly free?: (dir: string) => number;
}

/**
 * Opens the app's data on a start: a copy before an update, and the way back when the data is from
 * a newer Majarra. Null when the person chose to quit or the data cannot be opened. Nothing is ever
 * deleted, and the app never starts on an empty or half-updated database.
 */
export async function startStore(dataDir: string, { ask, redactor, log, free }: StartOptions): Promise<AppStore | null> {
  const dbFile = path.join(dataDir, DB_FILE_NAME);
  const damaged = new Set<string>();
  let copying = false;
  try {
    for (;;) {
      try {
        mkdirSync(dataDir, { recursive: true });
        const made = await makeSafetyCopy(dbFile, {
          ...(free && { free }),
          onProgress: (part, bytes) => {
            copying = true;
            ask.copying(part, bytes);
          },
        });
        if (made.kind === 'kept') log?.({ event: 'safety-copy-kept' });
        if (made.kind === 'failed') {
          log?.({ event: 'safety-copy-failed', why: made.why });
          if ((await ask.copyFailed(made)) === 'quit') return null;
          log?.({ event: 'safety-copy-skipped' });
        }
        const store = openAppStore(dataDir, { withoutCopy: true, ...(redactor && { redactor }) });
        if (store.paused) {
          log?.({ event: 'safety-copy-paused', ...store.paused });
          if (store.paused.routines + store.paused.jobs > 0) await ask.paused(store.paused);
        }
        return store;
      } catch (error) {
        if (!(error instanceof SchemaTooNewError)) throw error;
        const copy = listSafetyCopies(dbFile).find((c) => c.version <= error.knownVersion && !damaged.has(c.file)) ?? null;
        log?.({ event: 'database-too-new', version: error.databaseVersion, copy: copy?.version ?? null });
        if ((await ask.tooNew(copy)) === 'quit' || copy === null) return null;
        try {
          openSafetyCopy(dbFile, copy.file);
          log?.({ event: 'safety-copy-opened', version: copy.version });
        } catch (problem) {
          const isDamaged = problem instanceof SafetyCopyDamagedError;
          if (isDamaged) damaged.add(copy.file);
          log?.({ event: 'safety-copy-not-opened', damaged: isDamaged });
          await ask.copyNotOpened(isDamaged);
        }
      }
    }
  } catch (error) {
    log?.({ event: 'database-failed', error: error instanceof Error ? error.name : 'unknown' });
    await ask.failed();
    return null;
  } finally {
    if (copying) ask.copying(null, 0);
  }
}
