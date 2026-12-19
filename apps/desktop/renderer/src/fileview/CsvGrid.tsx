import { useState } from 'react';
import { useLocale, useT } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { sortRows } from './csv';

/** Rows drawn at once; the rest stay in the file and are saved as they are. */
export const GRID_ROWS_SHOWN = 300;

interface CsvGridProps {
  rows: string[][];
  header: boolean;
  onChange: (rows: string[][]) => void;
  label: string;
}

/**
 * CSV or TSV as an editable grid: every cell is a box, rows and columns are added or removed at
 * the selected cell, and a column sorts (the header row stays first). Up and Down move between
 * rows; Tab moves along a row.
 */
export function CsvGrid({ rows, header, onChange, label }: CsvGridProps) {
  const t = useT();
  const locale = useLocale();
  const [at, setAt] = useState<{ r: number; c: number }>({ r: header ? 1 : 0, c: 0 });
  const width = Math.max(1, ...rows.map((r) => r.length));
  const shown = rows.slice(0, GRID_ROWS_SHOWN);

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
  const sort = (direction: 'asc' | 'desc') => onChange(sortRows(rows, at.c, direction, locale, header));

  const move = (r: number, c: number) => {
    const box = document.querySelector<HTMLInputElement>(`[data-grid-cell="${r}:${c}"]`);
    box?.focus();
  };

  return (
    <div className="fv-grid">
      <div className="fv-toolbar" role="toolbar" aria-label={t('fileViewGridTools')}>
        <button type="button" className="btn btn-ghost btn-small" onClick={addRow}>
          {t('fileViewAddRow')}
        </button>
        <button type="button" className="btn btn-ghost btn-small" disabled={rows.length <= 1} onClick={deleteRow}>
          {t('fileViewDeleteRow')}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={addColumn}>
          {t('fileViewAddColumn')}
        </button>
        <button type="button" className="btn btn-ghost btn-small" disabled={width <= 1} onClick={deleteColumn}>
          {t('fileViewDeleteColumn')}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => sort('asc')}>
          {t('fileViewSortAsc')}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => sort('desc')}>
          {t('fileViewSortDesc')}
        </button>
        <span className="muted small fv-at" aria-live="polite">
          {fillTemplate(t('fileViewAt'), { row: String(at.r + 1), column: String(at.c + 1) })}
        </span>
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
                  <td key={c} data-selected={at.r === r && at.c === c ? 'true' : undefined}>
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
      {rows.length > GRID_ROWS_SHOWN && <p className="muted small">{fillTemplate(t('fileViewRowsHidden'), { shown: String(GRID_ROWS_SHOWN), count: String(rows.length) })}</p>}
    </div>
  );
}
