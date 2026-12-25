import { describe, expect, it } from 'vitest';
import { boardContentSchema, boardNameSchema, boardViewSchema } from '../../../../packages/shared/src/board';
import { shownRows, toChart } from '../src/boards/chartData';
import { tilesFrom } from '../src/boards/fromVisual';
import { readMermaid } from '../src/boards/mermaid';
import type { BoardData, DataView } from '../src/boards/types';
import { parseChart, parseDashboard } from '../src/viz/spec';

const data: BoardData = {
  kind: 'data',
  columns: ['Month', 'Sales', 'Costs', 'Shop'],
  rows: [['May', 10, 4, 'North'], ['June', 30, '1,200', 'South'], ['July', null, 6, 'north'], ['August', 20, 8, 'West']],
};
const view = (over: Partial<DataView> = {}): DataView => ({ as: 'bar', x: 'Month', y: ['Sales'], stacked: false, filters: [], sort: null, ...over });
const rowsOf = (over: Partial<DataView>) => shownRows(data, view(over)).map((r) => r[0]);

describe('toChart', () => {
  it('draws the columns the person picked', () => {
    const { spec, missing } = toChart(data, view({ y: ['Sales', 'Costs'], stacked: true }));
    expect(missing).toEqual([]);
    expect(spec).toEqual({
      type: 'bar',
      title: '',
      xLabel: 'Month',
      yLabel: '',
      labels: ['May', 'June', 'July', 'August'],
      series: [{ name: 'Sales', values: [10, 30, null, 20], points: [] }, { name: 'Costs', values: [4, 1200, 6, 8], points: [] }],
      stacked: true,
    });
    expect(toChart(data, view()).spec).toMatchObject({ yLabel: 'Sales', stacked: false });
    expect(toChart(data, view({ as: 'line', stacked: true })).spec).toMatchObject({ type: 'line', stacked: false });
  });

  it('a table has no chart, and its numbers are text', () => {
    expect(toChart(data, view({ as: 'table' }))).toEqual({
      spec: null,
      table: { columns: data.columns, rows: [['May', '10', '4', 'North'], ['June', '30', '1,200', 'South'], ['July', '', '6', 'north'], ['August', '20', '8', 'West']] },
      missing: [],
    });
  });

  it('filters and sort apply before the chart is drawn', () => {
    const { spec, table } = toChart(data, view({ filters: [{ column: 'Sales', op: 'over', value: '10' }], sort: { column: 'Sales', direction: 'desc' } }));
    expect(spec?.labels).toEqual(['June', 'August']);
    expect(spec?.series[0]?.values).toEqual([30, 20]);
    expect(table.rows.map((r) => r[0])).toEqual(['June', 'August']);
  });

  it('reads every filter', () => {
    const f = (column: string, op: DataView['filters'][number]['op'], value: string) => rowsOf({ filters: [{ column, op, value }] });
    expect(f('Shop', 'is', 'North')).toEqual(['May', 'July']);
    expect(f('Shop', 'is_not', 'north')).toEqual(['June', 'August']);
    expect(f('Shop', 'contains', 'OUT')).toEqual(['June']);
    expect(f('Costs', 'is', '1200')).toEqual(['June']);
    expect(f('Costs', 'under', '7')).toEqual(['May', 'July']);
    expect(f('Sales', 'under', '15')).toEqual(['May']);
    expect(f('Sales', 'over', 'ten')).toEqual([]);
    expect(rowsOf({ filters: [{ column: 'Sales', op: 'over', value: '5' }, { column: 'Shop', op: 'is_not', value: 'West' }] })).toEqual(['May', 'June']);
    // A filter still being written leaves every row.
    expect(f('Shop', 'is', ' ')).toHaveLength(4);
  });

  it('sorts numbers as numbers, with empty cells last either way', () => {
    expect(rowsOf({ sort: { column: 'Costs', direction: 'asc' } })).toEqual(['May', 'July', 'August', 'June']);
    expect(rowsOf({ sort: { column: 'Sales', direction: 'asc' } })).toEqual(['May', 'August', 'June', 'July']);
    expect(rowsOf({ sort: { column: 'Sales', direction: 'desc' } })).toEqual(['June', 'August', 'May', 'July']);
  });

  it('a lost column is named in missing', () => {
    const lost = toChart(data, view({ y: ['Price', 'Sales'], filters: [{ column: 'Region', op: 'is', value: 'x' }], sort: { column: 'Price', direction: 'asc' } }));
    expect(lost.missing).toEqual(['Price', 'Region']);
    expect(lost.spec?.series.map((s) => s.name)).toEqual(['Sales']);
    expect(lost.table.rows).toHaveLength(4);
  });

  it('is never an empty chart', () => {
    expect(toChart(data, view({ y: ['Price'] }))).toMatchObject({ spec: null, missing: ['Price'] });
    expect(toChart(data, view({ x: 'Day' }))).toMatchObject({ spec: null, missing: ['Day'] });
    expect(toChart(data, view({ y: ['Shop'] })).spec).toBeNull();
    expect(toChart(data, view({ filters: [{ column: 'Month', op: 'is', value: 'Never' }] })).spec).toBeNull();
    expect(toChart({ ...data, rows: [] }, view()).table.rows).toEqual([]);
  });

  it('draws the columns with numbers when none are picked yet, and counts the rows without a column across', () => {
    expect(toChart(data, view({ x: null, y: [] })).spec).toMatchObject({ labels: ['1', '2', '3', '4'], series: [{ name: 'Sales' }, { name: 'Costs' }] });
  });

  it('a scatter takes the pairs that are both numbers', () => {
    const { spec } = toChart(data, view({ as: 'scatter', x: 'Sales', y: ['Costs'] }));
    expect(spec).toMatchObject({ type: 'scatter', labels: [], xLabel: 'Sales', series: [{ name: 'Costs', points: [[10, 4], [30, 1200], [20, 8]] }] });
  });
});

describe('tilesFrom', () => {
  const chart = (json: unknown) => {
    const out = parseChart(JSON.stringify(json));
    if (!out.ok) throw new Error(out.problem);
    return out.spec;
  };
  const checked = <T extends ReturnType<typeof tilesFrom>>(tiles: T): T => {
    for (const t of tiles) {
      expect(boardContentSchema.parse(t.content)).toEqual(t.content);
      expect(boardViewSchema.parse(t.view)).toEqual(t.view);
      if (t.name !== '') expect(boardNameSchema.parse(t.name)).toBe(t.name);
    }
    return tiles;
  };

  it('a chart becomes rows that draw the same chart', () => {
    for (const type of ['line', 'bar', 'area', 'pie']) {
      const spec = chart({ type, title: 'Revenue', x: { label: 'Month' }, labels: ['May', 'June'], series: [{ name: 'Sales', data: [3, null] }, { name: 'Costs', data: [1, 2] }], stacked: true });
      const [tile] = checked(tilesFrom('chart', spec));
      expect(tile).toMatchObject({ name: 'Revenue', content: { columns: ['Month', 'Sales', 'Costs'], rows: [['May', 3, 1], ['June', null, 2]] }, view: { as: type, x: 'Month', y: ['Sales', 'Costs'] } });
      expect(toChart(tile?.content as BoardData, tile?.view as DataView).spec).toEqual({ ...spec, title: '' });
    }
  });

  it('a chart whose axis has no name gets none from being kept', () => {
    const spec = chart({ type: 'bar', title: 'Sales', labels: ['May', 'June'], series: [{ name: 'Sales', data: [3, 4] }] });
    const [tile] = checked(tilesFrom('chart', spec));
    expect(toChart(tile?.content as BoardData, tile?.view as DataView).spec).toMatchObject({ xLabel: '', labels: ['May', 'June'] });
  });

  it('a scatter keeps every point of every series', () => {
    const spec = chart({ type: 'scatter', series: [{ name: 'A', data: [[1, 2], [3, 4]] }, { name: 'B', data: [[1, 9]] }] });
    const [tile] = checked(tilesFrom('chart', spec));
    expect(toChart(tile?.content as BoardData, tile?.view as DataView).spec?.series).toEqual(spec.series);
  });

  it('gives columns names of their own when the chart has none or repeats one', () => {
    const [tile] = checked(tilesFrom('chart', chart({ type: 'bar', labels: ['a'], series: [{ name: 'Sales', data: [1] }, { name: 'Sales', data: [2] }, { name: 'Label', data: [3] }] })));
    expect((tile?.content as BoardData).columns).toEqual(['Label', 'Sales', 'Sales (2)', 'Label (2)']);
    expect(tile?.view).toMatchObject({ x: 'Label', y: ['Sales', 'Sales (2)', 'Label (2)'] });
  });

  it('a dashboard becomes a tile for the numbers, one for each chart and one for the table', () => {
    const out = parseDashboard(JSON.stringify({
      title: 'Shop\u202e now',
      kpis: [{ label: 'Orders', value: '318', change: '+12%' }, { label: 'Returns', value: '' }],
      charts: [{ type: 'bar', title: 'Sales', labels: ['May'], series: [{ name: 'Sales', data: [1] }] }, { type: 'line', labels: ['May'], series: [{ name: 'Costs', data: [2] }] }],
      table: { columns: ['Item', ''], rows: [['Box', '4'], ['Bag', '1,200'], ['Tin', '007']] },
    }));
    if (!out.ok) throw new Error(out.problem);
    const tiles = checked(tilesFrom('dashboard', out.spec));
    expect(tiles.map((t) => [t.name, t.content.kind])).toEqual([['Shop now', 'numbers'], ['Sales', 'data'], ['', 'data'], ['', 'data']]);
    expect(tiles[0]?.content).toEqual({ kind: 'numbers', items: [{ label: 'Orders', value: '318', change: '+12%' }, { label: 'Returns', value: '–' }] });
    expect(tiles[3]).toMatchObject({ content: { columns: ['Item', 'Column 2'], rows: [['Box', 4], ['Bag', '1,200'], ['Tin', '007']] }, view: { as: 'table' } });
  });

  it('a table, a flowchart and a page keep as they are', () => {
    expect(checked(tilesFrom('table', { columns: ['A'], rows: [['1'], ['']] }))).toEqual([
      { name: '', content: { kind: 'data', columns: ['A'], rows: [[1], [null]] }, view: { as: 'table', x: null, y: [], stacked: false, filters: [], sort: null } },
    ]);
    const flow = readMermaid('---\ntitle: Orders\n---\ngraph TD\nA --> B');
    if (!flow.ok) throw new Error(flow.problem);
    expect(checked(tilesFrom('mermaid', flow))).toEqual([{ name: 'Orders', content: flow.diagram, view: {} }]);
    expect(checked(tilesFrom('html', '<p>Hi</p>'))).toEqual([{ name: '', content: { kind: 'page', html: '<p>Hi</p>' }, view: {} }]);
  });

  it('what a tile cannot hold whole gives no tile', () => {
    const many = { name: 'A', values: [], points: Array.from({ length: 1500 }, (_, i): [number, number] => [i, i]) };
    expect(tilesFrom('chart', { type: 'scatter', title: '', xLabel: '', yLabel: '', labels: [], stacked: false, series: [many, { ...many, name: 'B' }] })).toEqual([]);
    expect(tilesFrom('html', 'x'.repeat(300_001))).toEqual([]);
    expect(tilesFrom('table', { columns: ['A'], rows: Array.from({ length: 2001 }, () => ['1']) })).toEqual([]);
    expect(tilesFrom('table', { columns: Array.from({ length: 31 }, (_, i) => String(i)), rows: [] })).toEqual([]);
  });
});
