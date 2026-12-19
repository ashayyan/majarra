import { useId, useMemo, useState, type ReactNode } from 'react';
import { useLocale, useT } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { compareCells, toNumber } from '../fileview/csv';
import type { CellAlign } from '../messages/markdown';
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
}

/**
 * A table a bot sent (a Markdown table, a dashboard's table, a chart's data): every column sorts
 * by a press on its header (numbers as numbers, words in the UI language), ascending then
 * descending then back to the order it came in. Long tables show their first rows, then all.
 */
export function DataTable({ columns, rows, caption, align, renderCell }: DataTableProps) {
  const t = useT();
  const locale = useLocale();
  const captionId = useId();
  const [sort, setSort] = useState<{ column: number; direction: 'asc' | 'desc' } | null>(null);
  const [all, setAll] = useState(false);
  const numeric = useMemo(
    () => columns.map((_, c) => rows.length > 0 && rows.every((r) => (r[c] ?? '').trim() === '' || toNumber(r[c] ?? '') !== null)),
    [columns, rows],
  );
  const sorted = useMemo(() => {
    if (!sort) return rows;
    return [...rows].sort((a, b) => compareCells(a[sort.column] ?? '', b[sort.column] ?? '', locale, sort.direction));
  }, [rows, sort, locale]);
  const shown = all ? sorted : sorted.slice(0, TABLE_PAGE);
  const next = (column: number) =>
    setSort((now) => (now?.column !== column ? { column, direction: 'asc' } : now.direction === 'asc' ? { column, direction: 'desc' } : null));
  const cellAlign = (c: number): CellAlign => align?.[c] ?? (numeric[c] ? 'end' : null);
  return (
    <div className="viz-table-wrap">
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
                    <span aria-hidden="true" className="viz-sort-mark">
                      {state === 'ascending' ? '▲' : state === 'descending' ? '▼' : '↕'}
                    </span>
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
      {sorted.length > TABLE_PAGE && (
        <button type="button" className="btn btn-ghost btn-small" onClick={() => setAll((a) => !a)}>
          {all ? t('vizTableFewer') : fillTemplate(t('vizTableAll'), { count: String(sorted.length) })}
        </button>
      )}
    </div>
  );
}
