import type { CellIn } from '@majarra/shared';
import { type CsvFile, type CsvLine, csvField, csvFields, csvNumber, csvText } from './csv.js';
import { type Cell, type CellCodec, Row } from './grid.js';

/** Reads and writes the fields of a CSV line as cells. */
export class CsvCells implements CellCodec {
  /** Whether numbers in this file have a decimal comma. */
  readonly #comma: boolean;

  constructor(private readonly file: Pick<CsvFile, 'separator' | 'lines'>) {
    this.#comma = file.separator === ';' && file.lines.slice(0, 50).some((l) => csvFields(l.raw, ';').some((f) => /^-?\d+,\d+$/.test(f)));
  }

  row(line: CsvLine, n: number): Row {
    const fields = csvFields(line.raw, this.file.separator);
    return new Row(this, { at: n, raw: line.raw, open: line.end, width: fields.findLastIndex((f) => f !== '' && f !== '""') + 1, formulas: false, hidden: false, count: fields.length });
  }

  read(row: Row): Cell[] {
    return csvFields(row.raw ?? '', this.file.separator).map((field, i) => this.cell(i + 1, field));
  }

  private cell(c: number, raw: string): Cell {
    const text = csvText(raw);
    const number = csvNumber(text, this.file.separator);
    const base = { c, s: 0, f: null, group: 0, spill: null, raw };
    if (number !== null) return { ...base, k: 'n', v: number };
    return text === '' ? { ...base, k: 'z', v: null } : { ...base, k: 's', v: text };
  }

  make(_r: number, c: number, _s: number, v: CellIn): Cell {
    if (v !== null && typeof v === 'object') throw new Error('a CSV holds no formulas');
    const text = v === null ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v);
    return this.cell(c, csvField(typeof v === 'number' && this.#comma ? text.replace('.', ',') : text, this.file.separator));
  }

  place(cell: Cell, _r: number, c: number): Cell {
    return c === cell.c ? cell : { ...cell, c };
  }

  blank(n: number): Row {
    return new Row(this, { at: n, raw: null, open: '', width: 0, formulas: false, hidden: false, count: 0 }, []);
  }

  write(row: Row): string {
    const out: string[] = [];
    for (const cell of row.cells) out[cell.c - 1] = cell.raw;
    return Array.from(out, (field) => field ?? '').join(this.file.separator);
  }
}
