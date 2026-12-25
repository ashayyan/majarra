import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { DocumentNotFoundError, type DocumentTools, FolderStore, libraryKindOf, LIBRARY_BODY_MAX, type LibraryEntry, LibraryStore, LibraryWatch, type Redactor, type SheetReader } from '@majarra/core';
import type { FilesChangedPayload, FileViewProblem, IpcRequest, LibraryItem, LibraryResponses } from '@majarra/shared';
import type { BoardLibrary } from './boards.js';
import type { FrameStore } from './composer.js';
import { BusyError, NotFoundError } from './ipc-router.js';
import { LibraryFolders, type LibraryFoldersDeps } from './library-folders.js';
import { noopLogger, type Logger } from './log.js';
import type { SheetService } from './sheets.js';

/**
 * What the bots made, and the folders around it, for the window. The window has ids and names; where
 * a file is stays here, and it is looked at again before anything is done with it.
 */

export interface LibraryDeps extends Pick<LibraryFoldersDeps, 'workDir' | 'showOpenDialog' | 'showItemInFolder' | 'trashItem'> {
  readonly db: DatabaseSync;
  readonly redactor: Redactor;
  /** The folder a chat works in on this PC and whether it is a git copy; null for one on another machine. */
  readonly folderFor: (threadId: string) => { readonly dir: string; readonly copy: boolean } | null;
  /** Asked for when it is needed: the spreadsheets put their files in this library. */
  readonly sheets: () => Pick<SheetService, 'uses' | 'moved' | 'table' | 'words'>;
  readonly preview: DocumentTools['preview'];
  readonly frames: Pick<FrameStore, 'put'>;
  readonly send: (payload: FilesChangedPayload) => void;
  readonly log?: Logger;
}

/** What the viewer opens, by the library or by a folder. */
export type ToOpen = { readonly libraryId: string } | { readonly root: string; readonly path: string };

export class LibraryService {
  /** For the documents, which keep their words here. */
  readonly store: LibraryStore;
  readonly folders: LibraryFolders;
  readonly boards: BoardLibrary;
  readonly reader: SheetReader;
  readonly #deps: LibraryDeps;
  readonly #watch: LibraryWatch;
  readonly #log: Logger;

  constructor(deps: LibraryDeps) {
    this.#deps = deps;
    this.#log = deps.log ?? noopLogger;
    const { db, redactor, folderFor, sheets, send, workDir, showOpenDialog, showItemInFolder, trashItem } = deps;
    const store = new LibraryStore({ db, redactor, onChange: () => send({ kind: 'library' }) });
    this.store = store;
    this.#watch = new LibraryWatch({ db, library: store, folderFor, sheetWords: (file) => sheets().words(file, LIBRARY_BODY_MAX) });
    this.folders = new LibraryFolders({
      folders: new FolderStore(db),
      workDir,
      dirOf: (threadId) => folderFor(threadId)?.dir ?? null,
      inUse: (real) => sheets().uses(real),
      moved: async (from, to) => {
        store.moved(from, to);
        await sheets().moved(from, to);
      },
      gone: (real) => store.forgetFiles(real),
      showOpenDialog,
      showItemInFolder,
      trashItem,
    });
    this.boards = { record: (item) => store.record(item), forget: (boardId) => store.forgetAt('board', boardId) };
    this.reader = {
      read: async ({ libraryId, sheet, range }) => {
        const place = await this.toOpen({ libraryId });
        return place.ok && libraryKindOf(place.path) === 'sheet' ? sheets().table(place.path, { ...(sheet !== undefined && { sheet }), ...(range !== undefined && { range }) }) : null;
      },
    };
  }

  async list(query: IpcRequest<'library.list'>): Promise<LibraryResponses['library.list']> {
    const { items, more } = this.store.list(query);
    return {
      items: await Promise.all(
        items.map(async (entry) => {
          const item: LibraryItem & { ref?: string; hash?: string | null } = { ...entry, missing: entry.source === 'file' && !(await isThere(entry.ref)) };
          delete item.ref;
          delete item.hash;
          return item;
        }),
      ),
      more,
    };
  }

  async act({ id, action }: IpcRequest<'library.act'>): Promise<LibraryResponses['library.act']> {
    const item = this.store.get(id);
    if (!item) throw new NotFoundError();
    if (action === 'keep') this.store.setKept(id, true);
    else if (action === 'forget') this.store.forget(id);
    else await this.#onDisk(item, action);
    return { done: true };
  }

  /** Where the viewer finds a file, and the chat it belongs to. */
  async toOpen(of: ToOpen): Promise<{ readonly ok: true; readonly path: string; readonly threadId: string | null } | { readonly ok: false; readonly problem: FileViewProblem }> {
    if ('libraryId' in of) {
      const item = this.store.get(of.libraryId);
      if (item && item.source !== 'file') return { ok: false, problem: 'not_supported' };
      return item && (await isThere(item.ref)) ? { ok: true, path: item.ref, threadId: item.threadId } : { ok: false, problem: 'gone' };
    }
    const placed = await this.folders.place(of.root, of.path);
    if (typeof placed !== 'string') return { ok: true, path: placed.real, threadId: this.folders.chatOf(of.root) };
    return { ok: false, problem: placed === 'gone' || placed === 'outside' ? placed : 'unreadable' };
  }

  /** The words of a document as pages, without a change to its file. */
  async preview({ id, words }: IpcRequest<'documents.preview'>): Promise<LibraryResponses['documents.preview']> {
    const printed = await this.#deps.preview(id, words).catch((error: unknown) => {
      throw error instanceof DocumentNotFoundError ? new NotFoundError() : error;
    });
    return 'problem' in printed ? printed : { url: this.#deps.frames.put({ kind: 'pdf', bytes: printed.bytes }) };
  }

  /** Puts a file that Majarra made in the library; answers its id. */
  async remember({ path: at, title, threadId, botId }: { readonly path: string; readonly title: string; readonly threadId: string | null; readonly botId: string | null }): Promise<string> {
    const { size } = await lstat(at);
    const words = await this.#watch.wordsOf({ path: at, bytes: size });
    return this.store.record({ kind: libraryKindOf(at) ?? 'data', title, name: path.basename(at), source: 'file', ref: at, threadId, botId, ...words });
  }

  /** Takes in what a run made. A look that fails is told to the log only: the run is done either way. */
  async runEnded(run: { readonly threadId: string; readonly runId: string }): Promise<void> {
    await this.#watch.runEnded(run).catch((error: unknown) => this.#log({ event: 'library-watch-failed', runId: run.runId, error: String(error) }));
  }

  /** The app still runs. */
  beat(): void {
    this.#watch.beat();
  }

  /** Once after a start, before any run: takes in, once `ready`, what the runs made that the end of the app cut short. */
  async recover(ready?: Promise<unknown>): Promise<void> {
    await this.#watch.recover(ready).catch((error: unknown) => this.#log({ event: 'library-watch-failed', error: String(error) }));
  }

  async #onDisk({ source, ref }: LibraryEntry, action: 'reveal' | 'trash'): Promise<void> {
    if (source !== 'file' || !(await isThere(ref))) throw new NotFoundError();
    if (action === 'reveal') return this.#deps.showItemInFolder(ref);
    if (this.#deps.sheets().uses(ref)) throw new BusyError();
    await this.#deps.trashItem(ref).catch(() => {
      throw new BusyError();
    });
    this.store.forgetFiles(ref);
  }
}

/** Whether the file an item was made of is there itself, and not a link in its place. */
async function isThere(ref: string): Promise<boolean> {
  try {
    return (await lstat(ref)).isFile() && (await realpath(ref)) === ref;
  } catch {
    return false;
  }
}

export const createLibrary = (deps: LibraryDeps): LibraryService => new LibraryService(deps);
