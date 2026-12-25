import type { CellIn } from '@majarra/shared';

/** The rows of a sheet, kept so that a change makes a new table and shares everything it did not touch. */

/** n number, s text, b boolean, e error, z a cell with nothing but its look. */
export type CellKind = 'n' | 's' | 'b' | 'e' | 'z';
export type CellValue = string | number | boolean | null;

export interface Cell {
  readonly c: number;
  /** Which look of `styles.xml` it has. */
  readonly s: number;
  readonly k: CellKind;
  /** What the file says it holds; for a formula, the result that was saved. */
  readonly v: CellValue;
  /** The formula as the file writes it, without the equals sign. */
  readonly f: string | null;
  /** The shared formula it belongs to in the file, 0 for none. */
  readonly group: number;
  /** The cells an array formula or a data table fills, or null. */
  readonly spill: string | null;
  /** How the file writes it at its row's own place. */
  readonly raw: string;
  /**
   * Only Excel works this cell out: `kept` shows the result saved in the file, and `stale` says that
   * something it uses has changed since.
   */
  readonly mark?: 'kept' | 'stale';
  /** The number of the bot's change that wrote it. */
  readonly bot?: number;
}

/** Reads and writes the cells of one file format. */
export interface CellCodec {
  read(row: Row): Cell[];
  /** A cell with a new content. `old` gives what is kept from the cell that was there. */
  make(r: number, c: number, s: number, v: CellIn, old: Cell | undefined): Cell;
  /** The same cell written for another place. */
  place(cell: Cell, r: number, c: number): Cell;
  /** A row with nothing in it. */
  blank(n: number): Row;
  /** The whole row as the file writes it at row `n`. */
  write(row: Row, n: number): string;
}

export interface RowParts {
  /** The row this text is right for. */
  readonly at: number;
  /** The row's own text, while nothing in it changed. */
  readonly raw: string | null;
  /** Its opening tag, or in a CSV its line break. */
  readonly open: string;
  /** The last column that holds something. */
  readonly width: number;
  readonly formulas: boolean;
  readonly hidden: boolean;
  /** How many cells it has, empty ones with a look included. */
  readonly count: number;
}

export class Row implements RowParts {
  readonly at: number;
  readonly raw: string | null;
  readonly open: string;
  readonly width: number;
  readonly formulas: boolean;
  readonly hidden: boolean;
  readonly count: number;
  #cells: readonly Cell[] | null;
  #stale: boolean | null = null;

  constructor(
    private readonly codec: CellCodec,
    parts: RowParts,
    cells: readonly Cell[] | null = null,
  ) {
    this.at = parts.at;
    this.raw = parts.raw;
    this.open = parts.open;
    this.width = parts.width;
    this.formulas = parts.formulas;
    this.hidden = parts.hidden;
    this.count = parts.count;
    this.#cells = cells;
  }

  get cells(): readonly Cell[] {
    return (this.#cells ??= this.codec.read(this));
  }

  /** Whether a cell of it shows a result that is out of date. As the file writes a row, none does. */
  get stale(): boolean {
    return this.#cells !== null && (this.#stale ??= this.#cells.some((cell) => cell.mark === 'stale'));
  }

  cell(c: number): Cell | undefined {
    const cells = this.cells;
    let low = 0;
    let high = cells.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const at = cells[mid]?.c ?? 0;
      if (at === c) return cells[mid];
      if (at < c) low = mid + 1;
      else high = mid - 1;
    }
    return undefined;
  }

  /** The row with other cells, in column order. */
  with(cells: readonly Cell[], open = this.open): Row {
    const width = cells.findLast((cell) => cell.k !== 'z' || cell.f !== null)?.c ?? 0;
    return new Row(this.codec, { at: this.at, raw: null, open, width, formulas: cells.some((c) => c.f !== null), hidden: this.hidden, count: cells.length }, cells);
  }

  /** The same row, still written as it was, with cells that say more about themselves. */
  noted(cells: readonly Cell[]): Row {
    return new Row(this.codec, this.parts(), cells);
  }

  /** The row for another place, its cells written for it. */
  placed(n: number): Row {
    if (n === this.at) return this;
    return new Row(this.codec, { ...this.parts(), at: n, raw: null }, this.cells.map((cell) => this.codec.place(cell, n, cell.c)));
  }

  write(n: number): string {
    return this.raw !== null && this.at === n ? this.raw : this.codec.write(this, n);
  }

  private parts(): RowParts {
    return { at: this.at, raw: this.raw, open: this.open, width: this.width, formulas: this.formulas, hidden: this.hidden, count: this.count };
  }
}

const BLOCK_BITS = 8;
const BLOCK = 1 << BLOCK_BITS;
type Block = readonly (Row | undefined)[];

/** Rows by number, from 1. */
export class RowTable {
  static readonly empty = new RowTable([]);

  private constructor(private readonly blocks: readonly (Block | undefined)[]) {}

  static of(rows: Iterable<readonly [number, Row]>): RowTable {
    const blocks: (Row | undefined)[][] = [];
    for (const [n, row] of rows) (blocks[(n - 1) >> BLOCK_BITS] ??= [])[(n - 1) & (BLOCK - 1)] = row;
    return new RowTable(blocks);
  }

  get(n: number): Row | undefined {
    return this.blocks[(n - 1) >> BLOCK_BITS]?.[(n - 1) & (BLOCK - 1)];
  }

  with(changes: ReadonlyMap<number, Row | undefined>): RowTable {
    const blocks = [...this.blocks];
    const own = new Set<number>();
    for (const [n, row] of changes) {
      const b = (n - 1) >> BLOCK_BITS;
      let block = blocks[b] as (Row | undefined)[] | undefined;
      if (!block || !own.has(b)) {
        block = block ? [...block] : [];
        blocks[b] = block;
        own.add(b);
      }
      block[(n - 1) & (BLOCK - 1)] = row;
    }
    return new RowTable(blocks);
  }

  /** The number of the last row there is, 0 for none. */
  get last(): number {
    const b = this.blocks.length - 1;
    const block = this.blocks[b];
    const i = block?.findLastIndex((row) => row !== undefined) ?? -1;
    if (i >= 0) return b * BLOCK + i + 1;
    let last = 0;
    this.each((_, n) => (last = n));
    return last;
  }

  /** Every row there is, in order. */
  each(visit: (row: Row, n: number) => void): void {
    for (let b = 0; b < this.blocks.length; b++) {
      const block = this.blocks[b];
      if (!block) continue;
      for (let i = 0; i < block.length; i++) {
        const row = block[i];
        if (row) visit(row, b * BLOCK + i + 1);
      }
    }
  }

  /** The rows that are not the same object in both tables. */
  differing(other: RowTable, visit: (n: number, mine: Row | undefined, theirs: Row | undefined) => void): void {
    for (let b = 0; b < Math.max(this.blocks.length, other.blocks.length); b++) {
      const a = this.blocks[b];
      const o = other.blocks[b];
      if (a === o) continue;
      for (let i = 0; i < BLOCK; i++) if (a?.[i] !== o?.[i]) visit(b * BLOCK + i + 1, a?.[i], o?.[i]);
    }
  }
}
