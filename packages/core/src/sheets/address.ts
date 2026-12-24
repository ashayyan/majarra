import { SHEET_COL_MAX, SHEET_ROW_MAX } from '@majarra/shared';

/** Rows and columns count from 1, both ends included. */
export interface Box {
  readonly r1: number;
  readonly c1: number;
  readonly r2: number;
  readonly c2: number;
}

export interface Area extends Box {
  readonly sheet: string;
}

export function colName(col: number): string {
  let out = '';
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

export function colNumber(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) & 31);
  return n;
}

export const cellName = (r: number, c: number): string => `${colName(c)}${r}`;

/** `B7` as row and column, or null when it is not a cell of a sheet. */
export function parseCell(at: string): { r: number; c: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})$/.exec(at);
  if (!m) return null;
  const c = colNumber(m[1] ?? '');
  const r = Number(m[2]);
  return r <= SHEET_ROW_MAX && c <= SHEET_COL_MAX ? { r, c } : null;
}

/** `B7`, `A1:C3`, `A:C` or `2:5`, corners in any order, or null. */
export function parseBox(range: string): Box | null {
  const [from = '', to = from, more] = range.split(':');
  if (more !== undefined) return null;
  const a = parseCell(from);
  const b = parseCell(to);
  if (a && b) return { r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) };
  const cols = /^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})$/.exec(range);
  if (cols) {
    const c = [colNumber(cols[1] ?? ''), colNumber(cols[2] ?? '')].sort((x, y) => x - y) as [number, number];
    return c[1] <= SHEET_COL_MAX ? { r1: 1, c1: c[0], r2: SHEET_ROW_MAX, c2: c[1] } : null;
  }
  const rows = /^\$?(\d{1,7}):\$?(\d{1,7})$/.exec(range);
  if (!rows) return null;
  const r = [Number(rows[1]), Number(rows[2])].sort((x, y) => x - y) as [number, number];
  return r[0] >= 1 && r[1] <= SHEET_ROW_MAX ? { r1: r[0], c1: 1, r2: r[1], c2: SHEET_COL_MAX } : null;
}

export function boxName(box: Box): string {
  const from = cellName(box.r1, box.c1);
  return box.r1 === box.r2 && box.c1 === box.c2 ? from : `${from}:${cellName(box.r2, box.c2)}`;
}

export const inBox = (box: Box, r: number, c: number): boolean => r >= box.r1 && r <= box.r2 && c >= box.c1 && c <= box.c2;

export const boxesMeet = (a: Box, b: Box): boolean => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;

export const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
