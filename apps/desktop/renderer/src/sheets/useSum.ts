import { useEffect, useState } from 'react';
import type { SheetCell } from './api';
import { areaName, sizeOf } from './cells';
import { isOne, usedArea } from './selection';
import type { SheetGridState } from './useSheetGrid';

/** The most cells that are added up. */
const SUM_CELLS_MAX = 200_000;
/** A choice that still grows is not added up at every step. */
const PAUSE = 150;

export interface Sum {
  /** Cells that hold something, and those that hold a number. */
  filled: number;
  numbers: number;
  sum: number;
}

function add(rows: readonly { cells: readonly (SheetCell | null)[] }[]): Sum {
  const out = { filled: 0, numbers: 0, sum: 0 };
  for (const { cells } of rows) {
    for (const cell of cells) {
      if (cell === null || cell.t === '') continue;
      out.filled++;
      const n = cell.k === 'n' ? Number(cell.v ?? cell.t.replace(/,/g, '')) : Number.NaN;
      if (Number.isNaN(n)) continue;
      out.numbers++;
      out.sum += n;
    }
  }
  return out;
}

/** What the chosen cells come to; null for a single cell, or while it is worked out. */
export function useSum(grid: SheetGridState, rev: number): Sum | null {
  const { store, selection, reach } = grid;
  const area = usedArea(selection, reach);
  const key = isOne(selection) || sizeOf(area) > SUM_CELLS_MAX ? null : `${areaName(area)} ${String(rev)}`;
  const here = key === null ? null : store.onHand(area);
  const [far, setFar] = useState<{ key: string; sum: Sum } | null>(null);
  const missing = key !== null && here === null;
  const { top, left, bottom, right } = area;
  useEffect(() => {
    if (!missing || key === null) return;
    let live = true;
    const timer = setTimeout(() => void store.load({ top, left, bottom, right }, () => live).then((rows) => rows && live && setFar({ key, sum: add(rows) })), PAUSE);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [store, missing, key, top, left, bottom, right]);
  if (here) return add(here);
  return far?.key === key ? (far?.sum ?? null) : null;
}
