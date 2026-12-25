import { memo, type ReactNode } from 'react';
import { useT, type MessageKey } from '../i18n';
import type { SheetCell, SheetMark } from './api';
import type { Area } from './cells';
import { mergeAt, ROW_H } from './layout';
import type { RowStore } from './useSheetRows';
import { whyWords } from './words';

export const MARK_KEYS: Readonly<Record<SheetMark, MessageKey>> = { kept: 'sheetMarkKept', stale: 'sheetMarkStale', bot: 'sheetMarkBot', clash: 'sheetMarkClash' };

/** The most empty columns long words run over. */
const SPILL_MAX = 12;
const CHAR_W = 7;

export interface SheetRowProps {
  /** Its place in the list, and the sheet's own number for it (null while a filtered row is read). */
  row: number;
  n: number | null;
  store: RowStore;
  /** Changes when a cell in it does. */
  stamp: string;
  id: string;
  /** From the top of what it stands in. */
  y: number;
  x: readonly number[];
  gutter: number;
  /** Columns that stay in sight, and the ones on screen. */
  frozen: number;
  left: number;
  right: number;
  merges: readonly Area[];
  /** The chosen columns here, 0 when none is; and whether the choice begins or ends with this row. */
  from: number;
  to: number;
  first: boolean;
  last: boolean;
  /** The active column when the active cell is here. */
  active: number;
  /** The whole row is chosen. */
  whole: boolean;
  handle: boolean;
  editor: ReactNode;
}

/** One row: its number, the columns that stay, and the cells on screen. */
export const SheetRow = memo(function SheetRow(p: SheetRowProps) {
  const t = useT();
  const { row, store, x, gutter, frozen } = p;
  const width = (col: number) => (x[col] ?? 0) - (x[col - 1] ?? 0);
  const cols: number[] = [];
  for (let col = Math.max(p.left, frozen + 1); col <= p.right; col++) cols.push(col);
  if (p.active > frozen && (p.active < p.left || p.active > p.right)) cols.push(p.active);
  const merges = p.merges.filter((m) => row >= m.top && row <= m.bottom);

  /** How far words that do not fit run over the empty cells after them. */
  const spill = (cell: SheetCell, col: number): number | undefined => {
    if (cell.k !== 's' || cell.t.length * CHAR_W + 16 <= width(col) || cell.t.includes('\n')) return undefined;
    let end = col;
    while (end < Math.min(col + SPILL_MAX, x.length - 1) && end !== frozen && store.cell(row, end + 1) === null && end + 1 !== p.active && cell.t.length * CHAR_W + 16 > (x[end] ?? 0) - (x[col - 1] ?? 0)) end++;
    return end === col ? undefined : (x[end] ?? 0) - (x[col - 1] ?? 0);
  };

  const draw = (col: number, stays: boolean) => {
    const merged = mergeAt(merges, { row, col });
    // Its first cell covers the rest of a merged one.
    if (merged && (merged.top !== row || merged.left !== col)) return stays ? <span key={col} style={{ inlineSize: width(col) }} className="sg-stay" /> : null;
    if (width(col) === 0) return null;
    const cell = store.cell(row, col);
    const active = p.active === col;
    const chosen = col >= p.from && col <= p.to;
    const wide = cell && !merged && !(active && p.editor) ? spill(cell, col) : undefined;
    const edges = chosen ? `${p.first ? 't' : ''}${p.last ? 'b' : ''}${col === p.from ? 's' : ''}${col === p.to ? 'e' : ''}` : '';
    const mark = whyWords(t, cell) ?? (cell?.m && t(MARK_KEYS[cell.m]));
    return (
      <div
        key={col}
        id={`${p.id}-${String(row)}-${String(col)}`}
        role="gridcell"
        aria-colindex={col + 1}
        aria-selected={chosen || active}
        className={stays ? 'sg-cell sg-stay' : 'sg-cell'}
        data-k={cell?.k}
        data-mark={cell?.m}
        data-bold={cell?.b}
        data-active={active || undefined}
        data-in={(chosen && !active) || undefined}
        data-edges={edges || undefined}
        data-merged={merged ? '' : undefined}
        title={mark || undefined}
        style={{
          inlineSize: merged ? (x[merged.right] ?? 0) - (x[merged.left - 1] ?? 0) : width(col),
          ...(merged && { blockSize: (merged.bottom - merged.top + 1) * ROW_H }),
          insetInlineStart: gutter + (x[col - 1] ?? 0),
        }}
      >
        {active && p.editor ? (
          p.editor
        ) : (
          <span className="sg-text" dir="auto" data-spill={wide === undefined ? undefined : ''} style={wide === undefined ? undefined : { inlineSize: wide }}>
            {cell?.t}
          </span>
        )}
        {mark && <span className="sr-only">{`, ${mark}`}</span>}
        {p.handle && col === p.to && !p.editor && <span className="sg-fill" data-fill="" />}
      </div>
    );
  };

  const waits = store.cell(row, Math.max(p.left, frozen + 1)) === undefined;
  return (
    <div role="row" aria-rowindex={row + 1} className="sg-row" data-row={row} data-wait={waits || undefined} style={{ insetBlockStart: p.y }}>
      <div role="rowheader" aria-colindex={1} className="sg-num" data-on={p.from > 0 || undefined} data-whole={p.whole || undefined} style={{ inlineSize: gutter }}>
        {p.n}
      </div>
      {Array.from({ length: frozen }, (_, i) => draw(i + 1, true))}
      {cols.map((col) => draw(col, false))}
    </div>
  );
});
