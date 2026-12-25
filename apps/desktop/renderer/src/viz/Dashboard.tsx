import { useMemo, useState } from 'react';
import { tilesFrom } from '../boards/fromVisual';
import type { DataView } from '../boards/types';
import { useMessageTools } from '../messages/messageTools';
import { ChangeableChart } from './DataView';
import { DataTable } from './DataTable';
import type { DashboardSpec } from './spec';
import './viz.css';

/** Which way a KPI's change points, from its sign. */
export function changeTone(change: string): 'up' | 'down' | null {
  const c = change.trim();
  if (/^[+▲↑]/.test(c)) return 'up';
  if (/^[-−▼↓]/.test(c)) return 'down';
  return null;
}

/** Big figures side by side, each with its name and how it changed. */
export function Numbers({ items }: { items: readonly { label: string; value: string; change?: string | undefined }[] }) {
  return (
    <ul className="viz-kpis">
      {items.map((k, i) => (
        <li key={i} className="viz-kpi">
          <span className="viz-kpi-label" dir="auto">
            {k.label}
          </span>
          <span className="viz-kpi-value" dir="auto">
            {k.value}
          </span>
          {k.change && (
            <span className="viz-kpi-change" data-tone={changeTone(k.change) ?? undefined}>
              {k.change}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * A bot's ```majarra-dashboard: KPI tiles, a grid of interactive charts and a sortable table.
 * Every chart and the table work the way they do alone.
 */
export function Dashboard({ spec }: { spec: DashboardSpec }) {
  const { keep } = useMessageTools();
  /** How the person sees each chart, once they changed it. */
  const [views, setViews] = useState<Readonly<Record<number, DataView>>>({});
  const kept = useMemo(() => {
    if (!keep) return null;
    const charts = spec.charts.map((chart) => tilesFrom('chart', chart));
    const rest = tilesFrom('dashboard', { ...spec, charts: [] });
    const numbers = rest.filter((tile) => tile.content.kind === 'numbers');
    const tiles = [...numbers, ...charts.flatMap((made, i) => made.map((tile) => ({ ...tile, view: views[i] ?? tile.view }))), ...rest.filter((tile) => !numbers.includes(tile))];
    return tiles.length > 0 ? keep(tiles) : null;
  }, [keep, spec, views]);
  return (
    <section className="viz-dash" aria-label={spec.title || undefined}>
      {(spec.title || kept) && (
        <div className="viz-head">
          {spec.title && (
            <h3 className="viz-dash-title" dir="auto">
              {spec.title}
            </h3>
          )}
          <div className="viz-actions">{kept}</div>
        </div>
      )}
      {spec.kpis.length > 0 && <Numbers items={spec.kpis} />}
      {spec.charts.length > 0 && (
        <div className="viz-dash-charts">
          {spec.charts.map((c, i) => (
            <ChangeableChart key={i} spec={c} compact onView={(view) => setViews((now) => ({ ...now, [i]: view }))} />
          ))}
        </div>
      )}
      {spec.table && <DataTable columns={spec.table.columns} rows={spec.table.rows} inside />}
    </section>
  );
}
