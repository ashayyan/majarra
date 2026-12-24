import { libraryRequestSchemas, sheetRequestSchemas, type SheetChannel, type LibraryChannel } from '@majarra/shared';
import type { IpcHandlers } from './ipc-router.js';

/** Sheets, the library and its folders for the window. The window sends ids, a token or a path under a named root. */
export function sheetHandlers(notYet: (channel: string) => () => Promise<never>): Pick<IpcHandlers, SheetChannel | LibraryChannel> {
  return Object.fromEntries(Object.keys({ ...sheetRequestSchemas, ...libraryRequestSchemas }).map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, SheetChannel | LibraryChannel>;
}
