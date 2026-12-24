import { rename } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

/** What Windows answers while another program (a virus scanner, the search index, an editor) holds a file. */
const HELD = /^(?:EPERM|EACCES|EBUSY)$/;
/** One second in all: a scanner is done by then, and a file somebody keeps open is not. */
const WAITS_MS = [10, 30, 60, 100, 200, 300, 300] as const;

export interface MoveOptions {
  /** Asked before each new try: is this still the place that was allowed? False ends it. */
  readonly still?: () => Promise<boolean>;
  readonly platform?: NodeJS.Platform;
  readonly move?: (from: string, to: string) => Promise<void>;
  readonly wait?: (ms: number) => Promise<unknown>;
}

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
      const ms = WAITS_MS[n];
      if (platform !== 'win32' || ms === undefined || !HELD.test((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await wait(ms);
      if (still && !(await still())) return false;
    }
  }
}
