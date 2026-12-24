import type { SheetTab } from './api';
import { readArea, type Area, type At } from './cells';

/** A row is this high everywhere, so any row's place is known without reading it. */
export const ROW_H = 28;
export const COL_W = 100;
export const COL_W_MIN = 24;
export const COL_W_MAX = 800;

/** The left edge of every column up to `cols`, then the end of the last one. */
export function columnEdges(tab: Pick<SheetTab, 'widths'>, cols: number, sizing: { col: number; px: number } | null = null): number[] {
  const x = [0];
  for (let col = 1; col <= cols; col++) x.push((x[col - 1] ?? 0) + (sizing?.col === col ? sizing.px : (tab.widths[String(col)] ?? COL_W)));
  return x;
}

/** The column that holds this place, the nearest one past either end. */
export function columnAt(x: readonly number[], px: number): number {
  let low = 1;
  let high = x.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (px < (x[mid] ?? 0)) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** Room for the longest row number. */
export const gutterFor = (rows: number): number => 18 + 8 * Math.max(2, String(rows).length);

export const mergesOf = (tab: Pick<SheetTab, 'merges'>): Area[] => tab.merges.map(readArea).filter((a) => a !== null);
export const mergeAt = (merges: readonly Area[], { row, col }: At): Area | undefined => merges.find((m) => row >= m.top && row <= m.bottom && col >= m.left && col <= m.right);
