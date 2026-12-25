import type { DatabaseSync } from 'node:sqlite';

/**
 * Two marks in `PRAGMA user_version`, which nothing else uses and no migration needs. They are part
 * of the file, so they stay with it whatever name it gets, and a copy of the file has them too.
 */
const MARKS = {
  /** This database is a copy from before an update: pause what runs by itself before it is used. */
  pause: 1,
  /** An update stopped between two versions, so the copy from before it must stay. */
  updating: 2,
} as const;
type Mark = keyof typeof MARKS;

const marksIn = (db: DatabaseSync): number => (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;

export const hasMark = (db: DatabaseSync, mark: Mark): boolean => (marksIn(db) & MARKS[mark]) !== 0;

export function setMark(db: DatabaseSync, mark: Mark, on: boolean): void {
  if (hasMark(db, mark) !== on) db.exec(`PRAGMA user_version = ${marksIn(db) ^ MARKS[mark]}`);
}
