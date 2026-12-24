import type { SheetOp } from '../featureRequests';
import type { Selection } from './selection';

/** Rows or columns of a sheet that came, went or changed places, as main tells it. */
export type SheetLine =
  | { op: 'insert'; axis: 'row' | 'col'; at: number; count: number }
  | { op: 'delete'; axis: 'row' | 'col'; at: number; count: number }
  | { op: 'move'; axis: 'row' | 'col'; from: number; count: number; to: number };

export const isLine = (op: SheetOp): op is Extract<SheetOp, { axis: 'row' | 'col' }> => op.op === 'insert' || op.op === 'delete' || op.op === 'move';

/** What takes it back. */
export function inverse(line: SheetLine): SheetLine {
  if (line.op === 'insert') return { ...line, op: 'delete' };
  if (line.op === 'delete') return { ...line, op: 'insert' };
  const { from, count, to } = line;
  return to > from ? { ...line, from: to - count, to: from } : { ...line, from: to, to: from + count };
}

/** Where a line went; null when it is gone. */
export function followLine(n: number, line: SheetLine): number | null {
  if (line.op === 'insert') return n >= line.at ? n + line.count : n;
  if (line.op === 'delete') return n < line.at ? n : n < line.at + line.count ? null : n - line.count;
  const { from, count, to } = line;
  if (n >= from && n < from + count) return to > from ? n - from + to - count : n - from + to;
  if (to > from) return n >= from + count && n < to ? n - count : n;
  return n >= to && n < from ? n + count : n;
}

/** Where a line is after all of these; null when it is gone. */
export const follow = (n: number, axis: 'row' | 'col', lines: readonly SheetLine[]): number | null => lines.reduce<number | null>((at, line) => (at === null || line.axis !== axis ? at : followLine(at, line)), n);

/** The choice on the same cells after lines came, went or moved. One that is gone stays where it was. */
export function followed(selection: Selection, lines: readonly SheetLine[]): Selection {
  const { at, to } = selection;
  const place = (axis: 'row' | 'col') => {
    const [a, b] = [follow(at[axis], axis, lines), follow(to[axis], axis, lines)];
    return [a ?? b ?? at[axis], b ?? a ?? to[axis]] as const;
  };
  const [[row, endRow], [col, endCol]] = [place('row'), place('col')];
  return { ...selection, at: { row, col }, to: { row: endRow, col: endCol } };
}
