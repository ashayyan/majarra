import { Chart } from './Chart';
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

/**
 * A bot's ```majarra-dashboard: KPI tiles, a grid of interactive charts and a sortable table.
 * Every chart and the table work the way they do alone.
 */
export function Dashboard({ spec }: { spec: DashboardSpec }) {
  return (
    <section className="viz-dash" aria-label={spec.title || undefined}>
      {spec.title && (
        <h3 className="viz-dash-title" dir="auto">
          {spec.title}
        </h3>
      )}
      {spec.kpis.length > 0 && (
        <ul className="viz-kpis">
          {spec.kpis.map((k, i) => (
            <li key={i} className="viz-kpi">
              <span className="viz-kpi-label" dir="auto">
                {k.label}
              </span>
              <span className="viz-kpi-value" dir="auto">
                {k.value}
              </span>
              {k.change && (
                <span className="viz-kpi-change" data-tone={changeTone(k.change) ?? undefined} dir="ltr">
                  {k.change}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {spec.charts.length > 0 && (
        <div className="viz-dash-charts">
          {spec.charts.map((c, i) => (
            <Chart key={i} spec={c} compact />
          ))}
        </div>
      )}
      {spec.table && <DataTable columns={spec.table.columns} rows={spec.table.rows} />}
    </section>
  );
}
