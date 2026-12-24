import { useState } from 'react';
import { useT } from '../i18n';
import { areaName, cellName, COL_MAX, readArea, ROW_MAX } from './cells';
import { editorKey, lineBreak } from './CellEditor';
import { editText } from './typed';
import { lineName, type SheetGridState } from './useSheetGrid';

/** The line over the sheet: where you are, which takes you to another cell, and what is really in this one. */
export function FormulaBar({ grid, plain, onGone }: { grid: SheetGridState; plain: boolean; onGone: () => void }) {
  const t = useT();
  const { selection, area, editing } = grid;
  const { at, to, lines } = selection;
  const [asked, setAsked] = useState<string | null>(null);
  const n = (row: number) => grid.store.number(row) ?? row;
  const here =
    lines === 'all' ? t('sheetAll')
    : lines === 'row' ? lineName('row', n(area.top), n(area.bottom))
    : lines === 'col' ? lineName('col', area.left, area.right)
    : at.row === to.row && at.col === to.col ? cellName({ row: n(at.row), col: at.col })
    : areaName({ ...area, top: n(area.top), bottom: n(area.bottom) });
  const cell = grid.cell(at);

  const go = () => {
    const found = readArea(asked ?? '');
    setAsked(null);
    const [top, bottom] = found ? [grid.store.place(found.top), grid.store.place(found.bottom)] : [null, null];
    if (!found || top === null || bottom === null) return false;
    const whole = found.bottom - found.top + 1 === ROW_MAX ? 'col' : found.right - found.left + 1 === COL_MAX ? 'row' : undefined;
    grid.select({ at: { row: top, col: found.left }, to: { row: whole === 'col' ? top : bottom, col: whole === 'row' ? found.left : found.right }, lines: whole });
    return true;
  };

  return (
    <div className="sv-line">
      <input
        className="sv-at"
        aria-label={t('sheetAddress')}
        title={t('sheetAddress')}
        spellCheck={false}
        autoComplete="off"
        value={asked ?? here}
        onFocus={(e) => {
          e.target.select();
        }}
        onChange={(e) => setAsked(e.target.value)}
        onBlur={() => setAsked(null)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && asked !== null) {
            e.stopPropagation();
            setAsked(null);
          }
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (asked === null || go()) onGone();
        }}
      />
      <textarea
        className="sv-formula"
        data-sheet-editor=""
        rows={1}
        dir="auto"
        spellCheck={false}
        aria-label={t('sheetFormula')}
        placeholder={grid.readOnly ? undefined : t('sheetFormulaHint')}
        readOnly={grid.readOnly}
        value={editing ? editing.text : editText(cell, plain)}
        onFocus={() => {
          if (!editing) grid.begin(null, 'bar');
          else if (editing.from === 'cell') grid.toBar();
        }}
        onChange={(e) => grid.type(e.target.value)}
        onKeyDown={(e) => {
          lineBreak(e, grid);
          if (editorKey(e, grid)) onGone();
        }}
        onBlur={(e) => {
          if (editing?.from === 'bar' && !(e.relatedTarget instanceof HTMLElement && e.relatedTarget.dataset.sheetEditor !== undefined)) grid.commit('stay');
        }}
      />
    </div>
  );
}
