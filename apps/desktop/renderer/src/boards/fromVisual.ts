import type { BoardContent, BoardView } from '../featureRequests';
import type { ChartSpec, DashboardSpec, TableSpec } from '../viz/spec';
import { NO_AXIS_NAME, oneLine, TILE_NAME_MAX, type BoardData, type Cell, type DataView, type Diagram } from './types';

/** What Keep sends for one tile. The name is empty when the visual has no title of its own. */
export interface NewTile {
  name: string;
  content: BoardContent;
  view: BoardView;
}
interface Visuals {
  chart: ChartSpec;
  dashboard: DashboardSpec;
  table: TableSpec;
  mermaid: { diagram: Diagram; title: string };
  html: string;
}

/** The limits main checks a tile with (packages/shared/src/board.ts). */
const ROWS_MAX = 2000;
const COLUMNS_MAX = 30;
const COLUMN_NAME_MAX = 100;
const FIGURE_MAX = 60;
const PAGE_MAX = 300_000;

/** Rows as they came. */
export const TABLE: DataView = { as: 'table', x: null, y: [], stacked: false, filters: [], sort: null };

/** A name as main takes it: no control characters and no marks that turn text round. */
// eslint-disable-next-line no-control-regex
const cleanName = (text: string): string => oneLine(text.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' '), TILE_NAME_MAX);

function columnNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, i) => {
    const base = oneLine(raw, COLUMN_NAME_MAX) || `Column ${String(i + 1)}`;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${oneLine(base, COLUMN_NAME_MAX - 6)} (${String(n)})`;
    used.add(name);
    return name;
  });
}

/** A number only when it reads back the same: "007" and "1,200" stay as they were written. */
const cellOf = (text: string): Cell => (text === '' ? null : text !== '-0' && String(Number(text)) === text && Number.isFinite(Number(text)) ? Number(text) : text.slice(0, 500));

function dataTile(name: string, columns: readonly string[], rows: Cell[][], view: (columns: string[]) => DataView): NewTile[] {
  if (rows.length > ROWS_MAX || columns.length > COLUMNS_MAX || columns.length === 0) return [];
  const names = columnNames(columns);
  const content: BoardData = { kind: 'data', columns: names, rows };
  return [{ name: cleanName(name), content, view: view(names) }];
}

function chartTile(spec: ChartSpec): NewTile[] {
  const rows: Cell[][] =
    spec.type === 'scatter'
      ? spec.series.flatMap((s, at) => s.points.map(([x, y]) => [x, ...spec.series.map((_, i) => (i === at ? y : null))]))
      : spec.labels.map((label, i) => [label, ...spec.series.map((s) => s.values[i] ?? null)]);
  return dataTile(spec.title, [spec.xLabel || NO_AXIS_NAME, ...spec.series.map((s) => s.name)], rows, ([x = null, ...y]) => ({ ...TABLE, as: spec.type, x, y, stacked: spec.stacked }));
}

const tableTile = (table: TableSpec): NewTile[] => dataTile('', table.columns, table.rows.map((r) => r.map(cellOf)), () => TABLE);

/**
 * The tiles Keep makes from a visual in a reply: one, or for a dashboard one for its numbers, each
 * chart and its table. A visual too large for a tile gives none, so nothing is cut unseen.
 */
export function tilesFrom<K extends keyof Visuals>(kind: K, parsed: Visuals[K]): NewTile[];
export function tilesFrom(...[kind, parsed]: { [K in keyof Visuals]: [K, Visuals[K]] }[keyof Visuals]): NewTile[] {
  switch (kind) {
    case 'chart':
      return chartTile(parsed);
    case 'table':
      return tableTile(parsed);
    case 'mermaid':
      return [{ name: cleanName(parsed.title), content: parsed.diagram, view: {} }];
    case 'html':
      return parsed === '' || parsed.length > PAGE_MAX ? [] : [{ name: '', content: { kind: 'page', html: parsed }, view: {} }];
    case 'dashboard': {
      const items = parsed.kpis.map((k) => ({
        label: oneLine(k.label, COLUMN_NAME_MAX) || '–',
        value: oneLine(k.value, FIGURE_MAX) || '–',
        ...(k.change !== '' && { change: oneLine(k.change, FIGURE_MAX) }),
      }));
      const numbers: NewTile[] = items.length > 0 ? [{ name: cleanName(parsed.title), content: { kind: 'numbers', items }, view: {} }] : [];
      return [...numbers, ...parsed.charts.flatMap(chartTile), ...(parsed.table ? tableTile(parsed.table) : [])];
    }
  }
}
