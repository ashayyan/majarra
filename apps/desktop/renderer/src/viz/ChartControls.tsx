import { useEffect, useEffectEvent, useId, useState } from 'react';
import type { BoardData, DataView } from '../boards/types';
import { useT, type MessageKey } from '../i18n';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { SERIES_MAX } from './spec';

const TYPES: readonly { as: DataView['as']; name: MessageKey }[] = [
  { as: 'table', name: 'vizAsTable' },
  { as: 'line', name: 'vizAsLine' },
  { as: 'bar', name: 'vizAsBar' },
  { as: 'area', name: 'vizAsArea' },
  { as: 'pie', name: 'vizAsPie' },
  { as: 'scatter', name: 'vizAsScatter' },
];
type Filter = DataView['filters'][number];
const OPS: readonly { op: Filter['op']; name: MessageKey }[] = [
  { op: 'is', name: 'vizOpIs' },
  { op: 'is_not', name: 'vizOpIsNot' },
  { op: 'contains', name: 'vizOpContains' },
  { op: 'over', name: 'vizOpOver' },
  { op: 'under', name: 'vizOpUnder' },
];
const FILTERS_MAX = 10;
const VALUE_MAX = 200;
/** Typing that rests this long is one change. */
const REST_MS = 500;

interface ChartControlsProps {
  id?: string;
  data: BoardData;
  view: DataView;
  onView: (view: DataView) => void;
}

/** How rows are shown: ordinary labelled controls, and each one takes effect at once. */
export function ChartControls({ id, data, view, onView }: ChartControlsProps) {
  const t = useT();
  const own = useId();
  const { columns } = data;
  const chart = view.as !== 'table';
  const others = columns.filter((c) => c !== view.x);
  // With none picked every column is drawn.
  const picked = view.y.length > 0 ? view.y.filter((c) => others.includes(c)) : others.slice(0, SERIES_MAX);
  const set = (part: Partial<DataView>) => onView({ ...view, ...part });
  const setAs = (as: DataView['as']) => set(as === 'pie' ? { as, y: picked.slice(0, 1) } : { as });
  const setAcross = (x: string | null) => {
    const y = picked.filter((c) => c !== x);
    set({ x, y: y.length > 0 ? y : columns.filter((c) => c !== x).slice(0, 1) });
  };
  const toggle = (column: string) => {
    const y = picked.includes(column) ? picked.filter((c) => c !== column) : others.filter((c) => picked.includes(c) || c === column);
    // The last one stays: a chart of nothing explains nothing.
    if (y.length > 0 && y.length <= SERIES_MAX) set({ y });
  };
  const setFilter = (at: number, part: Partial<Filter>) => set({ filters: view.filters.map((f, i) => (i === at ? { ...f, ...part } : f)) });
  const { sort } = view;

  return (
    <div className="viz-controls" id={id} role="group" aria-label={t('vizChange')}>
      <Part label={t('vizAs')} id={`${own}-as`}>
        <div className="viz-chips" role="radiogroup" aria-labelledby={`${own}-as`}>
          {TYPES.map(({ as, name }) => (
            <label key={as} className="chip viz-chip">
              <input type="radio" name={`${own}-as`} checked={view.as === as} onChange={() => setAs(as)} />
              {t(name)}
            </label>
          ))}
        </div>
      </Part>
      {chart && (
        <Part label={t('vizAcross')} id={`${own}-across`}>
          <select className="field viz-select" aria-labelledby={`${own}-across`} value={view.x ?? ''} onChange={(e) => setAcross(e.target.value === '' ? null : e.target.value)}>
            <option value="">{t('vizRowNumber')}</option>
            {columns.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Part>
      )}
      {chart && others.length > 1 && (
        <Part label={t('vizValues')} id={`${own}-values`}>
          <div className="viz-chips" role={view.as === 'pie' ? 'radiogroup' : 'group'} aria-labelledby={`${own}-values`}>
            {others.map((c) => (
              <label key={c} className="chip viz-chip">
                {view.as === 'pie' ? (
                  <input type="radio" name={`${own}-values`} checked={picked[0] === c} onChange={() => set({ y: [c] })} />
                ) : (
                  <input type="checkbox" checked={picked.includes(c)} onChange={() => toggle(c)} />
                )}
                <bdi dir="auto">{c}</bdi>
              </label>
            ))}
          </div>
          {(view.as === 'bar' || view.as === 'area') && picked.length > 1 && (
            <label className="check">
              <input type="checkbox" checked={view.stacked} onChange={(e) => set({ stacked: e.target.checked })} />
              {t('vizStacked')}
            </label>
          )}
        </Part>
      )}
      <Part label={t('vizFilter')} id={`${own}-filter`}>
        {view.filters.map((filter, at) => (
          <div key={at} className="viz-filter">
            <select className="field viz-select" aria-label={t('vizFilterColumn')} value={filter.column} onChange={(e) => setFilter(at, { column: e.target.value })}>
              {!columns.includes(filter.column) && <option>{filter.column}</option>}
              {columns.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <select className="field viz-select" aria-label={t('vizFilterOp')} value={filter.op} onChange={(e) => setFilter(at, { op: e.target.value as Filter['op'] })}>
              {OPS.map(({ op, name }) => (
                <option key={op} value={op}>
                  {t(name)}
                </option>
              ))}
            </select>
            <FilterValue label={t('vizFilterValue')} value={filter.value} onValue={(value) => setFilter(at, { value })} />
            <Tool name="vizFilterRemove" icon="close" onClick={() => set({ filters: view.filters.filter((_, i) => i !== at) })} />
          </div>
        ))}
        {view.filters.length < FILTERS_MAX && (
          <button type="button" className="btn btn-small btn-quiet viz-add" onClick={() => set({ filters: [...view.filters, { column: columns[0] ?? '', op: 'contains', value: '' }] })}>
            <LineIcon name="plus" size={14} />
            {t('vizFilterAdd')}
          </button>
        )}
      </Part>
      <Part label={t('vizSort')} id={`${own}-sort`}>
        <div className="viz-filter">
          <select
            className="field viz-select"
            aria-labelledby={`${own}-sort`}
            value={sort?.column ?? ''}
            onChange={(e) => set({ sort: e.target.value === '' ? null : { column: e.target.value, direction: sort?.direction ?? 'asc' } })}
          >
            <option value="">{t('vizSortNone')}</option>
            {columns.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          {sort && (
            <button type="button" className="btn btn-small btn-quiet" onClick={() => set({ sort: { ...sort, direction: sort.direction === 'asc' ? 'desc' : 'asc' } })}>
              <LineIcon name={sort.direction === 'asc' ? 'up' : 'down'} size={14} />
              {t(sort.direction === 'asc' ? 'vizSortUp' : 'vizSortDown')}
            </button>
          )}
        </div>
      </Part>
    </div>
  );
}

function Part({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="viz-part">
      <span className="viz-part-name" id={id}>
        {label}
      </span>
      <div className="viz-part-body">{children}</div>
    </div>
  );
}

function Tool({ name, icon, onClick }: { name: MessageKey; icon: LineIconName; onClick: () => void }) {
  const t = useT();
  return (
    <button type="button" className="btn btn-icon" aria-label={t(name)} title={t(name)} onClick={onClick}>
      <LineIcon name={icon} size={16} />
    </button>
  );
}

/** What a filter looks for. The rows follow once the typing rests, or the field is left. */
function FilterValue({ label, value, onValue }: { label: string; value: string; onValue: (value: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const send = () => {
    if (typed === null) return;
    if (typed !== value) onValue(typed);
    setTyped(null);
  };
  const onRest = useEffectEvent(send);
  useEffect(() => {
    if (typed === null) return;
    const timer = setTimeout(() => onRest(), REST_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  return (
    <input
      type="text"
      className="field viz-filter-value"
      aria-label={label}
      value={typed ?? value}
      maxLength={VALUE_MAX}
      dir="auto"
      onChange={(e) => setTyped(e.target.value)}
      onBlur={send}
      onKeyDown={(e) => {
        if (e.key === 'Enter') send();
      }}
    />
  );
}
