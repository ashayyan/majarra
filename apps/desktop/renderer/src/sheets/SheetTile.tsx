import { useEffect, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { openFileView } from '../fileview/api';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LoadError } from '../states/Blocks';
import { closeSheet, readFilesChanged, sheetRows, type SheetBook, type SheetRefused, type SheetRow } from './api';
import { colName, readArea } from './cells';
import { problemWords } from './words';

/** The most of a sheet that is shown in a small place. */
const ROWS_MAX = 100;
const COLS_MAX = 20;

export interface SheetTileProps {
  bridge: MajarraBridge;
  /** The sheet, by its item in the library. */
  libraryId: string;
  /** The first sheet without it. */
  sheet?: string | undefined;
  /** "A1:D12"; all of it without. */
  range?: string | undefined;
}

type Shown = { kind: 'loading' } | { kind: 'failed'; why: Omit<SheetRefused, 'ok'> } | { kind: 'open'; name: string; rows: readonly SheetRow[]; left: number; right: number; more: number };

/** A spreadsheet to look at in a small place: its values in a plain table, kept up to date while it shows. */
export function SheetTile({ bridge, libraryId, sheet, range }: SheetTileProps) {
  const t = useT();
  const [tries, setTries] = useState(0);
  const [shown, setShown] = useState<Shown>({ kind: 'loading' });

  useEffect(() => {
    let live = true;
    let token: string | null = null;
    let newest = 0;
    const read = async (book: SheetBook) => {
      const mine = ++newest;
      const tab = book.tabs.find((x) => x.name === sheet) ?? book.tabs[0];
      if (!tab) return;
      const all = readArea(range ?? '') ?? { top: 1, left: 1, bottom: tab.rows, right: tab.cols };
      const bottom = Math.min(all.bottom, tab.rows);
      const right = Math.min(all.right, tab.cols, all.left + COLS_MAX - 1);
      const count = Math.min(ROWS_MAX, bottom - all.top + 1);
      const page = count > 0 && right >= all.left ? await sheetRows(bridge, { token: book.token, sheet: tab.name, view: null, from: all.top, count, col: all.left, cols: right - all.left + 1 }) : null;
      if (!live || mine !== newest) return;
      if (page && !page.ok) return setShown({ kind: 'failed', why: page });
      setShown({ kind: 'open', name: tab.name, rows: page?.rows ?? [], left: all.left, right, more: Math.max(0, bottom - all.top + 1 - count) });
    };
    const stop = bridge.onFilesChanged?.((payload) => {
      const told = readFilesChanged(payload);
      if (told?.kind === 'book' && told.book.token === token) void read(told.book);
    });
    void openFileView(bridge, { libraryId }).then((answer) => {
      const book = answer.ok ? answer.file.book : undefined;
      if (!live) {
        if (book) void closeSheet(bridge, book.token);
        return;
      }
      if (!book) return setShown({ kind: 'failed', why: { problem: answer.ok ? 'not_supported' : answer.problem } });
      token = book.token;
      void read(book);
    });
    return () => {
      live = false;
      stop?.();
      if (token !== null) void closeSheet(bridge, token);
    };
  }, [bridge, libraryId, sheet, range, tries]);

  if (shown.kind === 'loading') return <p className="sheet-tile-note" role="status">{t('fileViewLoading')}</p>;
  if (shown.kind === 'failed') {
    return (
      <div className="sheet-tile-note">
        <LoadError
          onRetry={() => {
            setShown({ kind: 'loading' });
            setTries(tries + 1);
          }}
        >
          {shown.why.problem === 'gone' ? t('fileViewGone') : problemWords(t, shown.why)}
        </LoadError>
      </div>
    );
  }
  if (shown.rows.length === 0) return <p className="sheet-tile-note">{t('sheetNothing')}</p>;
  const cols = Array.from({ length: shown.right - shown.left + 1 }, (_, i) => shown.left + i);
  return (
    <div className="sheet-tile" role="region" tabIndex={0} aria-label={shown.name}>
      <table>
        <thead>
          <tr>
            <td />
            {cols.map((col) => (
              <th key={col} scope="col">
                {colName(col)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.rows.map((row) => (
            <tr key={row.n}>
              <th scope="row">{row.n}</th>
              {cols.map((col, i) => {
                const cell = row.cells[i];
                return (
                  <td key={col} dir="auto" data-kind={cell?.k} data-bold={cell?.b || undefined}>
                    {cell?.t}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {shown.more > 0 && <p className="sheet-tile-note">{fillTemplate(t('sheetMoreRows'), { n: shown.more.toLocaleString('en') })}</p>}
    </div>
  );
}
