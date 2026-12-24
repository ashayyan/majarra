/** Where a cell stands. Rows and columns count from 1, as main and the person do. */
export interface At {
  row: number;
  col: number;
}
export interface Area {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export const ROW_MAX = 1_048_576;
export const COL_MAX = 16_384;

/** 1 is A, 27 is AA. */
export function colName(col: number): string {
  let name = '';
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}
export const colNumber = (name: string): number => [...name.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

export const cellName = ({ row, col }: At): string => `${colName(col)}${String(row)}`;

/** `B2`, or `B2:C5` when it is more than one cell. */
export function areaName({ top, left, bottom, right }: Area): string {
  const from = cellName({ row: top, col: left });
  return top === bottom && left === right ? from : `${from}:${cellName({ row: bottom, col: right })}`;
}

/** Reads `b2`, `B2:C5`, `B:C` and `2:5`; null for anything else. */
export function readArea(text: string): Area | null {
  const m = /^\$?([a-z]{1,3})?\$?(\d{1,7})?(?::\$?([a-z]{1,3})?\$?(\d{1,7})?)?$/i.exec(text.trim());
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  const pair = text.includes(':');
  const [c1, r1, c2, r2] = pair ? [m[1], m[2], m[3], m[4]] : [m[1], m[2], m[1], m[2]];
  // One end cannot be a cell and the other a whole line.
  if ((c1 === undefined) !== (c2 === undefined) || (r1 === undefined) !== (r2 === undefined)) return null;
  if (!pair && (c1 === undefined || r1 === undefined)) return null;
  const cols = c1 === undefined || c2 === undefined ? [1, COL_MAX] : [colNumber(c1), colNumber(c2)];
  const rows = r1 === undefined || r2 === undefined ? [1, ROW_MAX] : [Number(r1), Number(r2)];
  const area = { top: Math.min(...rows), left: Math.min(...cols), bottom: Math.max(...rows), right: Math.max(...cols) };
  return area.top >= 1 && area.bottom <= ROW_MAX && area.right <= COL_MAX ? area : null;
}

export const holds = (area: Area, { row, col }: At): boolean => row >= area.top && row <= area.bottom && col >= area.left && col <= area.right;
export const sizeOf = ({ top, left, bottom, right }: Area): number => (bottom - top + 1) * (right - left + 1);
export const between = (min: number, n: number, max: number): number => Math.max(min, Math.min(max, n));
