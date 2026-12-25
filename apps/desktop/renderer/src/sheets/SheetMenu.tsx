import type { ReactNode } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { menuKey } from '../states/menuKeys';
import type { SheetOp } from './api';
import { Floating, type Point } from './Floating';
import { COL_W } from './layout';
import { lineName, type SheetGridState } from './useSheetGrid';
import { counted, lockWords } from './words';

type Look = Omit<SheetOp & { op: 'format' }, 'op' | 'sheet' | 'range' | 'bold'>;
/** An example of each look stands for it; its name is what a screen reader says. */
const LOOKS: readonly { name: MessageKey; as: string; look: Look }[] = [
  { name: 'sheetLookGeneral', as: '1234.5', look: { format: 'general' } },
  { name: 'sheetLookNumber', as: '1,234.50', look: { format: 'number' } },
  { name: 'sheetLookMoney', as: '$1,234.50', look: { format: 'money', currency: 'USD' } },
  { name: 'sheetLookPercent', as: '12%', look: { format: 'percent' } },
  { name: 'sheetLookDate', as: '24 Dec', look: { format: 'date' } },
  { name: 'sheetLookText', as: 'Abc', look: { format: 'text' } },
];
/** How much one press of Wider or Narrower does. */
const WIDTH_STEP = 24;

/** Everything that can be done with the chosen cells, rows or columns, in one menu. */
export function SheetMenu({ grid, at, onFilter, onFit, onClose }: {
  grid: SheetGridState;
  at: Point;
  onFilter: (col: number, at: Point) => void;
  /** Makes the chosen columns as wide as their words. */
  onFit: (cols: number[]) => void;
  onClose: () => void;
}) {
  const t = useT();
  const { area, selection, tab } = grid;
  const { lines } = selection;
  const { row, col } = selection.at;
  const [rows, cols] = [area.bottom - area.top + 1, area.right - area.left + 1];
  const chosen = Array.from({ length: Math.min(cols, 100) }, (_, i) => area.left + i);
  const numbers = grid.cell({ row: Math.max(row, grid.heads + 1), col })?.k === 'n';
  const moves = !grid.readOnly && tab.lock === null;
  const wide = tab.widths[String(area.left)] ?? COL_W;

  const item = (id: string, icon: LineIconName, label: string, run: () => void, more?: { keys?: string; bad?: boolean; checked?: boolean }): ReactNode => (
    <button
      key={id}
      type="button"
      role={more?.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={more?.checked}
      tabIndex={-1}
      className="row"
      data-item={id}
      data-bad={more?.bad}
      onClick={() => {
        onClose();
        run();
      }}
    >
      <LineIcon name={icon} />
      {label}
      {more?.checked && <LineIcon name="check" className="row-end" />}
      {more?.keys && <span className="row-end">{more.keys}</span>}
    </button>
  );

  const onRows = lines !== 'col';
  const onCols = lines !== 'row';
  const groups: ReactNode[][] = [
    [
      !grid.readOnly && item('cut', 'cut', t('sheetCut'), () => grid.copy(null, true), { keys: t('sheetKeysCut') }),
      item('copy', 'copy', t('sheetCopy'), () => grid.copy(null, false), { keys: t('sheetKeysCopy') }),
      !grid.readOnly && item('paste', 'paste', t('sheetPaste'), grid.pasteOwn, { keys: t('sheetKeysPaste') }),
      !grid.readOnly && item('clear', 'close', t('sheetClear'), grid.clear, { keys: t('sheetKeysClear') }),
    ],
    [
      moves && onCols && lines !== 'all' && item('asc', 'up', t(numbers ? 'sheetSortLow' : 'sheetSortA'), () => grid.sort(col, 'asc')),
      moves && onCols && lines !== 'all' && item('desc', 'down', t(numbers ? 'sheetSortHigh' : 'sheetSortZ'), () => grid.sort(col, 'desc')),
      onCols && lines !== 'all' && item('filter', 'filter', fillTemplate(t('sheetFilterBy'), { name: lineName('col', col, col) }), () => onFilter(col, at)),
    ],
    moves && lines !== 'all'
      ? [
          onRows && !grid.filtered && item('above', 'plus', counted(t, 'sheetInsertAbove', 'sheetInsertAboveMany', lines ? rows : 1), () => grid.insert('row', area.top, lines ? rows : 1)),
          onRows && !grid.filtered && item('below', 'plus', counted(t, 'sheetInsertBelow', 'sheetInsertBelowMany', lines ? rows : 1), () => grid.insert('row', area.bottom + 1, lines ? rows : 1)),
          onCols && item('before', 'plus', counted(t, 'sheetInsertBefore', 'sheetInsertBeforeMany', lines ? cols : 1), () => grid.insert('col', area.left, lines ? cols : 1)),
          onCols && item('after', 'plus', counted(t, 'sheetInsertAfter', 'sheetInsertAfterMany', lines ? cols : 1), () => grid.insert('col', area.right + 1, lines ? cols : 1)),
          lines === 'row' && !grid.filtered && item('up', 'up', t('sheetMoveUp'), () => grid.shift('up'), { keys: t('sheetKeysMoveUp') }),
          lines === 'row' && !grid.filtered && item('down', 'down', t('sheetMoveDown'), () => grid.shift('down'), { keys: t('sheetKeysMoveDown') }),
          lines === 'col' && item('left', 'back', t('sheetMoveLeft'), () => grid.shift('left'), { keys: t('sheetKeysMoveLeft') }),
          lines === 'col' && item('right', 'chevron', t('sheetMoveRight'), () => grid.shift('right'), { keys: t('sheetKeysMoveRight') }),
        ]
      : [],
    !grid.readOnly && lines === 'col'
      ? [
          item('wider', 'plus', t('sheetWider'), () => grid.width(chosen, wide + WIDTH_STEP)),
          item('narrower', 'minus', t('sheetNarrower'), () => grid.width(chosen, wide - WIDTH_STEP)),
          item('fit', 'table', t('sheetFit'), () => onFit(chosen)),
        ]
      : [],
    moves && lines !== 'all'
      ? [
          onRows && item('delete-rows', 'trash', rows === 1 ? fillTemplate(t('sheetDeleteRow'), { name: String(grid.store.number(area.top) ?? area.top) }) : fillTemplate(t('sheetDeleteRows'), { n: rows.toLocaleString('en') }), () => grid.remove('row', area.top, rows), { bad: true }),
          onCols && item('delete-cols', 'trash', fillTemplate(t(cols === 1 ? 'sheetDeleteCol' : 'sheetDeleteCols'), { name: lineName('col', area.left, area.right) }), () => grid.remove('col', area.left, cols), { bad: true }),
        ]
      : [],
  ].map((group) => group.filter(Boolean));

  return (
    <Floating at={at} role="menu" label={t('sheetMenu')} className="sg-menu" onClose={onClose} onKeyDown={(e) => menuKey(e, onClose, onClose)}>
      {groups.map((group, i) => group.length > 0 && <div key={i} role="group" className="sg-menu-group">{group}</div>)}
      {!grid.readOnly && (
        <div role="group" aria-label={t('sheetShowAs')} className="sg-menu-group">
          {item('bold', 'edit', t('sheetBold'), () => grid.format({ bold: !grid.cell(selection.at)?.b }), { checked: grid.cell(selection.at)?.b === true })}
          <div className="sg-looks">
            {LOOKS.map(({ name, as, look }) => (
              <button
                key={name}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="sg-look"
                title={t(name)}
                onClick={() => {
                  onClose();
                  grid.format(look);
                }}
              >
                {as}
                <span className="sr-only">{`, ${t(name)}`}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {!grid.readOnly && tab.lock && <p className="sg-menu-note">{lockWords(t, tab.lock)}</p>}
    </Floating>
  );
}
