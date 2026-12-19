import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import { useLocale, useT } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { DataTable } from './DataTable';
import { formatValue, niceTicks, type ChartSpec } from './spec';
import './viz.css';

/** Series colours: the app's own art palette, in an order that keeps neighbours apart. */
export const SERIES_COLORS = [
  'var(--art-sky)',
  'var(--art-gold)',
  'var(--art-oasis)',
  'var(--art-rose)',
  'var(--art-ember)',
  'var(--art-sky-hi)',
  'var(--art-gold-lo)',
  'var(--art-oasis-hi)',
  'var(--art-rose-hi)',
  'var(--art-canopus)',
  'var(--art-sand)',
  'var(--art-ember-hi)',
] as const;
export const colorOf = (i: number): string => SERIES_COLORS[i % SERIES_COLORS.length] ?? 'var(--art-sky)';

const W = 640;
const M = { top: 16, right: 16, bottom: 40, left: 56 };
/** A drag shorter than this (in chart units) is a click, not a zoom. */
const BRUSH_MIN = 8;

interface Hover {
  /** Category index (line, area, bar) or series index (scatter, pie: slice). */
  index: number;
  /** Scatter: the point within its series. */
  point?: number;
  /** Shown because of the keyboard: the tooltip is then read out. */
  keys: boolean;
}

/**
 * An interactive chart from a bot's ```majarra-chart block, drawn as SVG with no library: a
 * tooltip follows the pointer or the arrow keys, each legend entry shows or hides its series,
 * and a line or area chart zooms to a range dragged across it. The data is also offered as a
 * sortable table, so nothing is only in the picture.
 */
export function Chart({ spec, compact = false }: { spec: ChartSpec; compact?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const titleId = useId();
  const H = compact ? 220 : 300;
  const pw = W - M.left - M.right;
  const ph = H - M.top - M.bottom;
  const svgRef = useRef<SVGSVGElement>(null);
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set());
  const [hover, setHover] = useState<Hover | null>(null);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [brush, setBrush] = useState<{ from: number; to: number } | null>(null);
  const fmt = (v: number) => formatValue(v, locale);

  const pie = spec.type === 'pie';
  const scatter = spec.type === 'scatter';
  // A pie's slices: the labels of its first series, or each series' first value when it has no labels.
  const slices = useMemo(() => {
    if (!pie) return [];
    const first = spec.series[0];
    if (spec.series.length === 1 && first && first.values.length > 1) return first.values.map((v, i) => ({ name: spec.labels[i] ?? String(i + 1), value: Math.max(0, v ?? 0) }));
    return spec.series.map((s) => ({ name: s.name, value: Math.max(0, s.values[0] ?? 0) }));
  }, [pie, spec]);
  const legend = pie ? slices.map((s) => s.name) : spec.series.map((s) => s.name);

  const count = spec.labels.length;
  const [z0, z1] = zoom ?? [0, Math.max(0, count - 1)];
  const span = Math.max(1, z1 - z0 + 1);
  const shownSeries = spec.series.map((s, i) => ({ s, i })).filter(({ i }) => !hidden.has(i));

  // Value range over what is shown.
  const domain = useMemo((): { min: number; max: number; xmin: number; xmax: number } => {
    if (scatter) {
      const pts = shownSeries.flatMap(({ s }) => s.points);
      if (pts.length === 0) return { min: 0, max: 1, xmin: 0, xmax: 1 };
      return {
        min: Math.min(...pts.map((p) => p[1])),
        max: Math.max(...pts.map((p) => p[1])),
        xmin: Math.min(...pts.map((p) => p[0])),
        xmax: Math.max(...pts.map((p) => p[0])),
      };
    }
    let min = 0;
    let max = 0;
    for (let i = z0; i <= z1; i++) {
      if (spec.stacked) {
        let pos = 0;
        let neg = 0;
        for (const { s } of shownSeries) {
          const v = s.values[i] ?? 0;
          if (v >= 0) pos += v;
          else neg += v;
        }
        max = Math.max(max, pos);
        min = Math.min(min, neg);
      } else {
        for (const { s } of shownSeries) {
          const v = s.values[i];
          if (v === null || v === undefined) continue;
          max = Math.max(max, v);
          min = Math.min(min, v);
        }
      }
    }
    return { min, max: max === min ? min + 1 : max, xmin: 0, xmax: 1 };
  }, [scatter, shownSeries, spec.stacked, z0, z1]);

  const yTicks = niceTicks(domain.min, domain.max, compact ? 4 : 5);
  const yLo = yTicks[0] ?? 0;
  const yHi = yTicks[yTicks.length - 1] ?? 1;
  const yOf = (v: number) => M.top + ph - ((v - yLo) / (yHi - yLo || 1)) * ph;
  const xTicks = scatter ? niceTicks(domain.xmin, domain.xmax, 5) : [];
  const xLo = xTicks[0] ?? 0;
  const xHi = xTicks[xTicks.length - 1] ?? 1;
  const xOfValue = (v: number) => M.left + ((v - xLo) / (xHi - xLo || 1)) * pw;
  const band = pw / span;
  const xOf = (i: number) => (spec.type === 'bar' ? M.left + (i - z0 + 0.5) * band : span > 1 ? M.left + ((i - z0) / (span - 1)) * pw : M.left + pw / 2);

  /** The chart x of a pointer event. */
  const pointerX = (e: ReactPointerEvent): { x: number; y: number } => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return { x: 0, y: 0 };
    return { x: ((e.clientX - box.left) / box.width) * W, y: ((e.clientY - box.top) / box.height) * H };
  };
  const indexAt = (x: number): number => {
    const raw = spec.type === 'bar' ? Math.floor((x - M.left) / band) + z0 : span > 1 ? Math.round(((x - M.left) / pw) * (span - 1)) + z0 : z0;
    return Math.min(z1, Math.max(z0, raw));
  };

  const onMove = (e: ReactPointerEvent) => {
    const { x, y } = pointerX(e);
    if (brush) setBrush({ ...brush, to: x });
    if (scatter) {
      let best: Hover | null = null;
      let bestD = Infinity;
      for (const { s, i } of shownSeries) {
        s.points.forEach((p, j) => {
          const d = (xOfValue(p[0]) - x) ** 2 + (yOf(p[1]) - y) ** 2;
          if (d < bestD) {
            bestD = d;
            best = { index: i, point: j, keys: false };
          }
        });
      }
      setHover(bestD < 40 ** 2 ? best : null);
      return;
    }
    if (!pie && count > 0) setHover({ index: indexAt(x), keys: false });
  };
  const zoomable = (spec.type === 'line' || spec.type === 'area') && count > 2;
  const onDown = (e: ReactPointerEvent) => {
    if (!zoomable || e.button !== 0) return;
    const { x } = pointerX(e);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setBrush({ from: x, to: x });
  };
  const onUp = () => {
    if (!brush) return;
    if (Math.abs(brush.to - brush.from) >= BRUSH_MIN) {
      const a = indexAt(Math.min(brush.from, brush.to));
      const b = indexAt(Math.max(brush.from, brush.to));
      if (b > a) setZoom([a, b]);
    }
    setBrush(null);
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = pie ? slices.length - 1 : scatter ? -1 : z1;
    const first = pie ? 0 : z0;
    if (scatter || last < first) return;
    const at = hover?.index ?? (e.key === 'ArrowLeft' ? last + 1 : first - 1);
    let to: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') to = Math.min(last, at + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') to = Math.max(first, at - 1);
    else if (e.key === 'Home') to = first;
    else if (e.key === 'End') to = last;
    else if (e.key === 'Escape' && (hover || zoom)) {
      e.preventDefault();
      setHover(null);
      if (!hover) setZoom(null);
      return;
    }
    if (to === null) return;
    e.preventDefault();
    setHover({ index: to, keys: true });
  };

  const toggle = (i: number) =>
    setHidden((now) => {
      const next = new Set(now);
      if (next.has(i)) next.delete(i);
      // The last one shown stays: a chart with nothing on it explains nothing.
      else if (legend.length - now.size > 1) next.add(i);
      return next;
    });

  // Tooltip text, and where it sits (as a share of the chart's width).
  let tip: { at: number; lines: { name: string; value: string; color: string }[]; title: string } | null = null;
  if (hover) {
    if (pie) {
      const slice = slices[hover.index];
      const total = slices.reduce((sum, s, i) => sum + (hidden.has(i) ? 0 : s.value), 0) || 1;
      if (slice && !hidden.has(hover.index))
        tip = { at: 0.5, title: slice.name, lines: [{ name: fmt(slice.value), value: `${fmt((slice.value / total) * 100)}${locale === 'ar' ? '٪' : '%'}`, color: colorOf(hover.index) }] };
    } else if (scatter) {
      const s = spec.series[hover.index];
      const p = s?.points[hover.point ?? 0];
      if (s && p) tip = { at: xOfValue(p[0]) / W, title: s.name, lines: [{ name: spec.xLabel || 'x', value: fmt(p[0]), color: colorOf(hover.index) }, { name: spec.yLabel || 'y', value: fmt(p[1]), color: colorOf(hover.index) }] };
    } else {
      tip = {
        at: xOf(hover.index) / W,
        title: spec.labels[hover.index] ?? '',
        lines: shownSeries.map(({ s, i }) => ({ name: s.name, value: s.values[hover.index] == null ? '–' : fmt(s.values[hover.index] as number), color: colorOf(i) })),
      };
    }
  }

  const labelStep = Math.max(1, Math.ceil(span / (compact ? 5 : 8)));
  const description = fillTemplate(t('vizChartLabel'), { title: spec.title || t('vizChartUntitled'), type: t(TYPE_KEYS[spec.type]) });

  return (
    <figure className="viz-chart" data-compact={compact || undefined}>
      {spec.title && (
        <figcaption id={titleId} className="viz-title" dir="auto">
          {spec.title}
        </figcaption>
      )}
      <div
        className="viz-plot"
        dir="ltr"
        role="group"
        tabIndex={0}
        aria-label={description}
        aria-describedby={zoomable ? `${titleId}-help` : undefined}
        onKeyDown={onKey}
        onBlur={() => setHover((h) => (h?.keys ? null : h))}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="viz-svg"
          aria-hidden="true"
          onPointerMove={onMove}
          onPointerDown={onDown}
          onPointerUp={onUp}
          onPointerLeave={() => {
            if (!brush) setHover((h) => (h?.keys ? h : null));
          }}
          data-zoomable={zoomable || undefined}
        >
          {pie ? (
            <Pie slices={slices} hidden={hidden} active={hover?.index ?? null} height={H} onHover={(i) => setHover(i === null ? null : { index: i, keys: false })} />
          ) : (
            <>
              {yTicks.map((v) => (
                <g key={`y${v}`}>
                  <line className="viz-grid" x1={M.left} x2={M.left + pw} y1={yOf(v)} y2={yOf(v)} />
                  <text className="viz-tick" x={M.left - 8} y={yOf(v)} textAnchor="end" dominantBaseline="middle">
                    {fmt(v)}
                  </text>
                </g>
              ))}
              {scatter
                ? xTicks.map((v) => (
                    <text key={`x${v}`} className="viz-tick" x={xOfValue(v)} y={M.top + ph + 18} textAnchor="middle">
                      {fmt(v)}
                    </text>
                  ))
                : spec.labels.slice(z0, z1 + 1).map((label, k) =>
                    k % labelStep === 0 ? (
                      <text key={`x${k}`} className="viz-tick" x={xOf(z0 + k)} y={M.top + ph + 18} textAnchor="middle">
                        {label.length > 14 ? `${label.slice(0, 13)}…` : label}
                      </text>
                    ) : null,
                  )}
              <line className="viz-axis" x1={M.left} x2={M.left + pw} y1={yOf(Math.max(yLo, Math.min(0, yHi)))} y2={yOf(Math.max(yLo, Math.min(0, yHi)))} />
              {spec.type === 'bar' && <Bars spec={spec} shown={shownSeries.map((x) => x.i)} z0={z0} z1={z1} band={band} left={M.left} yOf={yOf} active={hover?.index ?? null} />}
              {(spec.type === 'line' || spec.type === 'area') && (
                <Lines spec={spec} shown={shownSeries.map((x) => x.i)} z0={z0} z1={z1} xOf={xOf} yOf={yOf} base={yOf(Math.max(yLo, Math.min(0, yHi)))} active={hover?.index ?? null} />
              )}
              {scatter &&
                shownSeries.map(({ s, i }) =>
                  s.points.map((p, j) => (
                    <circle
                      key={`${i}-${j}`}
                      cx={xOfValue(p[0])}
                      cy={yOf(p[1])}
                      r={hover?.index === i && hover.point === j ? 6 : 4}
                      fill={colorOf(i)}
                      fillOpacity={0.8}
                    />
                  )),
                )}
              {hover && !scatter && <line className="viz-cursor" x1={xOf(hover.index)} x2={xOf(hover.index)} y1={M.top} y2={M.top + ph} />}
              {brush && <rect className="viz-brush" x={Math.min(brush.from, brush.to)} y={M.top} width={Math.abs(brush.to - brush.from)} height={ph} />}
              {spec.yLabel && (
                <text className="viz-axis-label" x={12} y={M.top + ph / 2} transform={`rotate(-90 12 ${M.top + ph / 2})`} textAnchor="middle">
                  {spec.yLabel}
                </text>
              )}
              {spec.xLabel && (
                <text className="viz-axis-label" x={M.left + pw / 2} y={H - 4} textAnchor="middle">
                  {spec.xLabel}
                </text>
              )}
            </>
          )}
        </svg>
        {tip && (
          <div
            className="viz-tip"
            role={hover?.keys ? 'status' : undefined}
            style={{ insetInlineStart: `clamp(0px, calc(${(tip.at * 100).toFixed(2)}% - 80px), calc(100% - 160px))` }}
          >
            <p className="viz-tip-title" dir="auto">
              {tip.title}
            </p>
            {tip.lines.map((l, k) => (
              <p key={k} className="viz-tip-line">
                <span className="viz-swatch" style={{ background: l.color }} aria-hidden="true" />
                <bdi dir="auto">{l.name}</bdi>
                <span className="viz-tip-value" dir="ltr">
                  {l.value}
                </span>
              </p>
            ))}
          </div>
        )}
      </div>
      {zoomable && (
        <p id={`${titleId}-help`} className="muted small viz-help">
          {t('vizZoomHint')}
        </p>
      )}
      <div className="viz-legend" role="group" aria-label={t('vizLegend')}>
        {legend.map((name, i) => (
          <button key={i} type="button" className="viz-legend-item" aria-pressed={!hidden.has(i)} onClick={() => toggle(i)}>
            <span className="viz-swatch" style={{ background: colorOf(i) }} aria-hidden="true" />
            <bdi dir="auto">{name}</bdi>
          </button>
        ))}
        {zoom && (
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setZoom(null)}>
            {t('vizZoomReset')}
          </button>
        )}
      </div>
      <details className="viz-data">
        <summary>{t('vizShowData')}</summary>
        <DataTable {...chartTable(spec, slices)} />
      </details>
    </figure>
  );
}

const TYPE_KEYS = {
  line: 'vizTypeLine',
  bar: 'vizTypeBar',
  area: 'vizTypeArea',
  pie: 'vizTypePie',
  scatter: 'vizTypeScatter',
} as const;

/** The chart's data as table columns and rows. */
export function chartTable(spec: ChartSpec, slices: readonly { name: string; value: number }[] = []): { columns: string[]; rows: string[][] } {
  if (spec.type === 'pie' && slices.length > 0) return { columns: ['', spec.yLabel || spec.series[0]?.name || ''], rows: slices.map((s) => [s.name, String(s.value)]) };
  if (spec.type === 'scatter')
    return { columns: ['', spec.xLabel || 'x', spec.yLabel || 'y'], rows: spec.series.flatMap((s) => s.points.map((p) => [s.name, String(p[0]), String(p[1])])) };
  return {
    columns: [spec.xLabel, ...spec.series.map((s) => s.name)],
    rows: spec.labels.map((label, i) => [label, ...spec.series.map((s) => (s.values[i] == null ? '' : String(s.values[i])))]),
  };
}

function Bars({
  spec,
  shown,
  z0,
  z1,
  band,
  left,
  yOf,
  active,
}: {
  spec: ChartSpec;
  shown: number[];
  z0: number;
  z1: number;
  band: number;
  left: number;
  yOf: (v: number) => number;
  active: number | null;
}) {
  const rects: ReactElement[] = [];
  const inner = band * 0.8;
  for (let i = z0; i <= z1; i++) {
    const x0 = left + (i - z0) * band + (band - inner) / 2;
    let pos = 0;
    let neg = 0;
    shown.forEach((si, k) => {
      const v = spec.series[si]?.values[i];
      if (v === null || v === undefined) return;
      let from: number;
      let to: number;
      let x: number;
      let w: number;
      if (spec.stacked) {
        from = v >= 0 ? pos : neg;
        to = from + v;
        if (v >= 0) pos = to;
        else neg = to;
        x = x0;
        w = inner;
      } else {
        from = 0;
        to = v;
        w = inner / shown.length;
        x = x0 + k * w;
      }
      const top = Math.min(yOf(from), yOf(to));
      rects.push(
        <rect
          key={`${si}-${i}`}
          x={x}
          y={top}
          width={Math.max(1, w - 1)}
          height={Math.max(1, Math.abs(yOf(from) - yOf(to)))}
          fill={colorOf(si)}
          fillOpacity={active === null || active === i ? 1 : 0.55}
          rx={2}
        />,
      );
    });
  }
  return <g>{rects}</g>;
}

function Lines({
  spec,
  shown,
  z0,
  z1,
  xOf,
  yOf,
  base,
  active,
}: {
  spec: ChartSpec;
  shown: number[];
  z0: number;
  z1: number;
  xOf: (i: number) => number;
  yOf: (v: number) => number;
  base: number;
  active: number | null;
}) {
  const area = spec.type === 'area';
  const below = new Array<number>(z1 - z0 + 1).fill(0);
  return (
    <g>
      {shown.map((si) => {
        const s = spec.series[si];
        if (!s) return null;
        let d = '';
        let fill = '';
        let run: { x: number; y: number; low: number }[] = [];
        const flush = () => {
          if (run.length === 0) return;
          d += run.map((p, k) => `${k === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('');
          if (area)
            fill +=
              run.map((p, k) => `${k === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('') +
              [...run].reverse().map((p) => `L${p.x.toFixed(1)},${(spec.stacked ? yOf(p.low) : base).toFixed(1)}`).join('') +
              'Z';
          run = [];
        };
        for (let i = z0; i <= z1; i++) {
          const v = s.values[i];
          if (v === null || v === undefined) {
            flush();
            continue;
          }
          const low = spec.stacked ? (below[i - z0] ?? 0) : 0;
          const top = spec.stacked ? low + v : v;
          if (spec.stacked) below[i - z0] = top;
          run.push({ x: xOf(i), y: yOf(top), low });
        }
        flush();
        const v = active === null ? null : s.values[active];
        const activeTop = active !== null && v != null ? (spec.stacked ? (below[active - z0] ?? v) : v) : null;
        return (
          <g key={si}>
            {area && <path d={fill} fill={colorOf(si)} fillOpacity={0.18} />}
            <path d={d} fill="none" stroke={colorOf(si)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {active !== null && activeTop !== null && <circle cx={xOf(active)} cy={yOf(activeTop)} r={4.5} fill={colorOf(si)} />}
          </g>
        );
      })}
    </g>
  );
}

function Pie({
  slices,
  hidden,
  active,
  height,
  onHover,
}: {
  slices: readonly { name: string; value: number }[];
  hidden: ReadonlySet<number>;
  active: number | null;
  height: number;
  onHover: (i: number | null) => void;
}) {
  const total = slices.reduce((sum, s, i) => sum + (hidden.has(i) ? 0 : s.value), 0);
  const r = height / 2 - 16;
  const cx = W / 2;
  const cy = height / 2;
  if (total <= 0) return null;
  // Where each slice starts and ends, in turn from twelve o'clock.
  const arcs: { i: number; a0: number; a1: number }[] = [];
  let angle = -Math.PI / 2;
  slices.forEach((s, i) => {
    if (hidden.has(i) || s.value <= 0) return;
    const a1 = angle + (s.value / total) * Math.PI * 2;
    arcs.push({ i, a0: angle, a1 });
    angle = a1;
  });
  return (
    <g>
      {arcs.map(({ i, a0, a1 }) => {
        const sweep = a1 - a0;
        const grow = active === i ? 6 : 0;
        const mid = (a0 + a1) / 2;
        const ox = Math.cos(mid) * grow;
        const oy = Math.sin(mid) * grow;
        const outer = r;
        const inner = r * 0.55;
        const pt = (a: number, rad: number) => `${(cx + ox + Math.cos(a) * rad).toFixed(2)},${(cy + oy + Math.sin(a) * rad).toFixed(2)}`;
        const large = sweep > Math.PI ? 1 : 0;
        const d =
          sweep >= Math.PI * 2 - 1e-6
            ? `M${pt(0, outer)}A${outer},${outer} 0 1 1 ${pt(Math.PI, outer)}A${outer},${outer} 0 1 1 ${pt(0, outer)}M${pt(0, inner)}A${inner},${inner} 0 1 0 ${pt(Math.PI, inner)}A${inner},${inner} 0 1 0 ${pt(0, inner)}Z`
            : `M${pt(a0, outer)}A${outer},${outer} 0 ${large} 1 ${pt(a1, outer)}L${pt(a1, inner)}A${inner},${inner} 0 ${large} 0 ${pt(a0, inner)}Z`;
        return <path key={i} d={d} fill={colorOf(i)} fillRule="evenodd" onPointerEnter={() => onHover(i)} onPointerLeave={() => onHover(null)} />;
      })}
    </g>
  );
}
