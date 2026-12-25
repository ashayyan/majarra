import { useState } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import type { SheetClash } from './api';

/** Cells that both the person and another program changed: which value stays, one by one or all at once. */
export function ClashBar({ clashes, busy, onShow, onResolve }: {
  clashes: readonly SheetClash[];
  busy: boolean;
  onShow: (clash: SheetClash) => void;
  onResolve: (side: 'mine' | 'theirs', clash: SheetClash | null) => void;
}) {
  const t = useT();
  const [at, setAt] = useState(0);
  const index = Math.min(at, clashes.length - 1);
  const clash = clashes[index];
  if (!clash) return null;
  const many = clashes.length > 1;
  const value = (v: string) => (v === '' ? t('sheetClashEmpty') : v);
  return (
    <section className="sv-bar sv-clash" aria-label={t('sheetClashTitle')}>
      <div className="sv-bar-text">
        <p className="sv-clash-title">{many ? fillTemplate(t('sheetClashCount'), { n: String(index + 1), count: String(clashes.length) }) : t('sheetClashTitle')}</p>
        <p dir="auto">{fillTemplate(t('sheetClashCell'), { at: clash.at, sheet: clash.sheet, mine: value(clash.mine), theirs: value(clash.theirs) })}</p>
      </div>
      <div className="sv-bar-actions">
        <button type="button" className="btn btn-small" disabled={busy} onClick={() => onResolve('mine', clash)}>
          {t('sheetClashMine')}
        </button>
        <button type="button" className="btn btn-small" disabled={busy} onClick={() => onResolve('theirs', clash)}>
          {t('sheetClashTheirs')}
        </button>
        <button type="button" className="btn btn-quiet btn-small" onClick={() => onShow(clash)}>
          {t('sheetShow')}
        </button>
        {many && (
          <>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setAt((index + 1) % clashes.length)}>
              {t('sheetClashNext')}
            </button>
            <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => onResolve('mine', null)}>
              {t('sheetClashAllMine')}
            </button>
            <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => onResolve('theirs', null)}>
              {t('sheetClashAllTheirs')}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
