import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import { useT } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { LineIcon } from '../icons/LineIcon';
import { DataTable } from './DataTable';
import { formatValue, niceTicks, type ChartSpec } from './spec';
import './viz.css';

/**
 * Series colours: the six chart tokens in their checked order (test/tokens.test.ts), so neighbours stay
 * apart for everyone. A chart with more series takes the same six again, lighter: the legend, the
 * tooltip and the table name each one, so no series rests on colour alone.
 */
const BASE = ['var(--c-1)', 'var(--c-2)', 'var(--c-3)', 'var(--c-4)', 'var(--c-5)', 'var(--c-6)'] as const;
export const SERIES_COLORS: readonly string[] = [...BASE, ...BASE.map((c) => `color-mix(in oklab, ${c} 55%, var(--ink))`)];
export const colorOf = (i: number): string => SERIES_COLORS[i % SERIES_COLORS.length] ?? BASE[0];

/** The width drawn before the chart knows its own (and where nothing has a size, as in a test). */
const START_WIDTH = 640;
const START_HEIGHT = 260;
/** About how wide a figure of the axis type is, to give the numbers their room. */
const CHAR = 7;
const LABEL_CHARS = 14;
const BAR_MAX = 24;
const GAP = 2;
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

interface ChartProps {
  spec: ChartSpec;
  /** Smaller, among others. */
  compact?: boolean;
  /** What it stands in has the title and the surface. */
  bare?: boolean;
  /** As tall as what it stands in, with only the plot, its names and the zoom. */
  fill?: boolean;
}

/**
 * An interactive chart from a bot's ```majarra-chart block, drawn as SVG with no library: a
 * tooltip follows the pointer or the arrow keys, each legend entry shows or hides its series,
 * and a line or area chart zooms to a range dragged across it or by its two buttons. The data is also offered as a
 * sortable table, so nothing is only in the picture.
 */
export function Chart({ spec, compact = false, bare = false, fill = false }: ChartProps) {
  const t = useT();
  const titleId = useId();
  // Drawn at the width it really has, so its text keeps the size of all other text in any column.
  const [W, setW] = useState(START_WIDTH);
  const [room, setRoom] = useState(START_HEIGHT);
  const plotRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = plotRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      if (el.clientWidth > 0) setW(Math.max(200, el.clientWidth));
      if (el.clientHeight > 0) setRoom(Math.max(80, el.clientHeight));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const H = fill ? room : compact ? 200 : START_HEIGHT;
  const svgRef = useRef<SVGSVGElement>(null);
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set());
  const [hover, setHover] = useState<Hover | null>(null);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [brush, setBrush] = useState<{ from: number; to: number } | null>(null);
  /** The value read last, which the zoom buttons keep in sight. */
  const readAt = useRef<number | null>(null);
  const fmt = formatValue;

  const pie = spec.type === 'pie';
  const scatter = spec.type === 'scatter';
  // A pie's slices: the labels of its first series, or each series' first value when it has no labels.
  const slices = useMemo(() => {
    if (!pie) return [];
    const first = spec.series[0];
    if (spec.series.length === 1 && first && first.values.length > 1)
      return first.values.map((v, i) => ({ name: spec.labels[i] ?? String(i + 1), value: Math.max(0, v ?? 0) }));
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

  const yTicks = niceTicks(domain.min, domain.max, H < 160 ? 3 : H <= 200 ? 4 : 5);
  const M = { top: 10, right: 12, bottom: 26, left: Math.max(...yTicks.map((v) => fmt(v).length)) * CHAR + 12 };
  const pw = W - M.left - M.right;
  const ph = H - M.top - M.bottom;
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
    if (!pie && count > 0) {
      readAt.current = indexAt(x);
      setHover({ index: readAt.current, keys: false });
    }
  };
  const zoomLike = spec.type === 'line' || spec.type === 'area';
  const zoomable = zoomLike && count > 2;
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

  /** Half or twice as much of the chart, around the value read last: the same zoom without a drag. */
  const zoomBy = (factor: 0.5 | 2) => {
    const next = Math.max(2, Math.ceil(span * factor));
    if (next >= count) return setZoom(null);
    const middle = readAt.current ?? Math.floor((z0 + z1) / 2);
    const from = Math.min(count - next, Math.max(0, Math.min(z1, Math.max(z0, middle)) - Math.floor(next / 2)));
    setHover(null);
    setZoom([from, from + next - 1]);
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // A scatter's points are read from left to right.
    const points = scatter ? shownSeries.flatMap(({ s, i }) => s.points.map((p, point) => ({ index: i, point, x: p[0] }))).sort((a, b) => a.x - b.x) : [];
    const last = pie ? slices.length - 1 : scatter ? points.length - 1 : z1;
    const first = pie || scatter ? 0 : z0;
    if (last < first) return;
    const on = hover && (scatter ? points.findIndex((p) => p.index === hover.index && p.point === hover.point) : hover.index);
    const at = on ?? (e.key === 'ArrowLeft' ? last + 1 : first - 1);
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
    const point = points[to];
    if (zoomLike) readAt.current = to;
    setHover(point ? { index: point.index, point: point.point, keys: true } : { index: to, keys: true });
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
        tip = { at: 0.5, title: slice.name, lines: [{ name: `${fmt((slice.value / total) * 100)}%`, value: fmt(slice.value), color: colorOf(hover.index) }] };
    } else if (scatter) {
      const s = spec.series[hover.index];
      const p = s?.points[hover.point ?? 0];
      if (s && p)
        tip = {
          at: xOfValue(p[0]) / W,
          title: s.name,
          lines: [
            { name: spec.xLabel || 'x', value: fmt(p[0]), color: colorOf(hover.index) },
            { name: spec.yLabel || 'y', value: fmt(p[1]), color: colorOf(hover.index) },
          ],
        };
    } else {
      tip = {
        at: xOf(hover.index) / W,
        title: spec.labels[hover.index] ?? '',
        lines: shownSeries.map(({ s, i }) => ({
          name: s.name,
          value: s.values[hover.index] == null ? '–' : fmt(s.values[hover.index] as number),
          color: colorOf(i),
        })),
      };
    }
  }

  // As many labels as fit with air between them.
  const labelWidth = Math.min(LABEL_CHARS, Math.max(1, ...spec.labels.map((l) => l.length))) * CHAR + 14;
  const labelStep = Math.max(1, Math.ceil(span / Math.max(1, Math.floor(pw / labelWidth))));
  const shorten = (label: string) => (label.length > LABEL_CHARS ? `${label.slice(0, LABEL_CHARS - 1)}…` : label);
  /** A label at the edge turns inwards, so it is never cut. */
  const anchorAt = (x: number, label: string) => (x + (label.length * CHAR) / 2 > W ? 'end' : x - (label.length * CHAR) / 2 < 0 ? 'start' : 'middle');
  const pieTotal = slices.reduce((sum, s, i) => sum + (hidden.has(i) ? 0 : s.value), 0) || 1;
  const description = fillTemplate(t('vizChartLabel'), { title: spec.title || t('vizChartUntitled'), type: t(TYPE_KEYS[spec.type]) });

  /** The name of an axis is not said again when the title says it. */
  const tells = (label: string) => label !== '' && label.trim().toLowerCase() !== spec.title.trim().toLowerCase();
  const Frame = bare ? 'div' : 'figure';

  return (
    <Frame className="viz-chart" data-compact={compact || undefined} data-bare={bare || undefined} data-fill={fill || undefined} data-type={spec.type}>
      {spec.title && !bare && (
        <figcaption id={titleId} className="viz-title" dir="auto">
          {spec.title}
        </figcaption>
      )}
      {/* What the numbers are, above them: never turned on its side. */}
      {!pie && tells(spec.yLabel) && (
        <p className="viz-axis-label" dir="auto">
          {spec.yLabel}
        </p>
      )}
      <div className="viz-body">
        <div
          ref={plotRef}
          className="viz-plot"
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
              <Pie
                slices={slices}
                hidden={hidden}
                active={hover?.index ?? null}
                width={W}
                height={H}
                onHover={(i) => setHover(i === null ? null : { index: i, keys: false })}
              />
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
                      <text key={`x${v}`} className="viz-tick" x={xOfValue(v)} y={M.top + ph + 19} textAnchor={anchorAt(xOfValue(v), fmt(v))}>
                        {fmt(v)}
                      </text>
                    ))
                  : spec.labels.slice(z0, z1 + 1).map((label, k) =>
                      k % labelStep === 0 ? (
                        <text
                          key={`x${k}`}
                          className="viz-tick"
                          x={anchorAt(xOf(z0 + k), shorten(label)) === 'end' ? W : xOf(z0 + k)}
                          y={M.top + ph + 19}
                          textAnchor={anchorAt(xOf(z0 + k), shorten(label))}
                        >
                          {shorten(label)}
                        </text>
                      ) : null,
                    )}
                <line className="viz-axis" x1={M.left} x2={M.left + pw} y1={yOf(Math.max(yLo, Math.min(0, yHi)))} y2={yOf(Math.max(yLo, Math.min(0, yHi)))} />
                {spec.type === 'bar' && (
                  <Bars spec={spec} shown={shownSeries.map((x) => x.i)} z0={z0} z1={z1} band={band} left={M.left} yOf={yOf} active={hover?.index ?? null} />
                )}
                {(spec.type === 'line' || spec.type === 'area') && (
                  <Lines
                    spec={spec}
                    shown={shownSeries.map((x) => x.i)}
                    z0={z0}
                    z1={z1}
                    xOf={xOf}
                    yOf={yOf}
                    base={yOf(Math.max(yLo, Math.min(0, yHi)))}
                    active={hover?.index ?? null}
                  />
                )}
                {scatter &&
                  shownSeries.map(({ s, i }) =>
                    s.points.map((p, j) => (
                      <circle
                        key={`${i}-${j}`}
                        cx={xOfValue(p[0])}
                        cy={yOf(p[1])}
                        className="viz-mark"
                        r={hover?.index === i && hover.point === j ? 6 : 4}
                        fill={colorOf(i)}
                      />
                    )),
                  )}
                {hover && zoomLike && <line className="viz-cursor" x1={xOf(hover.index)} x2={xOf(hover.index)} y1={M.top} y2={M.top + ph} />}
                {brush && <rect className="viz-brush" x={Math.min(brush.from, brush.to)} y={M.top} width={Math.abs(brush.to - brush.from)} height={ph} />}
              </>
            )}
          </svg>
          {tip && (
            <div
              className="viz-tip"
              role={hover?.keys ? 'status' : undefined}
              // Beside what it is about, on the side with more room; a pie's stands clear of its ring.
              style={
                pie
                  ? { insetInlineStart: 0 }
                  : tip.at < 0.5
                    ? { insetInlineStart: `calc(${(tip.at * 100).toFixed(2)}% + 12px)` }
                    : { insetInlineEnd: `calc(${((1 - tip.at) * 100).toFixed(2)}% + 12px)` }
              }
            >
              <p className="viz-tip-title" dir="auto">
                {tip.title}
              </p>
              {tip.lines.map((l, k) => (
                <p key={k} className="viz-tip-line">
                  <span className="viz-key" style={{ background: l.color }} aria-hidden="true" />
                  <strong className="viz-tip-value">{l.value}</strong> <bdi dir="auto">{l.name}</bdi>
                </p>
              ))}
            </div>
          )}
        </div>
        {!pie && tells(spec.xLabel) && (
          <p className="viz-axis-label viz-axis-label--x" dir="auto">
            {spec.xLabel}
          </p>
        )}
        {/* One series is named by the title; more are named here, and each can be hidden. */}
        {legend.length > 1 && (
          <div className="viz-legend" role="group" aria-label={t('vizLegend')}>
            {legend.map((name, i) => (
              <button key={i} type="button" className="viz-legend-item" aria-pressed={!hidden.has(i)} onClick={() => toggle(i)}>
                <span className="viz-swatch" style={{ background: colorOf(i) }} aria-hidden="true" />
                <bdi dir="auto">{name}</bdi>
                {pie && !hidden.has(i) && (
                  <>
                    {' '}
                    <span className="viz-share">{fmt(((slices[i]?.value ?? 0) / pieTotal) * 100)}%</span>
                  </>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="viz-foot">
        {!fill && (
          <details className="viz-data">
            <summary>
              <LineIcon name="chevron" size={14} />
              {t('vizShowData')}
            </summary>
            <DataTable {...chartTable(spec, slices)} inside />
          </details>
        )}
        {zoomable && (
          <div className="viz-zoom">
            <button type="button" className="btn btn-icon" aria-label={t('vizZoomIn')} title={t('vizZoomIn')} aria-disabled={span <= 2} onClick={() => span > 2 && zoomBy(0.5)}>
              <LineIcon name="plus" size={14} />
            </button>
            <button type="button" className="btn btn-icon" aria-label={t('vizZoomOut')} title={t('vizZoomOut')} aria-disabled={!zoom} onClick={() => zoom && zoomBy(2)}>
              <LineIcon name="minus" size={14} />
            </button>
            {zoom && (
              <button
                type="button"
                className="btn btn-small btn-quiet viz-unzoom"
                onClick={() => {
                  setZoom(null);
                  // This button goes with the zoom; the chart it changed takes the focus.
                  plotRef.current?.focus();
                }}
              >
                {t('vizZoomReset')}
              </button>
            )}
          </div>
        )}
        {zoomable && (
          <p id={`${titleId}-help`} aria-live="polite" className={compact || fill ? 'sr-only' : 'viz-help'}>
            {zoom ? fillTemplate(t('vizZoomRange'), { from: spec.labels[z0] ?? '', to: spec.labels[z1] ?? '' }) : t('vizZoomHint')}
          </p>
        )}
      </div>
    </Frame>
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
  if (spec.type === 'pie' && slices.length > 0)
    return { columns: ['', spec.yLabel || spec.series[0]?.name || ''], rows: slices.map((s) => [s.name, String(s.value)]) };
  if (spec.type === 'scatter')
    return {
      columns: ['', spec.xLabel || 'x', spec.yLabel || 'y'],
      rows: spec.series.flatMap((s) => s.points.map((p) => [s.name, String(p[0]), String(p[1])])),
    };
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
  const side = spec.stacked ? 1 : Math.max(1, shown.length);
  // A bar is never a slab: it stops at BAR_MAX, and the air goes between the groups.
  const each = Math.max(1, Math.min(BAR_MAX, (band * 0.72 - GAP * (side - 1)) / side));
  const inner = each * side + GAP * (side - 1);
  for (let i = z0; i <= z1; i++) {
    const x0 = left + (i - z0) * band + (band - inner) / 2;
    let pos = 0;
    let neg = 0;
    // In a stack only the outer end is round.
    const outer = (v: number) => shown.filter((si) => Math.sign(spec.series[si]?.values[i] ?? 0) === Math.sign(v)).at(-1);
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
        w = each;
        x = x0 + k * (each + GAP);
      }
      const up = v >= 0;
      const inset = spec.stacked && from !== 0 ? GAP : 0;
      const start = yOf(from) + (up ? -inset : inset);
      const end = up ? Math.min(yOf(to), start - 1) : Math.max(yOf(to), start + 1);
      const round = !spec.stacked || outer(v) === si ? Math.min(4, w / 2, Math.abs(start - end)) : 0;
      const turn = up ? round : -round;
      rects.push(
        <path
          key={`${si}-${i}`}
          className="viz-bar"
          d={`M${x},${start}V${end + turn}Q${x},${end} ${x + round},${end}H${x + w - round}Q${x + w},${end} ${x + w},${end + turn}V${start}Z`}
          fill={colorOf(si)}
          fillOpacity={active === null || active === i ? 1 : 0.45}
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
              [...run]
                .reverse()
                .map((p) => `L${p.x.toFixed(1)},${(spec.stacked ? yOf(p.low) : base).toFixed(1)}`)
                .join('') +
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
            {area && <path d={fill} fill={colorOf(si)} fillOpacity={0.1} />}
            <path d={d} fill="none" stroke={colorOf(si)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {active !== null && activeTop !== null && <circle cx={xOf(active)} cy={yOf(activeTop)} className="viz-mark" r={4} fill={colorOf(si)} />}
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
  width,
  height,
  onHover,
}: {
  slices: readonly { name: string; value: number }[];
  hidden: ReadonlySet<number>;
  active: number | null;
  width: number;
  height: number;
  onHover: (i: number | null) => void;
}) {
  const total = slices.reduce((sum, s, i) => sum + (hidden.has(i) ? 0 : s.value), 0);
  const r = Math.min(width, height) / 2 - 4;
  const cx = width / 2;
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
        const outer = r;
        const inner = r * 0.62;
        const pt = (a: number, rad: number) => `${(cx + Math.cos(a) * rad).toFixed(2)},${(cy + Math.sin(a) * rad).toFixed(2)}`;
        const large = sweep > Math.PI ? 1 : 0;
        const d =
          sweep >= Math.PI * 2 - 1e-6
            ? `M${pt(0, outer)}A${outer},${outer} 0 1 1 ${pt(Math.PI, outer)}A${outer},${outer} 0 1 1 ${pt(0, outer)}M${pt(0, inner)}A${inner},${inner} 0 1 0 ${pt(Math.PI, inner)}A${inner},${inner} 0 1 0 ${pt(0, inner)}Z`
            : `M${pt(a0, outer)}A${outer},${outer} 0 ${large} 1 ${pt(a1, outer)}L${pt(a1, inner)}A${inner},${inner} 0 ${large} 0 ${pt(a0, inner)}Z`;
        return (
          <path
            key={i}
            className="viz-mark"
            d={d}
            fill={colorOf(i)}
            fillOpacity={active === null || active === i ? 1 : 0.45}
            fillRule="evenodd"
            onPointerEnter={() => onHover(i)}
            onPointerLeave={() => onHover(null)}
          />
        );
      })}
    </g>
  );
}
