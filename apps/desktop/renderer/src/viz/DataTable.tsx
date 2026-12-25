import { useId, useMemo, useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { LineIcon } from '../icons/LineIcon';
import { compareCells, toNumber } from '../fileview/csv';
import { parseInline, type CellAlign } from '../messages/markdown';
import { tilesFrom } from '../boards/fromVisual';
import type { DataView } from '../boards/types';
import { useMessageTools } from '../messages/messageTools';
import './viz.css';

/** Rows shown before "Show all". */
export const TABLE_PAGE = 100;

interface DataTableProps {
  columns: readonly string[];
  rows: readonly (readonly string[])[];
  caption?: string;
  align?: readonly CellAlign[];
  /** How a cell's text is drawn (a reply's table keeps its bold, code and links). */
  renderCell?: (text: string) => ReactNode;
  /** Part of a visual that is kept on a board as a whole, so it offers no Keep of its own. */
  inside?: boolean;
  /** The sort, when it is held outside; the rows then come sorted. */
  sort?: DataView['sort'];
  onSort?: (sort: DataView['sort']) => void;
}

/** The words of a cell without their marks: a tile holds plain text. */
const plainCell = (text: string): string => parseInline(text).map((part) => part.text).join('');

/**
 * A table a bot sent (a Markdown table, a dashboard's table, a chart's data): every column sorts
 * by a press on its header (numbers as numbers, words by letter), ascending then
 * descending then back to the order it came in. Long tables show their first rows, then all.
 */
export function DataTable({ columns, rows, caption, align, renderCell, inside = false, sort: heldSort, onSort }: DataTableProps) {
  const t = useT();
  const { keep } = useMessageTools();
  const captionId = useId();
  const [ownSort, setOwnSort] = useState<{ column: number; direction: 'asc' | 'desc' } | null>(null);
  const sort = onSort ? (heldSort ? { column: columns.indexOf(heldSort.column), direction: heldSort.direction } : null) : ownSort;
  const [all, setAll] = useState(false);
  const numeric = useMemo(
    () => columns.map((_, c) => rows.length > 0 && rows.every((r) => (r[c] ?? '').trim() === '' || toNumber(r[c] ?? '') !== null)),
    [columns, rows],
  );
  const sorted = useMemo(() => {
    if (!ownSort) return rows;
    return [...rows].sort((a, b) => compareCells(a[ownSort.column] ?? '', b[ownSort.column] ?? '', ownSort.direction));
  }, [rows, ownSort]);
  const tiles = useMemo(
    () => (keep && !inside ? tilesFrom('table', { columns: columns.map(plainCell), rows: sorted.map((r) => columns.map((_, c) => plainCell(r[c] ?? ''))) }) : []),
    [keep, inside, columns, sorted],
  );
  const shown = all ? sorted : sorted.slice(0, TABLE_PAGE);
  const next = (column: number) => {
    const to = sort?.column !== column ? ({ column, direction: 'asc' } as const) : sort.direction === 'asc' ? ({ column, direction: 'desc' } as const) : null;
    if (onSort) onSort(to && { column: columns[column] ?? '', direction: to.direction });
    else setOwnSort(to);
  };
  const cellAlign = (c: number): CellAlign => align?.[c] ?? (numeric[c] ? 'end' : null);
  return (
    <div className="viz-table-wrap">
      <div className="viz-table-scroll">
        <table className="viz-table" aria-labelledby={caption ? captionId : undefined}>
          {caption && (
            <caption id={captionId} className="viz-table-caption" dir="auto">
              {caption}
            </caption>
          )}
          <thead>
            <tr>
              {columns.map((col, c) => {
                const state = sort?.column === c ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none';
                return (
                  <th key={c} scope="col" aria-sort={state} data-align={cellAlign(c) ?? undefined}>
                    <button type="button" className="viz-sort" onClick={() => next(c)} title={fillTemplate(t('vizSortBy'), { column: col })}>
                      <bdi dir="auto">{renderCell ? renderCell(col) : col}</bdi>
                      <LineIcon name="down" size={12} className="viz-sort-mark" />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, r) => (
              <tr key={r}>
                {columns.map((_, c) => (
                  <td key={c} dir="auto" data-align={cellAlign(c) ?? undefined}>
                    {renderCell ? renderCell(row[c] ?? '') : (row[c] ?? '')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > TABLE_PAGE && (
        <button type="button" className="btn btn-small" onClick={() => setAll((a) => !a)}>
          {all ? t('vizTableFewer') : fillTemplate(t('vizTableAll'), { count: String(sorted.length) })}
        </button>
      )}
      {tiles.length > 0 && keep?.(tiles)}
    </div>
  );
}
