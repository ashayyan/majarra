import { boardRequestSchemas, type BoardChannel } from '@majarra/shared';
import type { BoardsForIpc } from './boards.js';
import type { IpcHandlers } from './ipc-router.js';

/** Boards for the window, and saving a chart or diagram as a file (createBoards). */
export function boardHandlers(notYet: (channel: string) => () => Promise<never>, boards?: BoardsForIpc): Pick<IpcHandlers, BoardChannel> {
  return boards ?? (Object.fromEntries(Object.keys(boardRequestSchemas).map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, BoardChannel>);
}
