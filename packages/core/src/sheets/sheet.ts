import { type Box, parseBox } from './address.js';
import type { Cell, CellCodec, Row, RowTable } from './grid.js';
import { attr, child, childrenOf, isTrue, parseXml, type XmlNode } from './xml.js';

/** Widths of one or more columns, as `<col>` gives them. */
export interface ColumnRun {
  readonly from: number;
  readonly to: number;
  readonly look: number;
  /** In characters, null when the element gives none. */
  readonly width: number | null;
  readonly hidden: boolean;
  readonly open: string;
}

export interface SheetParts {
  /** Stays the same when the sheet is renamed or moved. */
  readonly id: number;
  readonly name: string;
  readonly part: string;
  readonly hidden: boolean;
  readonly rows: RowTable;
  /** The sheet's text without its rows: `<sheetData/>` marks where they go. Empty in a CSV. */
  readonly frame: string;
  /** Another object once rows or columns moved, so a cell's place no longer means the same cell. */
  readonly layout: object;
  /** The cells of data tables, and of array formulas that fill more than one. */
  readonly spills: readonly Box[];
}

/** One sheet at one moment. A change gives a new `Sheet`. */
export class Sheet implements SheetParts {
  readonly id: number;
  readonly name: string;
  readonly part: string;
  readonly hidden: boolean;
  readonly rows: RowTable;
  readonly frame: string;
  readonly layout: object;
  readonly spills: readonly Box[];
  #root: XmlNode | null | undefined;
  #size: { rows: number; cols: number; hidden: number; cells: number } | undefined;
  #merges: readonly Box[] | undefined;
  #columns: readonly ColumnRun[] | undefined;

  constructor(
    readonly codec: CellCodec,
    parts: SheetParts,
  ) {
    this.id = parts.id;
    this.name = parts.name;
    this.part = parts.part;
    this.hidden = parts.hidden;
    this.rows = parts.rows;
    this.frame = parts.frame;
    this.layout = parts.layout;
    this.spills = parts.spills;
  }

  with(change: Partial<SheetParts>): Sheet {
    return new Sheet(this.codec, { ...this.parts(), ...change });
  }

  private parts(): SheetParts {
    return { id: this.id, name: this.name, part: this.part, hidden: this.hidden, rows: this.rows, frame: this.frame, layout: this.layout, spills: this.spills };
  }

  get root(): XmlNode | null {
    return (this.#root ??= parseXml(this.frame));
  }

  /** The last row and column that hold something, the hidden rows and all cells, counted. */
  get size(): { readonly rows: number; readonly cols: number; readonly hidden: number; readonly cells: number } {
    if (!this.#size) {
      const size = { rows: 0, cols: 0, hidden: 0, cells: 0 };
      this.rows.each((row, n) => {
        if (row.width > 0) size.rows = n;
        size.cols = Math.max(size.cols, row.width);
        if (row.hidden) size.hidden++;
        size.cells += row.count;
      });
      this.#size = size;
    }
    return this.#size;
  }

  get merges(): readonly Box[] {
    return (this.#merges ??= childrenOf(child(this.root, 'mergeCells'), 'mergeCell').flatMap((n) => parseBox(attr(n.open, 'ref') ?? '') ?? []));
  }

  get columns(): readonly ColumnRun[] {
    return (this.#columns ??= childrenOf(child(this.root, 'cols'), 'col').map(({ open }) => {
      const width = attr(open, 'width');
      return {
        from: Number(attr(open, 'min')),
        to: Number(attr(open, 'max')),
        look: Number(attr(open, 'style') ?? 0),
        width: width === undefined ? null : Number(width),
        hidden: isTrue(attr(open, 'hidden')),
        open,
      };
    }));
  }

  row(n: number): Row | undefined {
    return this.rows.get(n);
  }

  cell(r: number, c: number): Cell | undefined {
    return this.rows.get(r)?.cell(c);
  }

  /** The look an empty place has: its row's when that is set, else its column's. */
  lookAt(r: number, c: number): number {
    const row = this.rows.get(r)?.open ?? '';
    if (this.frame && isTrue(attr(row, 'customFormat'))) return Number(attr(row, 's') ?? 0);
    return this.columns.find((run) => c >= run.from && c <= run.to)?.look ?? 0;
  }
}
