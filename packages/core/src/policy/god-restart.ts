import type { GodSession } from './god-store.js';

/** A session goes on by itself only when the app was away for no longer than this. */
export const GOD_AWAY_MAX_MS = 10 * 60_000;

export interface AppStart {
  readonly session: Pick<GodSession, 'status' | 'bootId' | 'heartbeatAt'>;
  /** Of the computer, as it runs now; empty when it cannot be told. */
  readonly bootId: string;
  /** The app went away without being closed. */
  readonly crashed: boolean;
  /** The app closed itself to put in a new version. */
  readonly updated: boolean;
  readonly now: number;
}

/**
 * What becomes of a session that was open when the app went away. It carries on only when the
 * person did not take part: the app crashed or updated itself, on the same start of the computer,
 * for ten minutes at most. After any other restart it is paused and waits for the person; closing
 * the app ends it.
 */
export function decideRestart({ session, bootId, crashed, updated, now }: AppStart): 'carry_on' | 'pause' | 'end' {
  if (session.status === 'ended') return 'end';
  if (session.status === 'paused') return 'pause';
  const sameStart = bootId !== '' && bootId === session.bootId;
  if (!crashed && !updated) return sameStart ? 'end' : 'pause';
  const away = now - Date.parse(session.heartbeatAt);
  return sameStart && away >= 0 && away <= GOD_AWAY_MAX_MS ? 'carry_on' : 'pause';
}
