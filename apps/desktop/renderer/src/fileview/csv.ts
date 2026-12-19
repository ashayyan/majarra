/**
 * CSV and TSV for the file viewer (composer, 2026-12-19): RFC 4180 quoting, a quoted field may hold
 * the separator, quotes ("" inside) and line breaks. What a file ends with (a final line break,
 * CRLF or LF) is kept, so a file saved without edits comes back byte for byte.
 */
export interface Delimited {
  rows: string[][];
  /** The line break the file uses. */
  newline: '\r\n' | '\n';
  /** Whether the file ended with a line break. */
  trailingNewline: boolean;
}

export function parseDelimited(text: string, separator: ',' | '\t' = ','): Delimited {
  const src = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const newline: Delimited['newline'] = /\r\n/.test(src) ? '\r\n' : '\n';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  let fieldStarted = false;
  const endField = () => {
    row.push(field);
    field = '';
    fieldStarted = false;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const ch = src[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && !fieldStarted && field === '') {
      quoted = true;
      fieldStarted = true;
      i++;
      continue;
    }
    if (ch === separator) {
      endField();
      i++;
      continue;
    }
    if (ch === '\r' && src[i + 1] === '\n') {
      endRow();
      i += 2;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      endRow();
      i++;
      continue;
    }
    field += ch;
    fieldStarted = true;
    i++;
  }
  const trailingNewline = src.length > 0 && (src.endsWith('\n') || src.endsWith('\r')) && !quoted;
  if (field !== '' || row.length > 0 || fieldStarted) endRow();
  return { rows, newline, trailingNewline };
}

const needsQuotes = (field: string, separator: string): boolean =>
  field.includes(separator) || field.includes('"') || field.includes('\n') || field.includes('\r') || /^\s|\s$/.test(field);

export function serializeDelimited(doc: Delimited, separator: ',' | '\t' = ','): string {
  const lines = doc.rows.map((row) => row.map((f) => (needsQuotes(f, separator) ? `"${f.replace(/"/g, '""')}"` : f)).join(separator));
  return lines.join(doc.newline) + (doc.trailingNewline && lines.length > 0 ? doc.newline : '');
}

/** Every row the same width (the widest), so a grid can edit it. */
export function squared(rows: readonly (readonly string[])[]): string[][] {
  const width = Math.max(1, ...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...Array<string>(width - r.length).fill('')]);
}

/** Rows sorted by one column: numbers as numbers, else words in the given language; the header stays first. */
export function sortRows(rows: readonly string[][], column: number, direction: 'asc' | 'desc', locale: string, header: boolean): string[][] {
  const head = header ? rows.slice(0, 1) : [];
  const body = header ? rows.slice(1) : [...rows];
  const sorted = [...body].sort((a, b) => compareCells(a[column] ?? '', b[column] ?? '', locale, direction));
  return [...head, ...sorted];
}

/** Two cells in order: both numbers compare as numbers, else as words; empty cells go last either way. */
export function compareCells(a: string, b: string, locale: string, direction: 'asc' | 'desc' = 'asc'): number {
  if (a.trim() === '' || b.trim() === '') return a.trim() === b.trim() ? 0 : a.trim() === '' ? 1 : -1;
  return (direction === 'asc' ? 1 : -1) * compareFilled(a, b, locale);
}

function compareFilled(a: string, b: string, locale: string): number {
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na !== null && nb !== null) return na - nb;
  return a.localeCompare(b, locale, { numeric: true, sensitivity: 'base' });
}

/** A cell as a number ("1,200", "4.5%", "-3"), or null. */
export function toNumber(cell: string): number | null {
  const clean = cell.trim().replace(/[,\s٬]/g, '').replace(/[%٪]$/, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(clean)) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}
