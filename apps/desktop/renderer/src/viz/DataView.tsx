import { useId, useMemo, useState, type ReactNode } from 'react';
import { toChart } from '../boards/chartData';
import { tilesFrom } from '../boards/fromVisual';
import type { BoardData, DataView as View } from '../boards/types';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { useMessageTools } from '../messages/messageTools';
import { Chart } from './Chart';
import { ChartControls } from './ChartControls';
import { DataTable } from './DataTable';
import type { ChartSpec } from './spec';
import './viz.css';

interface DataBodyProps {
  title: string;
  data: BoardData;
  view: View;
  onView?: ((view: View) => void) | undefined;
  compact?: boolean | undefined;
  /** As tall as what it stands in. */
  fill?: boolean | undefined;
  /** The bot's own chart: drawn as it is until the person changes it, and the name of its values after that. */
  first?: { spec: ChartSpec; changed: boolean } | undefined;
}

/** Rows as the person sees them: a chart, or a table when there is nothing to draw. Never an empty chart. */
export function DataBody({ title, data, view, onView, compact, fill, first }: DataBodyProps) {
  const t = useT();
  const { spec, table, missing } = useMemo(() => toChart(data, view), [data, view]);
  const drawn = first && !first.changed ? first.spec : spec && { ...spec, title, yLabel: first?.spec.yLabel || spec.yLabel };
  const none = table.rows.length === 0 && data.rows.length > 0;
  const note = missing.length > 0 ? fillTemplate(t('vizColumnGone'), { column: missing.join(', ') }) : view.as !== 'table' && !drawn && !none ? t('vizNothingToDraw') : null;
  return (
    <>
      {note && (
        <p className="viz-help" role="note">
          {note}
        </p>
      )}
      {none ? (
        <div className="viz-none">
          <p>{t('vizNoRows')}</p>
          {onView && (
            <button type="button" className="btn btn-small" onClick={() => onView({ ...view, filters: [] })}>
              {t('vizFilterClear')}
            </button>
          )}
        </div>
      ) : drawn ? (
        // Another chart starts unzoomed and with every series shown.
        <Chart key={[drawn.type, drawn.labels.length, ...drawn.series.map((s) => s.name)].join('\n')} spec={drawn} compact={compact ?? false} fill={fill ?? false} bare />
      ) : (
        <DataTable columns={table.columns} rows={table.rows} inside {...(onView && { sort: view.sort, onSort: (sort: View['sort']) => onView({ ...view, sort }) })} />
      )}
    </>
  );
}

interface DataViewProps extends DataBodyProps {
  onView: (view: View) => void;
  /** More to do with it, beside Change. */
  actions?: ReactNode;
}

/** A chart or a table with its title, and Change: its type, its columns, its filters and its order. */
export function DataView({ actions, ...body }: DataViewProps) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const { title, data, view, onView, compact } = body;
  return (
    <figure className="viz-view" data-compact={compact || undefined}>
      <div className="viz-head">
        {title && (
          <figcaption className="viz-title" dir="auto">
            {title}
          </figcaption>
        )}
        <div className="viz-actions">
          <button type="button" className="btn btn-small btn-quiet" aria-expanded={open} aria-controls={open ? `${id}-controls` : undefined} onClick={() => setOpen((o) => !o)}>
            <LineIcon name="filter" size={16} />
            <span>{t('vizChange')}</span>
          </button>
          {actions}
        </div>
      </div>
      {open && <ChartControls id={`${id}-controls`} data={data} view={view} onView={onView} />}
      <DataBody {...body} />
    </figure>
  );
}

interface ChangeableChartProps {
  spec: ChartSpec;
  compact?: boolean;
  /** Told of every change, by a visual that keeps its charts itself. Left out, the chart has its own Keep. */
  onView?: (view: View) => void;
}

/** A bot's chart as it drew it, until the person changes it. The change stays in this chat view. */
export function ChangeableChart({ spec, compact, onView }: ChangeableChartProps) {
  const { keep } = useMessageTools();
  const [tile] = useMemo(() => tilesFrom('chart', spec), [spec]);
  const [view, setView] = useState<View | null>(null);
  // Too large for a tile: it is drawn as it came.
  if (!tile || tile.content.kind !== 'data') return <Chart spec={spec} compact={compact ?? false} />;
  const now = view ?? (tile.view as View);
  return (
    <DataView
      title={spec.title}
      data={tile.content}
      view={now}
      onView={(next) => {
        setView(next);
        onView?.(next);
      }}
      compact={compact}
      first={{ spec, changed: view !== null }}
      actions={onView ? undefined : keep?.([{ ...tile, view: now }])}
    />
  );
}
