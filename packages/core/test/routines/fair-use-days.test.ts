/**
 * P5-B2: the fair-use notice's "told today" memory, kept in app_meta so a restart the same day
 * does not tell the person again. Only today's entries are kept.
 */
import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { FAIR_USE_TOLD_KEY, FairUseNoticeDays } from '../../src/routines/fair-use-days.js';
import { openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
const NOW = new Date('2026-12-12T05:00:00.000Z');

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});

describe('FairUseNoticeDays (P5-B2)', () => {
  it('remembers the day a routine was told, across a new instance on the same database', () => {
    const days = new FairUseNoticeDays({ db, now: () => NOW });
    expect(days.toldOn('r1')).toBeNull();
    days.markTold('r1', '2026-12-12');
    expect(days.toldOn('r1')).toBe('2026-12-12');
    expect(days.toldOn('r2')).toBeNull();
    const afterRestart = new FairUseNoticeDays({ db, now: () => NOW });
    expect(afterRestart.toldOn('r1')).toBe('2026-12-12');
  });

  it("keeps only the newest day's entries, so the stored list never grows", () => {
    const days = new FairUseNoticeDays({ db, now: () => NOW });
    days.markTold('r1', '2026-12-11');
    days.markTold('r2', '2026-12-11');
    days.markTold('r3', '2026-12-12');
    expect(days.toldOn('r1')).toBeNull();
    expect(days.toldOn('r3')).toBe('2026-12-12');
    const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(FAIR_USE_TOLD_KEY) as { value: string };
    expect(JSON.parse(row.value)).toEqual({ day: '2026-12-12', routines: ['r3'] });
  });

  it('a damaged stored value reads as nothing told, and is replaced on the next mark', () => {
    db.prepare('INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)').run(FAIR_USE_TOLD_KEY, '{not json', 'a');
    const days = new FairUseNoticeDays({ db, now: () => NOW });
    expect(days.toldOn('r1')).toBeNull();
    days.markTold('r1', '2026-12-12');
    expect(days.toldOn('r1')).toBe('2026-12-12');
  });
});
