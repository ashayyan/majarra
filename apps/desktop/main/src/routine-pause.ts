import path from 'node:path';
import type { Routine } from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';

export interface RoutinePause {
  /** Some routines are off because of Pause all. */
  paused(): boolean;
  /** Turn off every routine that is on; returns how many. */
  pauseAll(): number;
  /** Turn back on the routines Pause all turned off (and still off); returns how many. */
  resumeAll(): number;
}

const SETTINGS_KEY = 'pausedRoutines';
const MAX_IDS = 500;
const readIds = (raw: unknown): string[] =>
  Array.isArray(raw) && raw.length <= MAX_IDS && raw.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 200)
    ? (raw as string[])
    : [];

/**
 * P5-B6: the tray's Pause all routines and Resume. Pausing turns each routine off the same way its
 * On switch does (routine.update, audited), so the rail shows it as Paused and nothing fires; the
 * ids are kept in settings.json so Resume, even after a restart, turns back on exactly those. A
 * routine the person turned on or deleted in between is left as it is.
 */
export function openRoutinePause(deps: {
  dataDir: string;
  routines: { list(): Routine[]; update(id: string, patch: { enabled: boolean }): Routine };
  /** Re-arm the scheduler after a change. */
  rearm: () => void;
  audit?: { record(entry: { kind: 'routine_change'; botId: string | null; roomId: string | null; summary: string }): unknown };
  log?: (entry: { event: string }) => void;
}): RoutinePause {
  const file = path.join(deps.dataDir, SETTINGS_FILE_NAME);
  let ids = readIds(readSettingsFile(file)?.[SETTINGS_KEY]);
  const save = (): void => writeSettingsKey(deps.dataDir, file, SETTINGS_KEY, ids);
  const change = (routine: Routine, enabled: boolean): boolean => {
    try {
      deps.routines.update(routine.id, { enabled });
    } catch {
      deps.log?.({ event: 'routine-pause-failed' });
      return false;
    }
    deps.audit?.record({
      kind: 'routine_change',
      botId: routine.botId,
      roomId: routine.roomId,
      summary: `${enabled ? 'resumed' : 'paused'} from the tray: ${routine.name}`,
    });
    return true;
  };
  const rearm = (): void => {
    try {
      deps.rearm();
    } catch {
      // The scheduler looks again within a minute anyway.
    }
  };
  return {
    paused: () => ids.length > 0,
    pauseAll() {
      const turnedOff = deps.routines
        .list()
        .filter((r) => r.enabled)
        .filter((r) => change(r, false))
        .map((r) => r.id);
      if (turnedOff.length === 0) return 0;
      ids = [...new Set([...ids, ...turnedOff])].slice(0, MAX_IDS);
      save();
      rearm();
      return turnedOff.length;
    },
    resumeAll() {
      const byId = new Map(deps.routines.list().map((r) => [r.id, r]));
      let count = 0;
      for (const id of ids) {
        const routine = byId.get(id);
        if (routine && !routine.enabled && change(routine, true)) count += 1;
      }
      ids = [];
      save();
      rearm();
      return count;
    },
  };
}
