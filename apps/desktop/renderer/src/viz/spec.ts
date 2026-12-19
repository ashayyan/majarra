/**
 * The visuals a bot may put in a reply (composer, 2026-12-19): ```majarra-chart and
 * ```majarra-dashboard blocks hold a small JSON spec. Everything is checked here and cut to limits;
 * a spec that does not read gives a plain reason, and the reply shows its text instead.
 */

export const CHART_TYPES = ['line', 'bar', 'area', 'pie', 'scatter'] as const;
export type ChartType = (typeof CHART_TYPES)[number];

export const SERIES_MAX = 12;
export const POINTS_MAX = 2000;
export const KPIS_MAX = 12;
export const DASH_CHARTS_MAX = 8;
export const TABLE_ROWS_MAX = 1000;
export const TABLE_COLUMNS_MAX = 30;
const TEXT_MAX = 200;
/** Longest spec read, in characters. */
export const SPEC_TEXT_MAX = 200_000;

export interface Series {
  name: string;
  /** line, bar, area, pie: one value per label (null for a gap). scatter: [x, y] pairs. */
  values: (number | null)[];
  points: [number, number][];
}

export interface ChartSpec {
  type: ChartType;
  title: string;
  xLabel: string;
  yLabel: string;
  labels: string[];
  series: Series[];
  stacked: boolean;
}

export interface Kpi {
  label: string;
  value: string;
  change: string;
}

export interface TableSpec {
  columns: string[];
  rows: string[][];
}

export interface DashboardSpec {
  title: string;
  kpis: Kpi[];
  charts: ChartSpec[];
  table: TableSpec | null;
}

/** Why a spec did not read. */
export type SpecProblem = 'json' | 'shape' | 'type' | 'series' | 'empty' | 'too_large';

export type Parsed<T> = { ok: true; spec: T } | { ok: false; problem: SpecProblem };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, TEXT_MAX) : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const num = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const axisLabel = (v: unknown): string => (isRecord(v) ? text(v.label) : text(v));

function readJson(src: string): Parsed<unknown> {
  if (src.length > SPEC_TEXT_MAX) return { ok: false, problem: 'too_large' };
  try {
    return { ok: true, spec: JSON.parse(src) as unknown };
  } catch {
    return { ok: false, problem: 'json' };
  }
}

/** A chart spec already parsed from JSON. */
export function readChart(input: unknown): Parsed<ChartSpec> {
  if (!isRecord(input)) return { ok: false, problem: 'shape' };
  let raw: Record<string, unknown> = input;
  const type = CHART_TYPES.find((t) => t === raw.type);
  if (!type) return { ok: false, problem: 'type' };
  if (!Array.isArray(raw.series)) {
    // One series may come as plain data.
    if (Array.isArray(raw.data)) raw = { ...raw, series: [{ name: text(raw.title) || '1', data: raw.data }] };
    else return { ok: false, problem: 'series' };
  }
  const src = raw;
  const rawLabels = Array.isArray(src.labels) ? src.labels : isRecord(src.x) && Array.isArray(src.x.values) ? src.x.values : [];
  const labels = rawLabels.slice(0, POINTS_MAX).map(text);
  const series: Series[] = [];
  for (const [i, s] of (src.series as unknown[]).slice(0, SERIES_MAX).entries()) {
    const entry = isRecord(s) ? s : { data: s };
    const data = Array.isArray(entry.data) ? entry.data.slice(0, POINTS_MAX) : Array.isArray(entry.values) ? entry.values.slice(0, POINTS_MAX) : [];
    const name = text(entry.name) || text(entry.label) || String(i + 1);
    if (type === 'scatter') {
      const points: [number, number][] = [];
      for (const p of data) {
        const x = Array.isArray(p) ? num(p[0]) : isRecord(p) ? num(p.x) : null;
        const y = Array.isArray(p) ? num(p[1]) : isRecord(p) ? num(p.y) : null;
        if (x !== null && y !== null) points.push([x, y]);
      }
      if (points.length > 0) series.push({ name, values: [], points });
    } else {
      const values = data.map((d) => (isRecord(d) ? num(d.y ?? d.value) : num(d)));
      if (values.some((v) => v !== null)) series.push({ name, values, points: [] });
    }
  }
  if (series.length === 0) return { ok: false, problem: 'empty' };
  const longest = Math.max(...series.map((s) => s.values.length));
  const fullLabels = type === 'scatter' ? [] : Array.from({ length: longest }, (_, i) => labels[i] ?? String(i + 1));
  return {
    ok: true,
    spec: {
      type,
      title: text(src.title),
      xLabel: axisLabel(src.x ?? src.xLabel),
      yLabel: axisLabel(src.y ?? src.yLabel),
      labels: fullLabels,
      series,
      stacked: src.stacked === true && (type === 'bar' || type === 'area'),
    },
  };
}

export function parseChart(src: string): Parsed<ChartSpec> {
  const json = readJson(src);
  return json.ok ? readChart(json.spec) : json;
}

function readTable(raw: unknown): TableSpec | null {
  if (!isRecord(raw) || !Array.isArray(raw.rows)) return null;
  const rows = raw.rows.slice(0, TABLE_ROWS_MAX).map((r) => (Array.isArray(r) ? r.slice(0, TABLE_COLUMNS_MAX).map(text) : isRecord(r) ? Object.values(r).slice(0, TABLE_COLUMNS_MAX).map(text) : [text(r)]));
  const firstObject = raw.rows.find(isRecord);
  const columns = Array.isArray(raw.columns)
    ? raw.columns.slice(0, TABLE_COLUMNS_MAX).map((c) => (isRecord(c) ? text(c.label ?? c.name) : text(c)))
    : firstObject
      ? Object.keys(firstObject).slice(0, TABLE_COLUMNS_MAX)
      : [];
  if (rows.length === 0 && columns.length === 0) return null;
  const width = Math.max(columns.length, ...rows.map((r) => r.length));
  return {
    columns: Array.from({ length: width }, (_, i) => columns[i] ?? ''),
    rows: rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? '')),
  };
}

export function parseDashboard(src: string): Parsed<DashboardSpec> {
  const json = readJson(src);
  if (!json.ok) return json;
  const raw = json.spec;
  if (!isRecord(raw)) return { ok: false, problem: 'shape' };
  const kpis = (Array.isArray(raw.kpis) ? raw.kpis : [])
    .slice(0, KPIS_MAX)
    .flatMap((k): Kpi[] => (isRecord(k) && text(k.label) !== '' ? [{ label: text(k.label), value: text(k.value), change: text(k.change ?? k.delta) }] : []));
  const charts = (Array.isArray(raw.charts) ? raw.charts : [])
    .slice(0, DASH_CHARTS_MAX)
    .flatMap((c) => {
      const read = readChart(c);
      return read.ok ? [read.spec] : [];
    });
  const table = readTable(raw.table);
  if (kpis.length === 0 && charts.length === 0 && !table) return { ok: false, problem: 'empty' };
  return { ok: true, spec: { title: text(raw.title), kpis, charts, table } };
}

/** Ticks for an axis from min to max: about `count` round steps, the range widened to fit them. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) {
    const pad = min === 0 ? 1 : Math.abs(min) * 0.1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 0.5 && ticks.length < 50; v += step) ticks.push(Number(v.toPrecision(12)));
  if ((ticks[ticks.length - 1] ?? 0) < max) ticks.push(Number((start + ticks.length * step).toPrecision(12)));
  return ticks;
}

/** A number for an axis or a tooltip: compact past 10,000, Western digits in both languages. */
export function formatValue(v: number, locale: string): string {
  const tag = locale === 'ar' ? 'ar-u-nu-latn' : 'en-US';
  return Math.abs(v) >= 10_000
    ? new Intl.NumberFormat(tag, { notation: 'compact', maximumFractionDigits: 1 }).format(v)
    : new Intl.NumberFormat(tag, { maximumFractionDigits: 2 }).format(v);
}
