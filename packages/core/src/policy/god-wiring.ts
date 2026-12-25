import type { DatabaseSync } from 'node:sqlite';
import type { GodModeTarget, Machine } from '@majarra/shared';
import { runsPrograms } from '../machines/machine-command.js';
import type { Redactor } from '../secrets/redact.js';
import { ChatFamily } from '../team/family.js';
import { GodMode, type GodModeOptions } from './god-mode.js';
import { createGodPlaces, type GodPlacesDeps } from './god-places.js';
import { GodStore } from './god-store.js';

const RUNS_NOW = "SELECT 1 FROM routine_run rr JOIN run r ON r.id = rr.run_id WHERE r.thread_id = ? AND r.status IN ('queued', 'running') LIMIT 1";
const RAN_LAST = 'SELECT 1 FROM routine_run WHERE run_id = (SELECT id FROM run WHERE thread_id = ? ORDER BY rowid DESC LIMIT 1)';
const ITEM = "SELECT g.job_id, g.position FROM run r JOIN goal_run g ON g.run_id = r.id WHERE r.thread_id = ? AND r.status = 'running' ORDER BY r.rowid DESC LIMIT 1";
/** The goal a chat has open: a run is tied to its goal only after it started, and a goal may wait with none. */
const OPEN_GOAL = "SELECT id AS job_id, NULL AS position FROM goal_job WHERE thread_id = ? AND status IN ('planning', 'running', 'blocked')";

export interface GodModeDeps
  extends Omit<GodPlacesDeps, 'machines'>, Pick<GodModeOptions, 'now' | 'audit' | 'paymentReady' | 'botOf' | 'onChange' | 'enginesOf' | 'onParked' | 'buttonAt' | 'spotAt'> {
  readonly db: DatabaseSync;
  /** From godSealKey. */
  readonly sealKey: Uint8Array;
  readonly redactor: Redactor;
  readonly machines: { get(id: string): Machine | undefined; machineOf(threadId: string): Machine | null };
  /** Of the computer: it stays the same until the computer restarts. */
  readonly bootId: string;
  readonly appVersion: string;
  /** A session was dropped because its row was changed from outside. */
  readonly onBrokenSeal?: (event: { readonly sessionId: string }) => void;
}

/**
 * God mode with everything it reads: the chat family, routines and jobs from the store, the
 * places and copies of this PC and the other computers. Main calls `restart` once at the start,
 * `beat` every minute, and `stop(undefined, 'app_closed')` when the person closes the app.
 */
export function createGodMode(deps: GodModeDeps): { readonly godMode: GodMode; readonly store: GodStore } {
  const { db } = deps;
  const family = new ChatFamily(db);
  const store = new GodStore({
    db,
    key: deps.sealKey,
    redactor: deps.redactor,
    ...(deps.now && { now: () => new Date(deps.now?.() ?? Date.now()) }),
    ...(deps.onBrokenSeal && { log: deps.onBrokenSeal }),
  });
  const runsNow = db.prepare(RUNS_NOW);
  const ranLast = db.prepare(RAN_LAST);
  const item = db.prepare(ITEM);
  const openGoal = db.prepare(OPEN_GOAL);
  const targetOf = (threadId: string): GodModeTarget => {
    const machine = deps.machines.machineOf(threadId);
    return machine === null ? { kind: 'pc' } : { kind: 'machine', machineId: machine.id };
  };
  const godMode = new GodMode({
    store,
    family,
    targetOf,
    places: createGodPlaces(deps),
    runsPrograms: (id) => {
      const machine = deps.machines.get(id);
      return machine === undefined ? null : runsPrograms(machine);
    },
    routineRuns: (threadId, last) => (last ? ranLast : runsNow).get(threadId) !== undefined,
    // A helper works on the step of the chat it works for.
    itemOf: (threadId) => {
      for (const id of [threadId, ...family.parentsOf(threadId)]) {
        const row = (item.get(id) ?? openGoal.get(id)) as { job_id: string; position: number | null } | undefined;
        if (row !== undefined) return { jobId: row.job_id, position: row.position };
      }
      return null;
    },
    bootId: deps.bootId,
    appVersion: deps.appVersion,
    ...(deps.now && { now: deps.now }),
    ...(deps.audit && { audit: deps.audit }),
    ...(deps.paymentReady && { paymentReady: deps.paymentReady }),
    ...(deps.botOf && { botOf: deps.botOf }),
    ...(deps.onChange && { onChange: deps.onChange }),
    ...(deps.enginesOf && { enginesOf: deps.enginesOf }),
    ...(deps.onParked && { onParked: deps.onParked }),
    ...(deps.buttonAt && { buttonAt: deps.buttonAt }),
    ...(deps.spotAt && { spotAt: deps.spotAt }),
  });
  return { godMode, store };
}
