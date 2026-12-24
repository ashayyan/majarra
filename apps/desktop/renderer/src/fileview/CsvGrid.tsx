import { useMemo, useState } from 'react';
import { useT } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { LineIcon } from '../icons/LineIcon';
import { sortRows } from './csv';

/** Rows drawn at once; the rest stay in the file and are saved as they are. */
export const GRID_ROWS_SHOWN = 300;

const NUMBER = /^[-+]?[$€£]?\d[\d,]*(?:\.\d+)?%?$/;

interface CsvGridProps {
  rows: string[][];
  header: boolean;
  onHeader: (header: boolean) => void;
  onChange: (rows: string[][]) => void;
  label: string;
}

/**
 * CSV or TSV as an editable grid: every cell is a box, rows and columns are added or removed at
 * the selected cell (the tools say which), and a column sorts (the header row stays first). Up and Down move between
 * rows; Tab moves along a row.
 */
export function CsvGrid({ rows, header, onHeader, onChange, label }: CsvGridProps) {
  const t = useT();
  const [at, setAt] = useState<{ r: number; c: number }>({ r: header ? 1 : 0, c: 0 });
  const width = Math.max(1, ...rows.map((r) => r.length));
  const shown = rows.slice(0, GRID_ROWS_SHOWN);
  // A column of numbers lines up at its end, so its digits can be compared.
  const numeric = useMemo(() => {
    const body = rows.slice(header ? 1 : 0, GRID_ROWS_SHOWN);
    return Array.from({ length: width }, (_, c) => body.some((row) => row[c]) && body.every((row) => !row[c] || NUMBER.test(row[c])));
  }, [rows, header, width]);

  const setCell = (r: number, c: number, value: string) => onChange(rows.map((row, i) => (i === r ? row.map((cell, j) => (j === c ? value : cell)) : row)));
  const addRow = () => {
    const after = Math.min(at.r, rows.length - 1);
    const next = [...rows.slice(0, after + 1), Array<string>(width).fill(''), ...rows.slice(after + 1)];
    onChange(next);
    setAt({ r: after + 1, c: at.c });
  };
  const deleteRow = () => {
    if (rows.length <= 1) return;
    onChange(rows.filter((_, i) => i !== at.r));
    setAt({ r: Math.max(0, Math.min(at.r, rows.length - 2)), c: at.c });
  };
  const addColumn = () => {
    onChange(rows.map((row) => [...row.slice(0, at.c + 1), '', ...row.slice(at.c + 1)]));
    setAt({ r: at.r, c: at.c + 1 });
  };
  const deleteColumn = () => {
    if (width <= 1) return;
    onChange(rows.map((row) => row.filter((_, j) => j !== at.c)));
    setAt({ r: at.r, c: Math.max(0, Math.min(at.c, width - 2)) });
  };
  const sort = (direction: 'asc' | 'desc') => onChange(sortRows(rows, at.c, direction, header));

  const move = (r: number, c: number) => {
    const box = document.querySelector<HTMLInputElement>(`[data-grid-cell="${r}:${c}"]`);
    box?.focus();
  };

  return (
    <div className="fv-grid">
      <div className="fv-toolbar" role="group" aria-label={t('fileViewGridTools')}>
        <div className="fv-tools">
          <span className="fv-at" aria-live="polite">{fillTemplate(t('fileViewAtRow'), { row: String(at.r + 1) })}</span>
          <button type="button" className="btn btn-icon" aria-label={t('fileViewAddRow')} title={t('fileViewAddRow')} onClick={addRow}>
            <LineIcon name="plus" size={16} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label={t('fileViewDeleteRow')}
            title={t('fileViewDeleteRow')}
            disabled={rows.length <= 1}
            onClick={deleteRow}
          >
            <LineIcon name="trash" size={16} />
          </button>
        </div>
        <div className="fv-tools">
          <span className="fv-at" aria-live="polite">{fillTemplate(t('fileViewAtColumn'), { column: String(at.c + 1) })}</span>
          <button type="button" className="btn btn-icon" aria-label={t('fileViewAddColumn')} title={t('fileViewAddColumn')} onClick={addColumn}>
            <LineIcon name="plus" size={16} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label={t('fileViewDeleteColumn')}
            title={t('fileViewDeleteColumn')}
            disabled={width <= 1}
            onClick={deleteColumn}
          >
            <LineIcon name="trash" size={16} />
          </button>
          <button type="button" className="btn btn-quiet btn-small" aria-label={t('fileViewSortAsc')} title={t('fileViewSortAsc')} onClick={() => sort('asc')}>
            {t('fileViewAtoZ')}
          </button>
          <button
            type="button"
            className="btn btn-quiet btn-small"
            aria-label={t('fileViewSortDesc')}
            title={t('fileViewSortDesc')}
            onClick={() => sort('desc')}
          >
            {t('fileViewZtoA')}
          </button>
        </div>
      </div>
      <div className="fv-grid-scroll">
        <table className="fv-table" aria-label={label}>
          <tbody>
            {shown.map((row, r) => (
              <tr key={r} data-header={header && r === 0 ? 'true' : undefined}>
                <th scope="row" className="fv-rownum">
                  {r + 1}
                </th>
                {Array.from({ length: width }, (_, c) => (
                  <td key={c} data-number={numeric[c] ? 'true' : undefined} data-selected={at.r === r && at.c === c ? 'true' : undefined}>
                    <input
                      className="fv-cell"
                      dir="auto"
                      data-grid-cell={`${r}:${c}`}
                      value={row[c] ?? ''}
                      aria-label={fillTemplate(t(header && r === 0 ? 'fileViewHeaderCell' : 'fileViewCell'), { row: String(r + 1), column: String(c + 1) })}
                      onFocus={() => setAt({ r, c })}
                      onChange={(e) => setCell(r, c, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.nativeEvent.isComposing)) {
                          e.preventDefault();
                          move(Math.min(shown.length - 1, r + 1), c);
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          move(Math.max(0, r - 1), c);
                        }
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className="check fv-check">
        <input type="checkbox" checked={header} onChange={(e) => onHeader(e.target.checked)} />
        {t('fileViewHeaderRow')}
      </label>
      {rows.length > GRID_ROWS_SHOWN && (
        <p className="fv-note">{fillTemplate(t('fileViewRowsHidden'), { shown: String(GRID_ROWS_SHOWN), count: String(rows.length) })}</p>
      )}
    </div>
  );
}
