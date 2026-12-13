import type { DatabaseSync } from 'node:sqlite';

/** app_meta key: which routines were told today, as {"day": "YYYY-MM-DD", "routines": [ids]}. */
export const FAIR_USE_TOLD_KEY = 'routine_fair_use_told';

/** Routine ids kept at most (a guard; there is one entry per routine told today). */
const MAX_IDS = 1000;

export interface FairUseNoticeDaysOptions {
  db: DatabaseSync;
  now?: () => Date;
}

/**
 * P5-B2: the fair-use notice is shown once per routine per local day. This keeps which routines
 * were told on which day in app_meta, so closing and opening Majarra the same day (or a catch-up
 * firing at start) does not tell the person again. Only the newest day's ids are kept, so the
 * value stays small. No migration: app_meta is a plain key/value table. Ids only, never names.
 */
export class FairUseNoticeDays {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;

  constructor(options: FairUseNoticeDaysOptions) {
    this.#db = options.db;
    this.#now = options.now ?? (() => new Date());
  }

  /** The day this routine was last told, if it was told on the newest stored day; else null. */
  toldOn(routineId: string): string | null {
    const stored = this.#read();
    return stored !== null && stored.routines.includes(routineId) ? stored.day : null;
  }

  /** Remember that this routine was told on `day`; an older day's entries are dropped. */
  markTold(routineId: string, day: string): void {
    const stored = this.#read();
    // A clock moved back: the newer day's list stays.
    if (stored !== null && stored.day > day) return;
    const routines = stored !== null && stored.day === day ? stored.routines.filter((id) => id !== routineId) : [];
    routines.push(routineId);
    const value = JSON.stringify({ day, routines: routines.slice(-MAX_IDS) });
    this.#db
      .prepare(
        `INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(FAIR_USE_TOLD_KEY, value, this.#now().toISOString());
  }

  #read(): { day: string; routines: string[] } | null {
    const row = this.#db.prepare('SELECT value FROM app_meta WHERE key = ?').get(FAIR_USE_TOLD_KEY) as { value: string } | undefined;
    if (!row) return null;
    try {
      const parsed: unknown = JSON.parse(row.value);
      if (typeof parsed !== 'object' || parsed === null) return null;
      const { day, routines } = parsed as { day?: unknown; routines?: unknown };
      if (typeof day !== 'string' || !Array.isArray(routines)) return null;
      return { day, routines: routines.filter((id): id is string => typeof id === 'string') };
    } catch {
      return null;
    }
  }
}
