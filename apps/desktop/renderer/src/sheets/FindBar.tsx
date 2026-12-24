import { useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { findInSheet, type SheetRefused } from './api';
import { cellOnly } from './selection';
import type { SheetGridState } from './useSheetGrid';

const FIND_MAX = 200;

/** Finds words in the sheet, or in the rows of it that show. Main looks, so what is not on screen is found too. */
export function FindBar({ bridge, grid, view, rev, onProblem, onClose }: {
  bridge: MajarraBridge;
  grid: SheetGridState;
  view: string | null;
  rev: number;
  onProblem: (answer: SheetRefused) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  const { token, tab } = grid;
  // What was found counts for this sheet as it was then.
  const about = `${tab.name} ${view ?? ''} ${String(rev)}`;
  const [found, setFound] = useState<{ about: string; total: number; nth: number } | null>(null);
  const asked = useRef(0);

  const look = async (find: string, way: 'here' | 'next' | 'back') => {
    const mine = ++asked.current;
    if (find === '') return setFound(null);
    const answer = await findInSheet(bridge, { token, sheet: tab.name, view, find, ...grid.selection.at, way });
    if (mine !== asked.current) return;
    if (!answer.ok) return onProblem(answer);
    setFound({ about, total: answer.total, nth: answer.hit?.nth ?? 0 });
    if (answer.hit) grid.select(cellOnly({ row: answer.hit.row, col: answer.hit.col }));
  };
  const now = found?.about === about ? found : null;
  const none = text === '' || now?.total === 0;

  return (
    <div
      className="sv-find"
      role="search"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <input
        className="field"
        type="search"
        autoFocus
        dir="auto"
        spellCheck={false}
        maxLength={FIND_MAX}
        aria-label={t('sheetFind')}
        placeholder={t('sheetFind')}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          void look(e.target.value, 'here');
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void look(text, e.shiftKey ? 'back' : 'next');
        }}
      />
      <p className="sv-find-count" role="status">
        {now && (now.total === 0 ? t('sheetFindNone') : fillTemplate(t('sheetFindCount'), { n: now.nth.toLocaleString('en'), count: now.total.toLocaleString('en') }))}
      </p>
      <button type="button" className="btn btn-icon" aria-label={t('sheetFindBack')} title={t('sheetFindBack')} aria-disabled={none} onClick={() => !none && void look(text, 'back')}>
        <LineIcon name="up" />
      </button>
      <button type="button" className="btn btn-icon" aria-label={t('sheetFindNext')} title={t('sheetFindNext')} aria-disabled={none} onClick={() => !none && void look(text, 'next')}>
        <LineIcon name="down" />
      </button>
      <button type="button" className="btn btn-icon" aria-label={t('sheetFindClose')} title={t('sheetFindClose')} onClick={onClose}>
        <LineIcon name="close" />
      </button>
    </div>
  );
}
