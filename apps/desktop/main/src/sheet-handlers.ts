import { libraryRequestSchemas, sheetRequestSchemas, type LibraryChannel, type SheetChannel } from '@majarra/shared';
import type { IpcHandlers } from './ipc-router.js';
import type { LibraryService } from './library.js';
import type { SheetService } from './sheets.js';

type NotYet = (channel: string) => () => Promise<never>;

const missing = <C extends SheetChannel | LibraryChannel>(schemas: Readonly<Record<C, unknown>>, notYet: NotYet) =>
  Object.fromEntries(Object.keys(schemas).map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, C>;

/** Sheets, the library and its folders for the window. The window sends ids, a token or a path under a named root. */
export function sheetHandlers(notYet: NotYet, { sheets, library }: { readonly sheets?: SheetService; readonly library?: LibraryService } = {}): Pick<IpcHandlers, SheetChannel | LibraryChannel> {
  return {
    ...(sheets
      ? {
          'sheets.create': async (ask) => sheets.create(ask),
          'sheets.rows': async (ask) => sheets.rows(ask),
          'sheets.edit': async (ask) => sheets.edit(ask),
          'sheets.undo': async (ask) => sheets.undo(ask),
          'sheets.view': async (ask) => sheets.view(ask),
          'sheets.values': async (ask) => sheets.values(ask),
          'sheets.find': async (ask) => sheets.find(ask),
          'sheets.save': async (ask) => sheets.save(ask),
          'sheets.resolve': async (ask) => sheets.resolve(ask),
          'sheets.close': async (ask) => sheets.close(ask),
          'sheets.export': async (ask) => sheets.exportTable(ask),
        }
      : missing(sheetRequestSchemas, notYet)),
    ...(library
      ? {
          'library.list': async (ask) => library.list(ask),
          'library.act': async (ask) => library.act(ask),
          'folder.roots': async (ask) => library.folders.roots(ask),
          'folder.add': async () => library.folders.add(),
          'folder.remove': async (ask) => library.folders.remove(ask),
          'folder.list': async (ask) => library.folders.list(ask),
          'folder.act': async (ask) => library.folders.act(ask),
          'documents.preview': async (ask) => library.preview(ask),
        }
      : missing(libraryRequestSchemas, notYet)),
  };
}
