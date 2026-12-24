import { renameSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

/** What Windows answers while another program (a virus scanner, the search index, an editor) holds a file. */
const HELD = /^(?:EPERM|EACCES|EBUSY)$/;
/** One second in all: a scanner is done by then, and a file somebody keeps open is not. */
const WAITS_MS = [10, 30, 60, 100, 200, 300, 300] as const;

/** The same where the whole app waits with it: too short to notice, long enough for most scanners. */
const WAITS_NOW_MS = [10, 30, 60, 100] as const;

export interface MoveOptions {
  /** Asked before each new try: is this still the place that was allowed? False ends it. */
  readonly still?: () => Promise<boolean>;
  readonly platform?: NodeJS.Platform;
  readonly move?: (from: string, to: string) => Promise<void>;
  readonly wait?: (ms: number) => Promise<unknown>;
}

const waitFor = (error: unknown, platform: NodeJS.Platform, waits: readonly number[], n: number): number => {
  const ms = waits[n];
  if (platform !== 'win32' || ms === undefined || !HELD.test((error as NodeJS.ErrnoException).code ?? '')) throw error;
  return ms;
};

/**
 * Gives a finished file its name in one step. Windows refuses that for a moment while another
 * program looks at either file, so there it is tried again for up to a second; elsewhere the same
 * errors mean what they say. False when `still` said no; any other failure is thrown as it is.
 */
export async function moveInto(from: string, to: string, options: MoveOptions = {}): Promise<boolean> {
  const { still, platform = process.platform, move = rename, wait = sleep } = options;
  for (let n = 0; ; n++) {
    try {
      await move(from, to);
      return true;
    } catch (error) {
      await wait(waitFor(error, platform, WAITS_MS, n));
      if (still && !(await still())) return false;
    }
  }
}

/** `moveInto` for small files saved in one go (settings, rules): tried again for a fifth of a second at most. */
export function moveIntoNow(
  from: string,
  to: string,
  {
    platform = process.platform,
    move = renameSync,
    wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  }: { platform?: NodeJS.Platform; move?: (from: string, to: string) => void; wait?: (ms: number) => unknown } = {},
): void {
  for (let n = 0; ; n++) {
    try {
      move(from, to);
      return;
    } catch (error) {
      wait(waitFor(error, platform, WAITS_NOW_MS, n));
    }
  }
}
