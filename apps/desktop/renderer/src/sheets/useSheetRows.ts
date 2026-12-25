import { useEffect, useState, useSyncExternalStore } from 'react';
import type { MajarraBridge } from '../bridge';
import { sheetRows, type SheetCell, type SheetCells, type SheetProblem } from './api';
import type { Area } from './cells';

/** Rows and columns read in one go, and how many such pages are kept. */
export const PAGE_ROWS = 200;
export const PAGE_COLS = 60;
const PAGES_KEPT = 20;
/** The most pages read at once for a copy or a sum. */
const PAGES_AT_ONCE = 6;

interface Page {
  /** The version of the book it was asked for. */
  rev: number;
  /** Null: on its way for the first time, or it could not be read. */
  rows: readonly { n: number; cells: SheetCells }[] | null;
  asked: number | null;
  used: number;
  stamp: number;
}
interface Early {
  cell: SheetCell | null;
  /** The version that has it in; null while main has not answered. */
  rev: number | null;
}

/**
 * The rows of one sheet (or of a filtered list of it), read a page at a time as they come near the
 * screen. A new version of the book is read behind what is shown, so nothing blinks.
 */
export class RowStore {
  #pages = new Map<string, Page>();
  #early = new Map<string, Early>();
  #listeners = new Set<() => void>();
  #clock = 0;
  #stamps = 0;
  #version = 0;
  #rev: number;
  problem: SheetProblem | null = null;
  /** How many rows a filtered list has, once a page said so. */
  total: number | null = null;

  constructor(
    private readonly bridge: MajarraBridge,
    private readonly at: { readonly token: string; readonly sheet: string; readonly view: string | null },
    rev: number,
  ) {
    this.#rev = rev;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly version = (): number => this.#version;

  #told(): void {
    this.#version++;
    for (const listener of [...this.#listeners]) listener();
  }
  #page(row: number, col: number): Page | undefined {
    return this.#pages.get(`${String(Math.floor((row - 1) / PAGE_ROWS))}:${String(Math.floor((col - 1) / PAGE_COLS))}`);
  }

  /** The row's own number in the sheet; null while it is not known. */
  number(row: number): number | null {
    if (this.at.view === null) return row;
    const inPage = (row - 1) % PAGE_ROWS;
    for (const [key, page] of this.#pages) if (key.startsWith(`${String(Math.floor((row - 1) / PAGE_ROWS))}:`) && page.rows?.[inPage]) return page.rows[inPage].n;
    return null;
  }

  /** Whether what is held of this row is from this version of the book or a later one. */
  since(row: number, rev: number): boolean {
    const block = `${String(Math.floor((row - 1) / PAGE_ROWS))}:`;
    return [...this.#pages].every(([key, page]) => !key.startsWith(block) || page.rows === null || page.rev >= rev);
  }

  /** Where the sheet's own row stands in the list, as this version of the book or a later one has it; null when that is not known or it is not in it. */
  place(n: number, rev = 0): number | null {
    if (this.at.view === null) return n;
    for (const [key, { rows, rev: read }] of this.#pages) {
      const i = read < rev ? -1 : (rows?.findIndex((r) => r.n === n) ?? -1);
      if (i >= 0) return Number(key.split(':')[0]) * PAGE_ROWS + i + 1;
    }
    return null;
  }

  /** A cell; null when it is empty, undefined while it is not read. */
  cell(row: number, col: number): SheetCell | null | undefined {
    const n = this.number(row);
    const early = n === null ? undefined : this.#early.get(`${String(n)}:${String(col)}`);
    if (early) return early.cell;
    const page = this.#page(row, col);
    if (!page?.rows) return undefined;
    return page.rows[(row - 1) % PAGE_ROWS]?.cells[(col - 1) % PAGE_COLS] ?? null;
  }

  /** Changes whenever a cell of the row between these columns may have. */
  stamp(row: number, left: number, right: number): string {
    const out: number[] = [];
    for (let block = Math.floor((left - 1) / PAGE_COLS); block <= Math.floor((right - 1) / PAGE_COLS); block++) out.push(this.#page(row, block * PAGE_COLS + 1)?.stamp ?? 0);
    return out.join(' ');
  }

  /** Shows what was typed before main has answered. */
  put(cells: readonly { n: number; col: number; cell: SheetCell | null }[]): { done: (rev: number | null) => void } {
    const mine = cells.map(({ n, col, cell }) => [`${String(n)}:${String(col)}`, { cell, rev: null } as Early] as const);
    for (const [key, early] of mine) this.#early.set(key, early);
    this.#touch();
    return {
      done: (rev) => {
        for (const [key, early] of mine) {
          if (this.#early.get(key) !== early) continue;
          if (rev === null) this.#early.delete(key);
          else early.rev = rev;
        }
        if (rev === null) this.#touch();
      },
    };
  }
  #touch(): void {
    for (const page of this.#pages.values()) page.stamp = ++this.#stamps;
    this.#told();
  }

  /** Another version of the book: what is on screen is read again, the rest when it is wanted. */
  newer(rev: number): void {
    this.#rev = rev;
  }

  /** Asks for the pages of an area that are missing or old. */
  want({ top, left, bottom, right }: Area): void {
    for (let r = Math.floor((top - 1) / PAGE_ROWS); r <= Math.floor((bottom - 1) / PAGE_ROWS); r++) {
      for (let c = Math.floor((left - 1) / PAGE_COLS); c <= Math.floor((right - 1) / PAGE_COLS); c++) void this.#read(r, c);
    }
    this.#trim();
  }

  async #read(r: number, c: number): Promise<void> {
    const key = `${String(r)}:${String(c)}`;
    const rev = this.#rev;
    const page = this.#pages.get(key) ?? { rev: -1, rows: null, asked: null, used: 0, stamp: 0 };
    this.#pages.set(key, page);
    page.used = ++this.#clock;
    if (page.rev >= rev || (page.asked !== null && page.asked >= rev)) return;
    page.asked = rev;
    const answer = await sheetRows(this.bridge, { ...this.at, from: r * PAGE_ROWS + 1, count: PAGE_ROWS, col: c * PAGE_COLS + 1, cols: PAGE_COLS });
    if (this.#pages.get(key) !== page || page.asked !== rev) return;
    page.asked = null;
    this.problem = answer.ok ? null : answer.problem;
    if (answer.ok) {
      page.rev = rev;
      page.rows = answer.rows;
      page.stamp = ++this.#stamps;
      if (this.at.view !== null) this.total = answer.total;
      this.#settled(answer.rows, c, rev);
    }
    this.#told();
  }

  /** What was typed is in the page now. */
  #settled(rows: readonly { n: number }[], c: number, rev: number): void {
    if (this.#early.size === 0) return;
    const there = new Set(rows.map((x) => x.n));
    const last = rows.at(-1)?.n ?? 0;
    for (const [key, early] of this.#early) {
      const [n = 0, col = 0] = key.split(':').map(Number);
      const inPage = Math.floor((col - 1) / PAGE_COLS) === c && (there.has(n) || (rows.length < PAGE_ROWS && n > last));
      if (inPage && early.rev !== null && early.rev <= rev) this.#early.delete(key);
    }
  }

  #trim(): void {
    const spare = [...this.#pages].filter(([, p]) => p.asked === null).sort((a, b) => a[1].used - b[1].used);
    for (const [key] of spare.slice(0, Math.max(0, this.#pages.size - PAGES_KEPT))) this.#pages.delete(key);
  }

  /** The cells of an area, those that are not on hand read first; null when one could not be. */
  async load({ top, left, bottom, right }: Area, wanted: () => boolean = () => true): Promise<{ n: number; cells: (SheetCell | null)[] }[] | null> {
    const width = right - left + 1;
    const out: { n: number; cells: (SheetCell | null)[] }[] = [];
    const jobs: { from: number; count: number; col: number; cols: number }[] = [];
    for (let from = top; from <= bottom; from += PAGE_ROWS) for (let col = left; col <= right; col += PAGE_COLS) jobs.push({ from, count: Math.min(PAGE_ROWS, bottom - from + 1), col, cols: Math.min(PAGE_COLS, right - col + 1) });
    for (let i = 0; i < jobs.length; i += PAGES_AT_ONCE) {
      if (!wanted()) return null;
      const answers = await Promise.all(jobs.slice(i, i + PAGES_AT_ONCE).map(async (job) => ({ job, answer: await sheetRows(this.bridge, { ...this.at, ...job }) })));
      for (const { job, answer } of answers) {
        if (!answer.ok) return null;
        answer.rows.forEach(({ n, cells }, r) => {
          const row = (out[job.from - top + r] ??= { n, cells: Array<SheetCell | null>(width).fill(null) });
          cells.forEach((cell, c) => (row.cells[job.col - left + c] = cell));
        });
      }
    }
    return out;
  }

  /** The same cells when every one of them is on hand, else null. */
  onHand({ top, left, bottom, right }: Area): { n: number; cells: (SheetCell | null)[] }[] | null {
    const out: { n: number; cells: (SheetCell | null)[] }[] = [];
    for (let row = top; row <= bottom; row++) {
      const n = this.number(row);
      const cells: (SheetCell | null)[] = [];
      for (let col = left; col <= right; col++) {
        const cell = this.cell(row, col);
        if (cell === undefined || n === null) return null;
        cells.push(cell);
      }
      if (n !== null) out.push({ n, cells });
    }
    return out;
  }

  retry(): void {
    this.problem = null;
    this.#told();
  }
}

/** The rows of a sheet for the screen. A new store when the book, the sheet or the filter is another. */
export function useSheetRows(bridge: MajarraBridge, token: string, sheet: string, view: string | null, rev: number): RowStore {
  const [held, setHeld] = useState(() => ({ token, sheet, view, store: new RowStore(bridge, { token, sheet, view }, rev) }));
  let now = held;
  if (held.token !== token || held.sheet !== sheet || held.view !== view) {
    now = { token, sheet, view, store: new RowStore(bridge, { token, sheet, view }, rev) };
    setHeld(now);
  }
  const { store } = now;
  useSyncExternalStore(store.subscribe, store.version);
  useEffect(() => store.newer(rev), [store, rev]);
  return store;
}
