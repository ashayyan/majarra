import { randomUUID } from 'node:crypto';
import { realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  type BookAnswer,
  type BookAsk,
  type BookChanged,
  type BookNow,
  type BookStep,
  createPathGuard,
  createWorkspaceGuard,
  type DeskFile,
  type DeskList,
  type DeskProblem,
  DraftStore,
  type FileSheet,
  type HostOpened,
  type PathGuard,
  type PlacedPath,
  putFile,
  type ReadAsk,
  safeForCsv,
  type SheetDesk,
  type DeskSheet,
  type SheetTable,
  type SheetTarget,
  tableCsv,
  walkFiles,
} from '@majarra/core';
import type { FilesChangedPayload, FileViewProblem, IpcRequest, SheetBookView, SheetOp, SheetResponses } from '@majarra/shared';
import { NotFoundError } from './ipc-router.js';
import { noopLogger, type Logger } from './log.js';
import { diskProblem, refuse, SheetFiles, type SheetFs, type SheetKind, sheetKindOf, type SheetPlace, type Stamp } from './sheet-files.js';
import { SheetOriginals } from './sheet-originals.js';
import { BooksLostError, createSheetWorker, type SheetTransport, startSheetWorker } from './sheet-worker.js';

/**
 * The spreadsheets that are open, for the window and for the bots. One file is one book, whoever
 * opens it: every change of a book takes its turn, and all who show it hear of it. What is typed
 * stays in the book until it is saved, and is kept for the next start. The books themselves live
 * behind the transport, which may end at any time: each can be opened again from the disk and what
 * is kept.
 */

export interface SheetServiceDeps {
  readonly transport: SheetTransport;
  readonly drafts: Pick<DraftStore, 'get' | 'put' | 'remove' | 'moved'>;
  readonly originals: SheetOriginals;
  /** The bots' workspace. */
  readonly workDir: string;
  /** The folder a chat works in on this PC; null for one that works on another machine. */
  readonly folderFor: (threadId: string) => string | null;
  /** God mode covers this chat on this PC. */
  readonly covers: (threadId: string) => boolean;
  readonly botOf: (threadId: string) => string | null;
  /** Puts a file that Majarra made in the library; answers its id there. */
  readonly remember: (file: { readonly path: string; readonly title: string; readonly threadId: string | null; readonly botId: string | null }) => Promise<string>;
  readonly send: (payload: FilesChangedPayload) => void;
  readonly showSaveDialog: (options: { title: string; defaultPath: string; filters: { name: string; extensions: string[] }[] }) => Promise<{ canceled: boolean; filePath?: string | undefined }>;
  /** Where the dialog opens for a book with no file (the Documents folder). */
  readonly defaultDir: () => string;
  readonly fs?: SheetFs;
  readonly platform?: NodeJS.Platform;
  readonly log?: Logger;
  /** How often the files of open books are looked at; 0 for only when `look` is called. */
  readonly lookEveryMs?: number;
}

interface Book {
  readonly token: string;
  name: string;
  place: SheetPlace | null;
  kind: SheetKind;
  /** The bytes of a book with no file; null for a new one. */
  source: Uint8Array | null;
  hash: string;
  stamp: Stamp | null;
  now: BookNow;
  /** What the window's `rev` is ahead of the book's, which starts again when it is opened again. */
  ahead: number;
  epoch: number;
  readonly threads: Set<string>;
  views: number;
  holds: number;
  used: number;
  /** Edits of an earlier version of the file, for the person to bring back or drop. */
  offered: string | null;
  /** The file changed on the disk in a way that the unsaved edits cannot be laid over. */
  stuck: boolean;
  readOnly: boolean;
  /** The unsaved edits are on the disk, for the next start. */
  kept: boolean;
}

type Changed = SheetResponses['sheets.edit'];
type Saved = SheetResponses['sheets.save'];
type Change = { readonly by?: string | null; readonly batch?: string | null; readonly touched?: number };
export type OpenedSheet = { readonly ok: true; readonly book: SheetBookView; readonly bytes: number } | { readonly ok: false; readonly problem: FileViewProblem };

const BOOKS_MAX = 12;
const LOOK_EVERY_MS = 2_000;
const LISTED_MAX = 100;
const LOOKED_MAX = 5_000;
const DETAIL_MAX = 300;
const SHEET_NAME = /\.(?:xlsx|xlsm|csv|tsv)$/i;
const CHOOSE_FIRST = 'There are changes from last time that were not saved, made before the file changed. Bring them back or drop them first.';
const LAID = 'The file changed on the disk. Its changes are in the sheet now, with yours on top. Look at them and save again.';
const STUCK = 'The file changed on the disk. Save a copy, or use the new file.';
const TAKEN = 'There is a file with that name. Edit it with sheets__edit, or set replace to true.';
const NAMES_MAX = 1_000;
const WORDS = { save: 'Save spreadsheet', spreadsheet: 'Spreadsheet' };

const isBad = <T extends object>(answer: T | DeskProblem): answer is DeskProblem => 'ok' in answer && !answer.ok;
const bad = ({ problem, lock, detail }: DeskProblem) => ({ ok: false as const, problem, ...(lock && { lock }), ...(detail !== undefined && { detail: detail.slice(0, DETAIL_MAX) }) });

/** A name for a file, from what a person or a bot called it. */
function fileNameFrom(name: string, extension: string): string {
  const plain = name
    .replace(/[\p{Cc}<>:"/\\|?*]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
    .replace(/^\.+|[. ]+$/g, '');
  const base = plain.toLowerCase().endsWith(`.${extension}`) ? plain.slice(0, -extension.length - 1) : plain;
  return `${base === '' || /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(base) ? WORDS.spreadsheet : base}.${extension}`;
}

export class SheetService {
  /** What `SheetTools` works with. */
  readonly desk: SheetDesk = {
    here: (threadId) => this.#deps.folderFor(threadId) !== null,
    list: (threadId) => this.botList(threadId),
    read: (threadId, target, ask) => this.botRead(threadId, target, ask),
    write: (threadId, file) => this.botWrite(threadId, file),
    edit: (threadId, target, ops) => this.botEdit(threadId, target, ops),
  };
  readonly #deps: SheetServiceDeps;
  readonly #files: SheetFiles;
  readonly #log: Logger;
  readonly #books = new Map<string, Book>();
  readonly #turns = new Map<string, Promise<unknown>>();
  readonly #timer: NodeJS.Timeout | undefined;
  #clock = 0;

  constructor(deps: SheetServiceDeps) {
    this.#deps = deps;
    this.#files = new SheetFiles(deps.originals, deps.fs, deps.platform);
    this.#log = deps.log ?? noopLogger;
    const every = deps.lookEveryMs ?? LOOK_EVERY_MS;
    if (every > 0) this.#timer = setInterval(() => void this.look(), every).unref();
  }

  // The window

  /** Opens a file that main found, or the book that is open for it already. */
  async openPath(at: string, threadId: string | null): Promise<OpenedSheet> {
    const place = await this.#files.find(at);
    return isBad(place) ? shownProblem(place) : this.#shown(await this.#hold(place), threadId);
  }

  /** Opens an attached file that has no place on the disk. Save asks where it goes. */
  async openBytes(name: string, bytes: Uint8Array, threadId: string | null): Promise<OpenedSheet> {
    return this.#shown(await this.#loose(name, bytes), threadId);
  }

  /** A new spreadsheet: in the chat's folder when it has one here, else a book with no file yet. */
  async create({ threadId, name }: IpcRequest<'sheets.create'>): Promise<SheetResponses['sheets.create']> {
    const folder = threadId === null ? null : this.#deps.folderFor(threadId);
    const file = fileNameFrom(name, 'xlsx');
    if (folder !== null) {
      const made = await this.#run('make', '', { sheets: [{ name: 'Sheet1', rows: [] }] });
      const place = isBad(made) ? made : await this.#putNew(folder, file, made.bytes);
      const opened = isBad(place) ? place : await this.openPath(place.path, threadId);
      if (opened.ok) return { book: opened.book };
      this.#log({ event: 'sheet-create-failed', problem: opened.problem });
    }
    const loose = this.#shown(await this.#loose(file, null), threadId);
    if (!loose.ok) throw new Error(`a new spreadsheet did not open: ${loose.problem}`);
    return { book: loose.book };
  }

  async rows({ token, ...ask }: IpcRequest<'sheets.rows'>): Promise<SheetResponses['sheets.rows']> {
    return this.#look(token, async (book) => {
      const rows = await this.#read(book, 'rows', ask);
      return rows && { ...rows, rev: rows.rev + book.ahead };
    });
  }

  async view({ token, ...ask }: IpcRequest<'sheets.view'>): Promise<SheetResponses['sheets.view']> {
    return this.#look(token, (book) => this.#read(book, 'view', ask));
  }

  async values({ token, ...ask }: IpcRequest<'sheets.values'>): Promise<SheetResponses['sheets.values']> {
    return this.#look(token, (book) => this.#read(book, 'values', ask));
  }

  async find({ token, ...ask }: IpcRequest<'sheets.find'>): Promise<SheetResponses['sheets.find']> {
    return this.#look(token, (book) => this.#read(book, 'find', ask));
  }

  async edit({ token, base, ops }: IpcRequest<'sheets.edit'>): Promise<Changed> {
    return this.#change(token, async (book) => {
      if (book.offered !== null) return refuse('bad_op', CHOOSE_FIRST);
      if (base < book.ahead) return refuse('changed');
      return this.#step(book, 'edit', { ops, by: null, base: base - book.ahead });
    });
  }

  async undo({ token, redo, botBatch }: IpcRequest<'sheets.undo'>): Promise<Changed> {
    return this.#change(token, (book) => this.#step(book, 'undo', { ...(redo && { redo }), ...(botBatch !== undefined && { batch: botBatch }) }));
  }

  async resolve({ token, action, cells }: IpcRequest<'sheets.resolve'>): Promise<Changed> {
    return this.#change(token, async (book) => {
      if (action === 'original') return this.#goBack(book);
      if (action === 'discard' && book.stuck) return this.#useNew(book);
      if (book.offered !== null && action !== 'theirs') {
        const draft = book.offered;
        const back = action === 'mine' ? await this.#step(book, 'restore', { draft }) : { ok: true as const, touched: 0, now: book.now };
        if (back.ok) book.offered = null;
        return back;
      }
      return action === 'discard' ? this.#step(book, 'discard', undefined) : this.#step(book, 'resolve', { action, ...(cells && { cells }) });
    });
  }

  async save({ token, as }: IpcRequest<'sheets.save'>): Promise<Saved> {
    const book = this.#books.get(token);
    if (!book) return bad(refuse('gone'));
    const saving = as === true || book.place === null ? this.#saveAs(book) : this.#inTurn(book, () => this.#save(book));
    return this.#saved(book, await saving.catch(lost));
  }

  async close({ token }: IpcRequest<'sheets.close'>): Promise<SheetResponses['sheets.close']> {
    const book = this.#books.get(token);
    // After the edits that are still on their way.
    if (book)
      await this.#inTurn(book, () => {
        book.views--;
        if (book.views <= 0) book.threads.clear();
        this.#drop(book);
      });
    return { closed: true };
  }

  /** Writes a table as a file in the bots' workspace and puts it in the library. */
  async exportTable({ name, columns, rows, as }: IpcRequest<'sheets.export'>): Promise<SheetResponses['sheets.export']> {
    const file = fileNameFrom(name, as);
    const made = as === 'csv' ? { ok: true as const, bytes: tableCsv(columns, rows) } : await this.#run('make', '', { sheets: [{ name: sheetNameFrom(name), header: columns, rows }] }).catch(lost);
    if (!made.ok) return bad(made);
    const place = await this.#putNew(this.#deps.workDir, path.join('exports', file), made.bytes);
    return isBad(place) ? bad(place) : { ok: true, libraryId: await this.#deps.remember({ path: place.path, title: name, threadId: null, botId: null }) };
  }

  /** Looks at the files of the open books and takes in what another program changed. */
  async look(): Promise<void> {
    await Promise.all(
      [...this.#books.values()].map(async (book) => {
        const now = book.place && (await this.#files.stamp(book.place));
        if (now && !sameStamp(now, book.stamp)) await this.#inTurn(book, () => this.#refresh(book));
      }),
    ).catch((error: unknown) => this.#log({ event: 'sheet-look-failed', error: String(error) }));
  }

  /** A range of a file as a table; null when it cannot be read. */
  async table(at: string, ask: Pick<ReadAsk, 'sheet' | 'range'>): Promise<SheetTable | null> {
    const place = await this.#files.find(at);
    const book = isBad(place) ? place : await this.#hold(place);
    return isBad(book) ? null : this.#held(book, () => this.#read(book, 'table', ask));
  }

  /** What the cells of a file show, for the search in the library; null when it cannot be read. */
  async words(at: string, max: number): Promise<string | null> {
    const place = await this.#files.find(at);
    const file = isBad(place) ? place : await this.#files.read(place);
    return isBad(place) || isBad(file) ? null : this.#run('words', '', { name: place.name, bytes: file.bytes, max }).catch(() => null);
  }

  /** Whether an open book is this file or lies in this folder. */
  uses(real: string): boolean {
    const { key } = this.#files.place(real);
    return [...this.#books.values()].some(({ place }) => place !== null && (place.key === key || place.key.startsWith(key + path.sep)));
  }

  /** A file or a folder that no open book uses has another path: what is kept of its sheets follows. */
  async moved(from: string, to: string): Promise<void> {
    const [old, now] = [this.#files.place(from), this.#files.place(to)];
    this.#deps.drafts.moved(old, now);
    await this.#files.moved(old, now);
  }

  async dispose(): Promise<void> {
    clearInterval(this.#timer);
    await Promise.allSettled(this.#turns.values());
    await this.#deps.transport.dispose();
  }

  // The bots

  async botList(threadId: string): Promise<DeskList> {
    const folder = this.#folder(threadId);
    const { files, more } = await walkFiles(folder, { max: LOOKED_MAX, named: SHEET_NAME });
    return {
      files: files
        .toSorted((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, LISTED_MAX)
        .map(({ rel, bytes }) => ({ path: rel, bytes })),
      more: more || files.length > LISTED_MAX,
      books: [...this.#books.values()].filter((b) => b.threads.has(threadId)).map((b) => ({ book: b.token, name: b.name, unsaved: b.now.info.dirty })),
    };
  }

  async botRead(threadId: string, target: SheetTarget, ask: ReadAsk): ReturnType<SheetDesk['read']> {
    return this.#withTarget(threadId, target, async (book) => {
      const read = await this.#read(book, 'read', ask);
      return read.ok ? { ...read, name: book.name, unsaved: book.now.info.dirty } : refuse('bad_op', read.detail);
    });
  }

  async botWrite(threadId: string, { path: asked, sheets, replace }: { readonly path: string; readonly sheets: readonly DeskSheet[]; readonly replace: boolean }): Promise<({ readonly ok: true } & DeskFile) | DeskProblem> {
    const folder = this.#folder(threadId);
    const guard = this.#guard(folder);
    const placed = await guard.place(asked);
    if (!placed.ok) return refuse('bad_op', 'That is not a path a file can have.');
    const { path: to } = placed;
    if (!to.inside) return refuse('outside', 'New files go in the folder of this chat.');
    if (sheetKindOf(to.real) !== 'xlsx') return refuse('not_supported', 'A new file ends in .xlsx.');
    if (to.exists && !replace) return refuse('bad_op', TAKEN);
    const filled: FileSheet[] = [];
    for (const { csv, ...sheet } of sheets) {
      const from = csv === undefined ? undefined : await this.#csv(folder, csv);
      if (from && isBad(from)) return from;
      filled.push({ ...plain(sheet), ...(from && { csv: from }) });
    }
    const made = await this.#run('make', '', { sheets: filled }).catch(lost);
    if (!made.ok) return made;
    const written = to.exists ? await this.#replace(this.#files.place(to.real), made.bytes) : await this.#putPlaced(guard, to, made.bytes);
    if (written === 'taken') return refuse('bad_op', TAKEN);
    return isBad(written) ? written : { ok: true, ...(await this.#made(written, threadId)) };
  }

  async botEdit(threadId: string, target: SheetTarget, ops: readonly SheetOp[]): ReturnType<SheetDesk['edit']> {
    return this.#withTarget(threadId, target, async (book, own) => {
      const { place } = book;
      const bot = this.#deps.botOf(threadId);
      const batch = randomUUID();
      const ask = { ops: book.kind === 'csv' || book.kind === 'tsv' ? ops.map((op) => safeForCsv(op)) : ops, by: bot ?? threadId, batch };
      if (place === null || !(own || this.#deps.covers(threadId))) {
        if (book.offered !== null) return refuse('bad_op', 'The person has changes from last time in it and chooses first whether to keep them.');
        const made = await this.#step(book, 'edit', ask);
        if (!made.ok) return made;
        this.#after(book, made.now, { by: bot, batch, touched: made.touched });
        return { ok: true, name: book.name, proof: null, touched: made.touched, saved: false, clashes: made.now.info.clashes.length, ...(made.sorted && { sorted: made.sorted }) };
      }
      const seen = await this.#refresh(book);
      if (seen === 'gone') return refuse('gone');
      if (seen === 'stuck') return refuse('changed', 'It changed on the disk, and the person has changes in it that do not fit on top. They choose first which to keep');
      const ready = await this.#step(book, 'prepare', ask);
      if (!ready.ok) return ready;
      const written = await this.#write(place, book.name, ready.bytes, book.hash);
      if (!written.ok) return written;
      const now = await this.#run('commit', book.token, undefined).catch(() => null);
      if (now) {
        book.hash = written.hash;
        book.stamp = written.stamp;
        this.#after(book, now, { by: bot, batch, touched: ready.touched });
      } else await this.#refill(book);
      const made = own ? await this.#made(place, threadId) : { name: book.name, proof: this.#proof(place) };
      return { ok: true, ...made, touched: ready.touched, saved: true, clashes: book.now.info.clashes.length, ...(ready.sorted && { sorted: ready.sorted }) };
    });
  }

  #folder(threadId: string): string {
    const folder = this.#deps.folderFor(threadId);
    if (folder === null) throw new Error('this chat has no folder on this PC');
    return folder;
  }

  /** What a chat may use in its folder: in the shared one, not the copies and notes of the others. */
  #guard(folder: string): PathGuard {
    return folder === this.#deps.workDir ? createWorkspaceGuard(folder) : createPathGuard(folder);
  }

  /** Runs work on the book a bot named. `own`: its file is in the chat's folder. */
  async #withTarget<T extends object>(threadId: string, target: SheetTarget, work: (book: Book, own: boolean) => Promise<T | DeskProblem>): Promise<T | DeskProblem> {
    const guard = this.#guard(this.#folder(threadId));
    const inside = async (place: SheetPlace | null): Promise<boolean> => {
      const placed = place && (await guard.place(place.path));
      return placed?.ok === true && placed.path.inside;
    };
    let book: Book | DeskProblem | undefined;
    let own: boolean;
    if ('book' in target) {
      book = this.#books.get(target.book);
      if (!book?.threads.has(threadId)) return refuse('gone');
      book.holds++;
      own = await inside(book.place);
    } else {
      const placed = await guard.place(target.path);
      if (!placed.ok) return refuse('bad_op', 'That is not a path a file can have.');
      const place = await this.#files.find(placed.path.real);
      own = !isBad(place) && (await inside(place));
      // Whether a file outside is there is not told either.
      if (!placed.path.inside && (isBad(place) || this.#at(place)?.threads.has(threadId) !== true)) return refuse('outside');
      if (isBad(place)) return place;
      if (!own && this.#at(place)?.threads.has(threadId) !== true) return refuse('outside');
      book = await this.#hold(place);
    }
    if (isBad(book)) return book;
    const held = book;
    return this.#held(held, async () => {
      await this.#settle(held);
      return work(held, own);
    }).catch(lost);
  }

  async #csv(folder: string, asked: string): Promise<{ name: string; bytes: Uint8Array } | DeskProblem> {
    const placed = await this.#guard(folder).place(asked);
    if (!placed.ok || !placed.path.inside) return refuse('outside', `${asked} is outside the folder of this chat.`);
    const kind = sheetKindOf(placed.path.real);
    if (kind !== 'csv' && kind !== 'tsv') return refuse('not_supported', `${asked} is not a .csv or .tsv file.`);
    const place = await this.#files.find(placed.path.real);
    const file = isBad(place) ? place : await this.#files.read(place);
    if (isBad(place) || isBad(file)) return refuse('gone', `${asked} cannot be read.`);
    return { name: place.name, bytes: file.bytes };
  }

  /** A file a bot made or changed in its folder: it goes in the library. */
  async #made(place: SheetPlace, threadId: string): Promise<DeskFile> {
    const file = { path: place.path, title: place.name.replace(SHEET_NAME, ''), threadId, botId: this.#deps.botOf(threadId) };
    await this.#deps.remember(file).catch((error: unknown) => this.#log({ event: 'sheet-remember-failed', error: String(error) }));
    return { name: place.name, proof: this.#proof(place) };
  }

  #proof({ path: at }: SheetPlace): string | null {
    const rel = path.relative(this.#deps.workDir, at);
    return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel.split(path.sep).join('/');
  }

  // Books and their turns

  #at({ key }: SheetPlace): Book | undefined {
    return [...this.#books.values()].find((b) => b.place?.key === key);
  }

  /** The book of a file, held so that it stays open until `#held` or `#shown` lets it go. */
  #hold(place: SheetPlace): Promise<Book | DeskProblem> {
    return this.#serial(`file ${place.key}`, async () => {
      const there = this.#at(place);
      if (there) {
        there.holds++;
        return there;
      }
      const file = await this.#files.read(place);
      if (isBad(file)) return file;
      const kept = this.#deps.drafts.get(place.key);
      const draft = kept?.baseHash === file.hash ? kept.draft : null;
      return this.#opened({
        name: place.name,
        place,
        source: null,
        hash: file.hash,
        stamp: file.stamp,
        bytes: file.bytes,
        draft,
        offered: kept && draft === null ? kept.draft : null,
        readOnly: !(await this.#files.writable(place)),
      });
    });
  }

  #loose(name: string, bytes: Uint8Array | null): Promise<Book | DeskProblem> {
    return this.#opened({ name, place: null, source: bytes, hash: '', stamp: null, bytes, draft: null, offered: null, readOnly: false });
  }

  async #opened({ bytes, draft, ...rest }: Pick<Book, 'name' | 'place' | 'source' | 'hash' | 'stamp' | 'offered' | 'readOnly'> & { readonly bytes: Uint8Array | null; readonly draft: string | null }): Promise<Book | DeskProblem> {
    const kind = sheetKindOf(rest.name);
    if (kind === null) return refuse('not_supported');
    if (!this.#room()) return refuse('busy');
    const token = randomUUID();
    const { epoch } = this.#deps.transport;
    const opened = await this.#run('open', token, { name: rest.name, bytes, draft }).catch(lost);
    if (!opened.ok) return refuse(opened.problem);
    const offered = opened.draftRefused ? draft : rest.offered;
    const book: Book = { ...rest, offered, token, kind, now: opened.now, ahead: 0, epoch, threads: new Set(), views: 0, holds: 1, used: ++this.#clock, stuck: false, kept: draft !== null && !opened.draftRefused };
    this.#books.set(token, book);
    void this.#inTurn(book, () => (this.#books.has(token) ? this.#settle(book) : undefined)).catch((error: unknown) => this.#log({ event: 'sheet-settle-failed', error: String(error) }));
    return book;
  }

  /** Makes room for one more: the one used longest ago goes, if nothing in it would be lost. */
  #room(): boolean {
    if (this.#books.size < BOOKS_MAX) return true;
    const idle = [...this.#books.values()].filter((b) => b.holds === 0 && (!b.now.info.dirty || b.kept)).toSorted((a, b) => a.used - b.used)[0];
    if (idle) this.#forget(idle);
    return idle !== undefined;
  }

  #forget({ token }: Book): void {
    this.#books.delete(token);
    void this.#run('close', token, undefined).catch(() => undefined);
  }

  #drop(book: Book): void {
    if (book.views <= 0 && book.holds === 0 && this.#books.has(book.token)) this.#forget(book);
  }

  /** Hands a held book to the window. */
  #shown(book: Book | DeskProblem, threadId: string | null): OpenedSheet {
    if (isBad(book)) return shownProblem(book);
    book.holds--;
    book.views++;
    if (threadId !== null) book.threads.add(threadId);
    return { ok: true, book: this.#view(book), bytes: book.stamp?.size ?? book.source?.byteLength ?? 0 };
  }

  /** Runs work on a held book in its turn, and lets it go. */
  async #held<T>(book: Book, work: () => Promise<T>): Promise<T> {
    try {
      return await this.#inTurn(book, work);
    } finally {
      book.holds--;
      this.#drop(book);
    }
  }

  #serial<T>(key: string, work: () => T | Promise<T>): Promise<T> {
    const done = (this.#turns.get(key) ?? Promise.resolve()).then(work);
    const settled = done.then(
      () => undefined,
      () => undefined,
    );
    this.#turns.set(key, settled);
    void settled.then(() => {
      if (this.#turns.get(key) === settled) this.#turns.delete(key);
    });
    return done;
  }

  #inTurn<T>(book: Book, work: () => T | Promise<T>): Promise<T> {
    return this.#serial(book.token, () => {
      book.used = ++this.#clock;
      return work();
    });
  }

  /** An answer about an open book, or an error when there is no such book or nothing by that name in it. */
  async #look<T>(token: string, work: (book: Book) => Promise<T | null>): Promise<T> {
    const book = this.#books.get(token);
    const answer = book && (await this.#inTurn(book, () => (this.#books.has(token) ? work(book) : null)));
    if (answer == null) throw new NotFoundError();
    return answer;
  }

  /** A change the person makes. */
  async #change(token: string, work: (book: Book) => Promise<BookChanged | DeskProblem>): Promise<Changed> {
    const book = this.#books.get(token);
    if (!book) return bad(refuse('gone'));
    return this.#inTurn(book, async () => {
      const made = this.#books.has(token) ? await work(book).catch(lost) : refuse('gone');
      if (!made.ok) return bad(made);
      this.#after(book, made.now, { touched: made.touched });
      return { ok: true, book: this.#view(book), touched: made.touched, ...(made.sorted && { sorted: [...made.sorted] }) };
    });
  }

  #after(book: Book, now: BookNow, change: Change = {}): void {
    book.now = now;
    this.#keep(book);
    this.#push(book, change);
  }

  /** Keeps the unsaved edits for the next start. Those on offer are kept already. */
  #keep(book: Book): void {
    book.kept = false;
    const { place, now, hash } = book;
    if (place === null || book.offered !== null) return;
    try {
      if (now.draft) this.#deps.drafts.put(place.key, { path: place.path, baseHash: hash, draft: now.draft });
      else this.#deps.drafts.remove(place.key);
      book.kept = Boolean(now.draft);
    } catch (error) {
      this.#log({ event: 'sheet-draft-failed', error: String(error) });
    }
  }

  #push(book: Book, { by = null, batch = null, touched = 0 }: Change = {}): void {
    if (book.views > 0) this.#deps.send({ kind: 'book', token: book.token, book: this.#view(book), by, batch, touched });
  }

  #view({ token, name, now, ahead, place, readOnly, offered, kept }: Book): SheetBookView {
    const moves = now.info.moves.map((m) => ({ ...m, rev: m.rev + ahead }));
    return { ...now.info, moves, token, name, rev: now.rev + ahead, savesAs: place === null, readOnly, draftKept: offered !== null || kept };
  }

  // Steps behind the transport

  #run<K extends BookStep>(step: K, id: string, ask: BookAsk<K>): Promise<BookAnswer<K>> {
    return this.#deps.transport.run(step, id, ask);
  }

  /** A step on a book, which is opened again first when the ones behind the transport were lost. */
  async #step<K extends BookStep>(book: Book, step: K, ask: BookAsk<K>): Promise<BookAnswer<K>> {
    if (book.epoch !== this.#deps.transport.epoch) await this.#refill(book);
    return this.#run(step, book.token, ask);
  }

  /** A step that changes nothing, or the same when it runs twice. */
  async #read<K extends BookStep>(book: Book, step: K, ask: BookAsk<K>): Promise<BookAnswer<K>> {
    try {
      return await this.#step(book, step, ask);
    } catch (error) {
      if (!(error instanceof BooksLostError)) throw error;
      return this.#step(book, step, ask);
    }
  }

  /** Opens other bytes in a book the window holds. */
  async #reopen(book: Book, bytes: Uint8Array | null, draft: string | null): Promise<HostOpened> {
    const { epoch } = this.#deps.transport;
    const opened = await this.#run('open', book.token, { name: book.name, bytes, draft });
    if (opened.ok) {
      book.ahead += book.now.rev + 1;
      book.now = opened.now;
      book.epoch = epoch;
    }
    return opened;
  }

  /** From the disk and what is kept, after the books behind the transport were lost. */
  async #refill(book: Book): Promise<void> {
    let bytes = book.source;
    let draft = book.now.draft === '' ? null : book.now.draft;
    if (book.place) {
      const file = await this.#files.read(book.place);
      if (isBad(file)) throw new BooksLostError();
      ({ bytes } = file);
      if (file.hash !== book.hash) {
        book.offered ??= draft;
        draft = null;
      }
      Object.assign(book, { hash: file.hash, stamp: file.stamp, stuck: false });
    }
    const opened = await this.#reopen(book, bytes, draft);
    if (!opened.ok) throw new BooksLostError();
    if (opened.draftRefused) book.offered = draft;
    this.#keep(book);
    this.#push(book);
  }

  async #settle(book: Book): Promise<void> {
    const now = await this.#read(book, 'settle', undefined);
    const changed = now.rev !== book.now.rev;
    book.now = now;
    if (changed) this.#push(book);
  }

  // The file of a book

  /** Takes in what another program changed in the file: under the unsaved edits, or not at all. */
  async #refresh(book: Book): Promise<'same' | 'laid' | 'stuck' | 'gone'> {
    const { place } = book;
    if (place === null || !this.#books.has(book.token)) return 'same';
    const stamp = await this.#files.stamp(place);
    if (stamp === null) return 'gone';
    if (sameStamp(stamp, book.stamp)) return book.stuck ? 'stuck' : 'same';
    const file = await this.#files.read(place);
    if (isBad(file)) return 'stuck';
    book.stamp = file.stamp;
    if (file.hash === book.hash) {
      book.stuck = false;
      return 'same';
    }
    const laid = await this.#step(book, 'overlay', { bytes: file.bytes });
    book.stuck = !laid.ok;
    if (!laid.ok) return 'stuck';
    book.hash = file.hash;
    this.#after(book, laid.now, { touched: laid.touched });
    return 'laid';
  }

  /** Writes bytes that open as a spreadsheet, and nothing else. */
  async #write(place: SheetPlace, name: string, bytes: Uint8Array, hash: string | null): ReturnType<SheetFiles['write']> {
    if ((await this.#run('words', '', { name, bytes, max: 1 })) === null) return refuse('unwritable', 'The new version of the file does not open, so nothing was written.');
    return this.#files.write(place, bytes, hash);
  }

  async #save(book: Book): Promise<DeskProblem | null> {
    const { place } = book;
    if (place === null || !this.#books.has(book.token)) return refuse('gone');
    await this.#settle(book);
    if (!book.now.info.dirty) return null;
    const changed = async (): Promise<DeskProblem | null> => {
      const seen = await this.#refresh(book);
      if (seen === 'same') return null;
      return seen === 'gone' ? refuse('gone', 'The file is not there any more. Save a copy to keep your changes.') : refuse('changed', seen === 'laid' ? LAID : STUCK);
    };
    const before = await changed();
    if (before) return before;
    const written = await this.#write(place, book.name, await this.#read(book, 'bytes', undefined), book.hash);
    if (!written.ok) {
      if (written.problem !== 'changed') return written;
      book.stamp = null;
      return (await changed()) ?? written;
    }
    await this.#isSaved(book, written);
    return null;
  }

  async #isSaved(book: Book, { hash, stamp }: Pick<Book, 'hash' | 'stamp'>): Promise<void> {
    Object.assign(book, { hash, stamp, stuck: false });
    // Said first, so that a book that is lost now comes back from the disk alone.
    book.now = { ...book.now, draft: '' };
    this.#after(book, await this.#read(book, 'saved', undefined));
  }

  async #saveAs(book: Book): Promise<DeskProblem | null> {
    const { kind } = book;
    const text = kind === 'csv' || kind === 'tsv';
    const answer = await this.#deps.showSaveDialog({
      title: WORDS.save,
      defaultPath: path.join(book.place ? path.dirname(book.place.path) : this.#deps.defaultDir(), book.name),
      filters: [{ name: text ? 'Text' : 'Excel', extensions: [kind] }, ...(text ? [{ name: 'Excel', extensions: ['xlsx'] }] : [])],
    });
    if (answer.canceled || !answer.filePath) return refuse('canceled');
    const chosen = path.extname(answer.filePath) === '' ? `${answer.filePath}.${kind}` : answer.filePath;
    const as = sheetKindOf(chosen);
    if (as === null || (as !== kind && !(text && as === 'xlsx'))) return refuse('not_supported', `Choose a name that ends in .${kind}${text ? ' or .xlsx' : ''}.`);
    return this.#inTurn(book, async () => {
      if (!this.#books.has(book.token)) return refuse('gone');
      const found = await this.#files.find(chosen);
      if (isBad(found) && found.problem !== 'gone') return found;
      if (!isBad(found) && found.key === book.place?.key) return this.#save(book);
      await this.#settle(book);
      const made = as === kind ? { ok: true as const, bytes: await this.#read(book, 'bytes', undefined) } : await this.#read(book, 'asExcel', undefined);
      if (!made.ok) return made;
      const target = isBad(found) ? await this.#newPlace(chosen) : found;
      if (isBad(target)) return target;
      return this.#serial(`file ${target.key}`, async () => {
        if (this.#at(target)) return refuse('busy', 'That file is open in Majarra. Close it there, or choose another name.');
        const written = isBad(found) ? await this.#writeNew(target, made.bytes) : await this.#write(target, target.name, made.bytes, null);
        if (!written.ok) return written;
        if (book.place && book.offered === null) this.#deps.drafts.remove(book.place.key);
        Object.assign(book, { place: target, name: target.name, kind: as, source: null, offered: null, readOnly: false });
        if (as !== kind) await this.#reopen(book, made.bytes, null);
        await this.#isSaved(book, written);
        return null;
      });
    });
  }

  #saved(book: Book, problem: DeskProblem | null): Saved {
    return problem ? bad(problem) : { ok: true, book: this.#view(book) };
  }

  /** The new file on the disk in place of unsaved edits that do not fit on it. */
  async #useNew(book: Book): Promise<BookChanged | DeskProblem> {
    const file = book.place ? await this.#files.read(book.place) : refuse('gone');
    if (isBad(file)) return file;
    const opened = await this.#reopen(book, file.bytes, null);
    if (!opened.ok) return refuse(opened.problem);
    Object.assign(book, { hash: file.hash, stamp: file.stamp, stuck: false });
    return { ok: true, touched: 0, now: opened.now };
  }

  async #goBack(book: Book): Promise<BookChanged | DeskProblem> {
    const bytes = book.place && (await this.#files.original(book.place));
    if (!book.place || !bytes) return refuse('bad_op', 'Majarra has no original of this file to go back to.');
    const written = await this.#write(book.place, book.name, bytes, book.hash);
    if (!written.ok) return written.problem === 'changed' ? refuse('changed', STUCK) : written;
    const opened = await this.#reopen(book, bytes, null);
    if (!opened.ok) return refuse(opened.problem);
    Object.assign(book, { hash: written.hash, stamp: written.stamp, stuck: false, offered: null });
    return { ok: true, touched: 0, now: opened.now };
  }

  /** Puts a file in a folder under a name that is free. */
  async #putNew(folder: string, name: string, bytes: Uint8Array): Promise<SheetPlace | DeskProblem> {
    const guard = createPathGuard(folder);
    const { dir, name: base, ext } = path.parse(name);
    for (let n = 1; n < NAMES_MAX; n++) {
      const placed = await guard.place(path.join(dir, `${base}${n === 1 ? '' : ` ${String(n)}`}${ext}`));
      if (!placed.ok || !placed.path.inside) return refuse('unwritable');
      const put = placed.path.exists ? 'taken' : await this.#putPlaced(guard, placed.path, bytes);
      if (put !== 'taken') return put;
    }
    return refuse('unwritable');
  }

  async #putPlaced(guard: PathGuard, to: PlacedPath, bytes: Uint8Array): Promise<SheetPlace | DeskProblem | 'taken'> {
    try {
      const put = await putFile(guard, to, bytes, { over: false });
      return put === 'done' ? await this.#files.find(to.real) : put === 'taken' ? put : refuse('unwritable', 'The path leads to another place now.');
    } catch (error) {
      return diskProblem(error);
    }
  }

  /** A bot replaces a whole file: in place, with the original kept, and under the edits of who has it open. */
  async #replace(place: SheetPlace, bytes: Uint8Array): Promise<SheetPlace | DeskProblem> {
    const written = await this.#serial(`file ${place.key}`, () => this.#write(place, place.name, bytes, null)).catch(lost);
    if (!written.ok) return written;
    const open = this.#at(place);
    if (open) await this.#inTurn(open, () => this.#refresh(open));
    return place;
  }

  async #newPlace(chosen: string): Promise<SheetPlace | DeskProblem> {
    try {
      return this.#files.place(path.join(await realpath(path.dirname(chosen)), path.basename(chosen)));
    } catch (error) {
      return diskProblem(error);
    }
  }

  async #writeNew(place: SheetPlace, bytes: Uint8Array): ReturnType<SheetFiles['write']> {
    try {
      await writeFile(place.path, bytes, { flag: 'wx', flush: true });
    } catch (error) {
      return diskProblem(error);
    }
    const file = await this.#files.read(place);
    if (isBad(file)) return file;
    return { ok: true, hash: file.hash, stamp: file.stamp };
  }
}

const sameStamp = (a: Stamp, b: Stamp | null): boolean => a.size === b?.size && a.mtimeMs === b.mtimeMs;

/** What the window hears for a step whose answer was lost with the books. */
function lost(error: unknown): DeskProblem {
  if (error instanceof BooksLostError) return refuse('busy');
  throw error;
}

function shownProblem({ problem }: DeskProblem): OpenedSheet {
  const told = (['gone', 'outside', 'too_large', 'not_supported', 'locked_file'] as const).find((p) => p === problem);
  return { ok: false, problem: told ?? 'unreadable' };
}

const plain = ({ name, header, rows, columns }: DeskSheet): FileSheet => ({ name, rows: rows ?? [], ...(header && { header }), ...(columns && { columns }) });

const sheetNameFrom = (name: string): string => name.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31).trim() || 'Sheet1';

export interface SheetsDeps extends Omit<SheetServiceDeps, 'transport' | 'drafts' | 'originals'> {
  readonly db: DatabaseSync;
  /** The app's own folder: the originals are kept in it. */
  readonly userData: string;
  /** `sheet-worker.cjs`, next to main in the app. */
  readonly workerFile: string | URL;
}

/** The spreadsheets as the app runs them. */
export const createSheets = ({ db, userData, workerFile, ...deps }: SheetsDeps): SheetService =>
  new SheetService({
    ...deps,
    transport: createSheetWorker({ start: () => startSheetWorker(workerFile) }),
    drafts: new DraftStore(db),
    originals: new SheetOriginals(path.join(userData, 'sheet-originals')),
  });
