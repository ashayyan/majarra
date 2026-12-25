import { compareCells, toNumber } from '../fileview/csv';
import { SERIES_MAX, type ChartSpec, type Series, type TableSpec } from '../viz/spec';
import { NO_AXIS_NAME, type BoardData, type Cell, type DataView } from './types';

const textOf = (cell: Cell | undefined): string => (cell === null || cell === undefined ? '' : String(cell));
const numberOf = (cell: Cell | undefined): number | null => (typeof cell === 'number' ? cell : toNumber(textOf(cell)));

function passes(cell: Cell | undefined, { op, value }: DataView['filters'][number]): boolean {
  if (value.trim() === '') return true;
  const have = textOf(cell).trim().toLowerCase();
  const want = value.trim().toLowerCase();
  const [n, limit] = [numberOf(cell), toNumber(value)];
  switch (op) {
    case 'is':
      return have === want || (n !== null && n === limit);
    case 'is_not':
      return have !== want && (n === null || n !== limit);
    case 'contains':
      return have.includes(want);
    case 'over':
      return n !== null && limit !== null && n > limit;
    case 'under':
      return n !== null && limit !== null && n < limit;
  }
}

/** The rows the person's filters and sort leave, in order. One on a column that is gone does nothing. */
export function shownRows(data: BoardData, view: DataView): Cell[][] {
  const filters = view.filters.map((f) => ({ f, at: data.columns.indexOf(f.column) })).filter(({ at }) => at >= 0);
  const rows = data.rows.filter((row) => filters.every(({ f, at }) => passes(row[at], f)));
  const at = view.sort ? data.columns.indexOf(view.sort.column) : -1;
  const { sort } = view;
  if (!sort || at < 0) return rows;
  return rows.sort((a, b) => compareCells(textOf(a[at]), textOf(b[at]), sort.direction));
}

/**
 * A data tile as the person sees it: a chart for viz/Chart.tsx, or null for a table, and the same
 * rows as a table. `missing` names the columns the view uses that the data has lost. When nothing
 * is left to draw there is no chart, never an empty one.
 */
export function toChart(data: BoardData, view: DataView): { spec: ChartSpec | null; table: TableSpec; missing: string[] } {
  const has = (column: string): boolean => data.columns.includes(column);
  const used = [...(view.x === null ? [] : [view.x]), ...view.y, ...view.filters.map((f) => f.column), ...(view.sort ? [view.sort.column] : [])];
  const missing = [...new Set(used)].filter((c) => !has(c));
  const rows = shownRows(data, view);
  const table = { columns: data.columns, rows: rows.map((row) => row.map(textOf)) };
  const { as: type, x } = view;
  if (type === 'table' || (x !== null && !has(x))) return { spec: null, table, missing };

  const column = (name: string): (number | null)[] => rows.map((row) => numberOf(row[data.columns.indexOf(name)]));
  const picked = view.y.length > 0 ? view.y.filter(has) : data.columns.filter((c) => c !== x);
  const across = x === null ? rows.map((_, i) => i + 1) : column(x);
  const drawn = picked.flatMap((name): Series[] => {
    const values = column(name);
    const points = values.flatMap((v, i): [number, number][] => {
      const at = across[i];
      return v === null || at === null || at === undefined ? [] : [[at, v]];
    });
    if (type === 'scatter') return points.length > 0 ? [{ name, values: [], points }] : [];
    return values.some((v) => v !== null) ? [{ name, values, points: [] }] : [];
  });
  const series = drawn.slice(0, SERIES_MAX);
  if (series.length === 0) return { spec: null, table, missing };
  return {
    spec: {
      type,
      title: '',
      xLabel: x === null || x === NO_AXIS_NAME ? '' : x,
      yLabel: series.length === 1 ? (series[0]?.name ?? '') : '',
      labels: type === 'scatter' ? [] : rows.map((row, i) => (x === null ? String(i + 1) : textOf(row[data.columns.indexOf(x)]))),
      series,
      stacked: view.stacked && (type === 'bar' || type === 'area'),
    },
    table,
    missing,
  };
}
