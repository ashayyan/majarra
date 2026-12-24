import { boardRequestSchemas, type BoardChannel } from '@majarra/shared';
import type { IpcHandlers } from './ipc-router.js';

/** Boards for the window, and saving a chart or diagram as a file. */
export function boardHandlers(notYet: (channel: string) => () => Promise<never>): Pick<IpcHandlers, BoardChannel> {
  return Object.fromEntries(Object.keys(boardRequestSchemas).map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, BoardChannel>;
}
