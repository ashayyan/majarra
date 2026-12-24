import type { SheetOp, SheetResponses } from '@majarra/shared';
import { type BookInfo, type Edited, type Hand, SheetBook, type SheetDraft } from './book.js';
import type { SheetCalc } from './calc-text.js';
import type { Refused } from './change.js';
import { type FileSheet, makeWorkbook } from './make-file.js';
import { type ReadAsk, readOut, type SheetTable, tableOf } from './read-out.js';
import type { Filter } from './view.js';
import { openWorkbook, type SheetProblem } from './workbook.js';

/**
 * Every open book and the steps on it, away from who holds the files: the app runs this in a
 * worker, the tests run it as it is. A step takes a book's id and one plain value and answers with
 * another, so both can be sent between threads.
 */

/** Longest draft that is kept, as the table that holds it allows. */
export const DRAFT_CHARS_MAX = 2_000_000;

/** What a book is after a step. */
export interface BookNow {
  readonly rev: number;
  readonly info: BookInfo;
  /** The unsaved edits as text; '' when there are none, null when they cannot be kept. */
  readonly draft: string | null;
}
export type Changed = { readonly ok: true; readonly touched: number; readonly now: BookNow } | Refused;
export type HostOpened = { readonly ok: true; readonly now: BookNow; /** The draft could not be made again on this file. */ readonly draftRefused: boolean } | { readonly ok: false; readonly problem: SheetProblem };
type Rows = SheetResponses['sheets.rows'];

/** Thrown for a book this host does not hold. */
export class NoSuchBookError extends Error {
  constructor() {
    super('no such book');
    this.name = 'NoSuchBookError';
  }
}

export class BookHost {
  readonly #books = new Map<string, SheetBook>();

  constructor(private readonly newCalc: () => SheetCalc) {}

  /** Opens the bytes of a file, or a new workbook without them, with a draft made again on top. What the id held stays when they do not open. */
  open(id: string, ask: { readonly name: string; readonly bytes: Uint8Array | null; readonly draft: string | null }): HostOpened {
    const opened = ask.bytes === null ? { ok: true as const, book: SheetBook.create(ask.name, this.newCalc) } : SheetBook.open(ask.bytes, ask.name, this.newCalc);
    if (!opened.ok) return opened;
    this.close(id);
    this.#books.set(id, opened.book);
    const draftRefused = ask.draft !== null && !opened.book.restore(JSON.parse(ask.draft) as SheetDraft).ok;
    return { ok: true, now: now(opened.book), draftRefused };
  }

  close(id: string): void {
    this.#books.get(id)?.dispose();
    this.#books.delete(id);
  }

  /** Works the formulas out for the first time. A higher `rev` says that the book shows something else now. */
  settle(id: string): BookNow {
    const book = this.book(id);
    book.settle();
    return now(book);
  }

  rows(id: string, ask: Parameters<SheetBook['rows']>[0]): Rows | null {
    return this.book(id).rows(ask);
  }

  view(id: string, ask: { readonly sheet: string; readonly filters: readonly Filter[] }): SheetResponses['sheets.view'] | null {
    return this.book(id).view(ask.sheet, ask.filters);
  }

  values(id: string, ask: { readonly sheet: string; readonly col: number; readonly find?: string | undefined }): SheetResponses['sheets.values'] | null {
    return this.book(id).values(ask.sheet, ask.col, ask.find);
  }

  find(id: string, ask: Parameters<SheetBook['find']>[0]): SheetResponses['sheets.find'] | null {
    return this.book(id).find(ask);
  }

  edit(id: string, ask: { readonly ops: readonly SheetOp[]; readonly by: Hand; readonly base?: number; readonly batch?: string }): Changed {
    return this.changed(id, (book) => book.edit(ask.ops, ask.by, { ...(ask.base !== undefined && { base: ask.base }), ...(ask.batch !== undefined && { batch: ask.batch }) }));
  }

  undo(id: string, ask: { readonly redo?: boolean; readonly batch?: string }): Changed {
    return this.changed(id, (book) => book.undo(ask));
  }

  resolve(id: string, ask: { readonly action: 'mine' | 'theirs'; readonly cells?: readonly { readonly sheet: string; readonly at: string }[] }): Changed {
    return this.changed(id, (book) => book.resolve(ask.action, ask.cells));
  }

  restore(id: string, ask: { readonly draft: string }): Changed {
    return this.changed(id, (book) => book.restore(JSON.parse(ask.draft) as SheetDraft));
  }

  discard(id: string): Changed {
    return this.changed(id, (book) => book.discard());
  }

  /** The file as another program left it, with the unsaved edits laid over it. */
  overlay(id: string, ask: { readonly bytes: Uint8Array }): Changed {
    return this.changed(id, (book) => book.overlay(ask.bytes));
  }

  /** A bot's edit of the file itself: these bytes go to the disk, and then `commit`. */
  prepare(id: string, ask: { readonly ops: readonly SheetOp[]; readonly by: string; readonly batch: string }): { readonly ok: true; readonly bytes: Uint8Array; readonly touched: number } | Refused {
    return this.book(id).prepare(ask.ops, ask.by, ask.batch);
  }

  commit(id: string): BookNow {
    const book = this.book(id);
    book.commit();
    return now(book);
  }

  bytes(id: string): Uint8Array {
    return this.book(id).bytes();
  }

  /** A CSV as an Excel file with its numbers as numbers. */
  asExcel(id: string): { readonly ok: true; readonly bytes: Uint8Array } | Refused {
    const book = this.book(id);
    const { name, tabs } = book.info();
    return makeWorkbook([{ name: tabs[0]?.name ?? 'Sheet1', rows: [], csv: { name, bytes: book.bytes() } }], this.newCalc);
  }

  saved(id: string): BookNow {
    const book = this.book(id);
    book.saved();
    return now(book);
  }

  read(id: string, ask: ReadAsk): ReturnType<typeof readOut> {
    return readOut(this.book(id), ask);
  }

  table(id: string, ask: Pick<ReadAsk, 'sheet' | 'range'>): SheetTable | null {
    return tableOf(this.book(id), ask);
  }

  /** A new file; the id is not used. */
  make(_id: string, ask: { readonly sheets: readonly FileSheet[] }): ReturnType<typeof makeWorkbook> {
    return makeWorkbook(ask.sheets, this.newCalc);
  }

  /** The words of a file nobody has open, as they show, or null when it does not open. */
  words(_id: string, ask: { readonly name: string; readonly bytes: Uint8Array; readonly max: number }): string | null {
    const opened = openWorkbook(ask.bytes, ask.name);
    return opened.ok ? opened.book.text(ask.max) : null;
  }

  dispose(): void {
    for (const id of [...this.#books.keys()]) this.close(id);
  }

  private book(id: string): SheetBook {
    const book = this.#books.get(id);
    if (!book) throw new NoSuchBookError();
    return book;
  }

  private changed(id: string, step: (book: SheetBook) => Edited): Changed {
    const book = this.book(id);
    const made = step(book);
    return made.ok ? { ok: true, touched: made.touched, now: now(book) } : made;
  }
}

function now(book: SheetBook): BookNow {
  const draft = book.draft();
  const text = draft && (draft.ops.length + draft.clashes.length === 0 ? '' : JSON.stringify(draft));
  return { rev: book.rev, info: book.info(), draft: text !== null && text.length > DRAFT_CHARS_MAX ? null : text };
}

export type BookStep = Exclude<keyof BookHost, 'dispose'>;
export type BookAsk<K extends BookStep> = Parameters<BookHost[K]> extends [string, infer A] ? A : undefined;
export type BookAnswer<K extends BookStep> = ReturnType<BookHost[K]>;

/** One step on its way to the host and back. */
export interface HostCall {
  readonly n: number;
  readonly step: BookStep;
  readonly id: string;
  readonly ask: unknown;
}
export type HostReply = { readonly n: number; readonly ok: true; readonly answer: unknown } | { readonly n: number; readonly ok: false; readonly error: string };

/** Runs a call that came as a message. */
export function answerCall(host: BookHost, { n, step, id, ask }: HostCall): HostReply {
  try {
    return { n, ok: true, answer: (host[step] as (id: string, ask: unknown) => unknown).call(host, id, ask) };
  } catch (error) {
    return { n, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
