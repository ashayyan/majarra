import { useEffect, useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { sheetValues, type SheetFilter, type SheetValues } from './api';
import { colName } from './cells';
import { Floating, type Point } from './Floating';
import { problemWords } from './words';

/** How long after a letter the values are looked up. */
const PAUSE = 150;

/** What is kept of one column: values picked from its own list, words they hold, or a span of numbers. */
export function FilterMenu({ bridge, token, sheet, col, name, now, numbers, at, onFilter, onClose }: {
  bridge: MajarraBridge;
  token: string;
  sheet: string;
  col: number;
  /** The column's heading. */
  name: string | null;
  now: SheetFilter | null;
  /** The column holds numbers. */
  numbers: boolean;
  at: Point;
  onFilter: (filter: SheetFilter | null) => void;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const [find, setFind] = useState(now?.text ?? '');
  const [min, setMin] = useState(now?.min?.toString() ?? '');
  const [max, setMax] = useState(now?.max?.toString() ?? '');
  /** Null: every value. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(now?.values ? new Set(now.values) : null);
  const [found, setFound] = useState<SheetValues | null>(null);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => void sheetValues(bridge, token, sheet, col, find.trim()).then((answer) => live && setFound(answer)), find === '' ? 0 : PAUSE);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [bridge, token, sheet, col, find]);

  const values = found?.ok ? found.values : [];
  const toggle = (value: string) => {
    const next = new Set(picked ?? values.map((v) => v.t));
    if (!next.delete(value)) next.add(value);
    setPicked(next);
  };
  const [from, to] = [min, max].map((x) => (x.trim() === '' || Number.isNaN(Number(x)) ? undefined : Number(x)));
  const wrong = [min, max].some((x) => x.trim() !== '' && Number.isNaN(Number(x)));
  const text = find.trim();
  const every = picked !== null && !found?.ok ? false : picked !== null && values.every((v) => picked.has(v.t)) && text === '' && !(found?.ok && found.more);
  const filter: SheetFilter = {
    col,
    ...(picked && !every && { values: [...picked] }),
    ...(!picked && text !== '' && { text }),
    ...(from !== undefined && { min: from }),
    ...(to !== undefined && { max: to }),
  };
  const nothing = picked?.size === 0;
  const apply = () => {
    if (wrong || nothing) return;
    onClose();
    onFilter(Object.keys(filter).length > 1 ? filter : null);
  };

  return (
    <Floating
      at={at}
      role="dialog"
      label={fillTemplate(t('sheetFilterBy'), { name: colName(col) })}
      className="sg-filter"
      onClose={onClose}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          apply();
        }
      }}
    >
      <p className="sg-filter-title">{fillTemplate(t('sheetFilterTitle'), { name: name ?? colName(col) })}</p>
      <input data-first="" className="field" type="search" value={find} placeholder={t('sheetFilterFind')} aria-label={t('sheetFilterFind')} onChange={(e) => setFind(e.target.value)} />
      {numbers && (
        <div className="sg-filter-span">
          <label>
            {t('sheetFilterMin')}
            <input className="field" inputMode="decimal" value={min} aria-invalid={wrong} onChange={(e) => setMin(e.target.value)} />
          </label>
          <label>
            {t('sheetFilterMax')}
            <input className="field" inputMode="decimal" value={max} aria-invalid={wrong} onChange={(e) => setMax(e.target.value)} />
          </label>
        </div>
      )}
      <div className="sg-filter-values" role="group" aria-label={t('sheetFilterValues')} aria-busy={found === null}>
        {values.map((v, i) => (
          <label key={v.t} className="sg-filter-value" htmlFor={`${id}-${String(i)}`}>
            <input id={`${id}-${String(i)}`} type="checkbox" checked={picked ? picked.has(v.t) : true} onChange={() => toggle(v.t)} />
            <span dir="auto">{v.t === '' ? t('sheetFilterEmpty') : v.t}</span>
            <span className="row-end">{v.count.toLocaleString('en')}</span>
          </label>
        ))}
        {found?.ok && values.length === 0 && <p className="field-hint">{text === '' ? t('sheetFilterNone') : fillTemplate(t('sheetFilterNoMatch'), { text })}</p>}
        {found && !found.ok && <p className="field-error">{problemWords(t, found)}</p>}
        {found?.ok && found.more && <p className="field-hint">{t('sheetFilterMore')}</p>}
      </div>
      <div className="sg-filter-picks">
        <button type="button" className="btn btn-quiet btn-small" onClick={() => setPicked(null)}>
          {t('sheetFilterAll')}
        </button>
        <button type="button" className="btn btn-quiet btn-small" onClick={() => setPicked(new Set())}>
          {t('sheetFilterNobody')}
        </button>
      </div>
      {(wrong || nothing) && <p className="field-error">{t(wrong ? 'sheetFilterWrong' : 'sheetFilterPick')}</p>}
      <div className="sg-filter-foot">
        <button type="button" className="btn btn-primary btn-small" disabled={wrong || nothing} onClick={apply}>
          {t('sheetFilterApply')}
        </button>
        {now && (
          <button
            type="button"
            className="btn btn-quiet btn-small"
            onClick={() => {
              onClose();
              onFilter(null);
            }}
          >
            {t('sheetFilterOff')}
          </button>
        )}
      </div>
    </Floating>
  );
}
