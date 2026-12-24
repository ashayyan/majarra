import { between, type Area, type At } from './cells';

/** What is chosen in a sheet: `at` is the cell that is typed in, `to` the corner across from it. */
export interface Selection {
  at: At;
  to: At;
  /** Whole rows, whole columns or everything, chosen on the headers. */
  lines?: 'row' | 'col' | 'all' | undefined;
}
/** How far the sheet reaches: the last line there is to stand on, and the last that holds something. */
export interface Reach {
  rows: number;
  cols: number;
  usedRows: number;
  usedCols: number;
}
export type Step = 'up' | 'down' | 'left' | 'right';

export const START: Selection = { at: { row: 1, col: 1 }, to: { row: 1, col: 1 } };
export const cellOnly = (at: At): Selection => ({ at, to: at });
export const isOne = (s: Selection): boolean => !s.lines && s.at.row === s.to.row && s.at.col === s.to.col;

export function areaOf({ at, to, lines }: Selection, reach: Pick<Reach, 'rows' | 'cols'>): Area {
  const area = { top: Math.min(at.row, to.row), left: Math.min(at.col, to.col), bottom: Math.max(at.row, to.row), right: Math.max(at.col, to.col) };
  if (lines === 'row' || lines === 'all') Object.assign(area, { left: 1, right: reach.cols });
  if (lines === 'col' || lines === 'all') Object.assign(area, { top: 1, bottom: reach.rows });
  return area;
}

/** The part of a choice that can hold something: whole lines end where the sheet's cells do. */
export function usedArea(s: Selection, reach: Reach): Area {
  const area = areaOf(s, reach);
  if (s.lines === 'row' || s.lines === 'all') area.right = Math.max(1, reach.usedCols);
  if (s.lines === 'col' || s.lines === 'all') area.bottom = Math.max(1, reach.usedRows);
  return area;
}

export const inReach = ({ row, col }: At, reach: Pick<Reach, 'rows' | 'cols'>): At => ({ row: between(1, row, reach.rows), col: between(1, col, reach.cols) });

const BY: Readonly<Record<Step, readonly [number, number]>> = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] };
export const stepped = ({ row, col }: At, step: Step, by = 1): At => ({ row: row + BY[step][0] * by, col: col + BY[step][1] * by });

/**
 * Where Ctrl and an arrow go: the end of the filled cells ahead, or the next filled one across a
 * gap. `filled` answers null for a cell that is not read yet; from there it is the sheet's own edge.
 */
export function edge(from: At, step: Step, reach: Reach, filled: (at: At) => boolean | null): At {
  const back = step === 'up' || step === 'left';
  const last: At = step === 'up' || step === 'down' ? { row: back ? 1 : Math.max(reach.usedRows, 1), col: from.col } : { row: from.row, col: back ? 1 : Math.max(reach.usedCols, 1) };
  const past = (at: At) => (back ? at.row < last.row || at.col < last.col : at.row > last.row || at.col > last.col);
  let at = stepped(from, step);
  if (past(at)) return back ? from : { row: Math.max(from.row, last.row), col: Math.max(from.col, last.col) };
  const run = filled(from) === true && filled(at) === true;
  for (;;) {
    const next = stepped(at, step);
    const here = filled(at);
    if (here === null) return last;
    if (!run && here) return at;
    if (past(next)) return last;
    if (run && filled(next) === false) return at;
    at = next;
  }
}

/** The area a fill covers when its handle is dragged to `to`: along one side only, the one pulled furthest. */
export function fillArea(from: Area, to: At): Area {
  const down = to.row - from.bottom;
  const up = from.top - to.row;
  const right = to.col - from.right;
  const left = from.left - to.col;
  const most = Math.max(down, up, right, left);
  if (most <= 0) return from;
  if (most === down) return { ...from, bottom: to.row };
  if (most === up) return { ...from, top: to.row };
  return most === right ? { ...from, right: to.col } : { ...from, left: to.col };
}

/** Where a block of lines lands when it is dropped in front of `to`; null when it would stay where it is. */
export const landing = (from: number, count: number, to: number): number | null => (to >= from && to <= from + count ? null : to);
