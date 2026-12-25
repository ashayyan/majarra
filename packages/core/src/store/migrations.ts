import type { DatabaseSync } from 'node:sqlite';
import { setMark } from './file-marks.js';
import { SCHEMA_V1 } from './schema-v1.js';
import { SCHEMA_V2 } from './schema-v2.js';
import { SCHEMA_V3 } from './schema-v3.js';
import { SCHEMA_V4 } from './schema-v4.js';
import { SCHEMA_V5 } from './schema-v5.js';
import { SCHEMA_V6 } from './schema-v6.js';
import { SCHEMA_V7 } from './schema-v7.js';
import { SCHEMA_V8 } from './schema-v8.js';
import { SCHEMA_V9 } from './schema-v9.js';
import { SCHEMA_V10 } from './schema-v10.js';
import { SCHEMA_V11 } from './schema-v11.js';
import { SCHEMA_V12 } from './schema-v12.js';
import { SCHEMA_V13 } from './schema-v13.js';
import { SCHEMA_V14 } from './schema-v14.js';
import { SCHEMA_V15 } from './schema-v15.js';
import { SCHEMA_V16 } from './schema-v16.js';
import { SCHEMA_V18 } from './schema-v18.js';
import { SCHEMA_V19 } from './schema-v19.js';
import { SCHEMA_V20 } from './schema-v20.js';
import { SCHEMA_V21 } from './schema-v21.js';
import { SCHEMA_V22 } from './schema-v22.js';
import { SCHEMA_V23 } from './schema-v23.js';
import { SCHEMA_V24 } from './schema-v24.js';
import { SCHEMA_V25 } from './schema-v25.js';
import { SCHEMA_V26 } from './schema-v26.js';
import { SCHEMA_V27 } from './schema-v27.js';
import { SCHEMA_V28 } from './schema-v28.js';
import { SCHEMA_V29 } from './schema-v29.js';
import { SCHEMA_V30 } from './schema-v30.js';
import { SCHEMA_V31 } from './schema-v31.js';
import { SCHEMA_V32 } from './schema-v32.js';
import { SCHEMA_V33 } from './schema-v33.js';
import { SCHEMA_V34 } from './schema-v34.js';
import { SCHEMA_V35 } from './schema-v35.js';
import { SCHEMA_V36 } from './schema-v36.js';
import { SCHEMA_V37 } from './schema-v37.js';
import { SCHEMA_V38 } from './schema-v38.js';
import { SCHEMA_V39 } from './schema-v39.js';
import { SCHEMA_V40 } from './schema-v40.js';
import { SCHEMA_V41 } from './schema-v41.js';
import { SCHEMA_V42 } from './schema-v42.js';
import { SCHEMA_V43 } from './schema-v43.js';
import { SCHEMA_V44 } from './schema-v44.js';
import { SCHEMA_V45 } from './schema-v45.js';
import { SCHEMA_V46 } from './schema-v46.js';
import { SCHEMA_V47 } from './schema-v47.js';
import { SCHEMA_V48 } from './schema-v48.js';
import { SCHEMA_V49 } from './schema-v49.js';
import { SCHEMA_V50 } from './schema-v50.js';
import { SCHEMA_V51 } from './schema-v51.js';
import { SCHEMA_V52 } from './schema-v52.js';
import { SCHEMA_V53 } from './schema-v53.js';
import { SCHEMA_V54 } from './schema-v54.js';
import { SCHEMA_V55 } from './schema-v55.js';
import { SCHEMA_V56 } from './schema-v56.js';
import { SCHEMA_V57 } from './schema-v57.js';
import { SCHEMA_V58 } from './schema-v58.js';
import { SCHEMA_V59 } from './schema-v59.js';
import { SCHEMA_V60 } from './schema-v60.js';
import { SCHEMA_V61 } from './schema-v61.js';
import { SCHEMA_V62 } from './schema-v62.js';
import { SCHEMA_V63 } from './schema-v63.js';
import { SCHEMA_V64 } from './schema-v64.js';
import { SCHEMA_V65 } from './schema-v65.js';

export interface Migration {
  /** Strictly increasing, starting at 1. */
  version: number;
  name: string;
  up: string;
  /** Reverses `up` exactly. Used for rollback; it drops data, so callers back up first. */
  down: string;
  /**
   * Optional data step run after `up`, inside the same transaction, for rewrites SQL cannot do
   * (P4-B3 redacts stored tool inputs). `down` does not undo it.
   */
  data?: (db: DatabaseSync) => void;
}

export const MIGRATIONS: readonly Migration[] = Object.freeze([SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_V7, SCHEMA_V8, SCHEMA_V9, SCHEMA_V10, SCHEMA_V11, SCHEMA_V12, SCHEMA_V13, SCHEMA_V14, SCHEMA_V15, SCHEMA_V16, SCHEMA_V18, SCHEMA_V19, SCHEMA_V20, SCHEMA_V21, SCHEMA_V22, SCHEMA_V23, SCHEMA_V24, SCHEMA_V25, SCHEMA_V26, SCHEMA_V27, SCHEMA_V28, SCHEMA_V29, SCHEMA_V30, SCHEMA_V31, SCHEMA_V32, SCHEMA_V33, SCHEMA_V34, SCHEMA_V35, SCHEMA_V36, SCHEMA_V37, SCHEMA_V38, SCHEMA_V39, SCHEMA_V40, SCHEMA_V41, SCHEMA_V42, SCHEMA_V43, SCHEMA_V44, SCHEMA_V45, SCHEMA_V46, SCHEMA_V47, SCHEMA_V48, SCHEMA_V49, SCHEMA_V50, SCHEMA_V51, SCHEMA_V52, SCHEMA_V53, SCHEMA_V54, SCHEMA_V55, SCHEMA_V56, SCHEMA_V57, SCHEMA_V58, SCHEMA_V59, SCHEMA_V60, SCHEMA_V61, SCHEMA_V62, SCHEMA_V63, SCHEMA_V64, SCHEMA_V65]);

export class MigrationError extends Error {
  constructor(
    readonly version: number,
    readonly migrationName: string,
    options: { cause: unknown },
  ) {
    super(`Migration ${version} (${migrationName}) failed and was rolled back`, options);
    this.name = 'MigrationError';
  }
}

export class SchemaTooNewError extends Error {
  constructor(
    readonly databaseVersion: number,
    readonly knownVersion: number,
  ) {
    super(`Database schema ${databaseVersion} is newer than this app supports (${knownVersion})`);
    this.name = 'SchemaTooNewError';
  }
}

function ensureLedger(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  ) STRICT;`);
}

function assertOrdered(migrations: readonly Migration[]): void {
  migrations.forEach((m, i) => {
    const prev = i === 0 ? 0 : (migrations[i - 1]?.version ?? 0);
    if (!Number.isInteger(m.version) || m.version <= prev) {
      throw new Error('Migration versions must be strictly increasing integers starting above 0');
    }
  });
}

export function currentVersion(db: DatabaseSync): number {
  ensureLedger(db);
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null };
  return row.v ?? 0;
}

/** Run `fn` inside one write transaction; any error rolls everything in it back. */
function inTransaction(db: DatabaseSync, fn: () => void): void {
  db.exec('BEGIN IMMEDIATE;');
  try {
    fn();
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}

/**
 * Apply every pending migration, each in its own transaction.
 * Returns the versions applied; an up-to-date database returns [].
 */
export function runMigrations(
  db: DatabaseSync,
  migrations: readonly Migration[] = MIGRATIONS,
  now: () => Date = () => new Date(),
): number[] {
  assertOrdered(migrations);
  const from = currentVersion(db);
  const known = migrations.at(-1)?.version ?? 0;
  if (from > known) throw new SchemaTooNewError(from, known);

  const applied: number[] = [];
  for (const m of migrations) {
    if (m.version <= from) continue;
    try {
      inTransaction(db, () => {
        db.exec(m.up);
        m.data?.(db);
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          m.version,
          m.name,
          now().toISOString(),
        );
        // In the same transaction, so a stop at any moment leaves it right.
        setMark(db, 'updating', m.version !== known);
      });
    } catch (cause) {
      throw new MigrationError(m.version, m.name, { cause });
    }
    applied.push(m.version);
  }
  return applied;
}

/** Roll back to `target` (0 = empty), newest first, each step in its own transaction. */
export function migrateDown(
  db: DatabaseSync,
  target: number,
  migrations: readonly Migration[] = MIGRATIONS,
): number[] {
  assertOrdered(migrations);
  const from = currentVersion(db);
  const known = migrations.at(-1)?.version ?? 0;
  if (from > known) throw new SchemaTooNewError(from, known);

  const reverted: number[] = [];
  for (const m of [...migrations].reverse()) {
    if (m.version > from || m.version <= target) continue;
    try {
      inTransaction(db, () => {
        db.exec(m.down);
        db.prepare('DELETE FROM schema_migrations WHERE version = ?').run(m.version);
      });
    } catch (cause) {
      throw new MigrationError(m.version, m.name, { cause });
    }
    reverted.push(m.version);
  }
  return reverted;
}
