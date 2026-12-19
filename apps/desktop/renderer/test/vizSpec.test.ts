import { describe, expect, it } from 'vitest';
import { niceTicks, parseChart, parseDashboard, SERIES_MAX } from '../src/viz/spec';

describe('chart specs from a bot', () => {
  it('reads a line chart with labels, axes and series', () => {
    const out = parseChart(JSON.stringify({ type: 'line', title: 'Sales', x: { label: 'Month' }, y: { label: 'SAR' }, labels: ['Jan', 'Feb'], series: [{ name: 'A', data: [1, '2'] }] }));
    expect(out).toEqual({
      ok: true,
      spec: { type: 'line', title: 'Sales', xLabel: 'Month', yLabel: 'SAR', labels: ['Jan', 'Feb'], series: [{ name: 'A', values: [1, 2], points: [] }], stacked: false },
    });
  });

  it('gives a plain reason for a spec that does not read, never throws', () => {
    expect(parseChart('{not json')).toEqual({ ok: false, problem: 'json' });
    expect(parseChart('[1,2]')).toEqual({ ok: false, problem: 'shape' });
    expect(parseChart('{"type":"radar","series":[]}')).toEqual({ ok: false, problem: 'type' });
    expect(parseChart('{"type":"bar"}')).toEqual({ ok: false, problem: 'series' });
    expect(parseChart('{"type":"bar","series":[{"data":["x",null]}]}')).toEqual({ ok: false, problem: 'empty' });
    expect(parseChart('x'.repeat(300_000))).toEqual({ ok: false, problem: 'too_large' });
  });

  it('reads scatter pairs, keeps gaps as null and cuts series to the limit', () => {
    const scatter = parseChart('{"type":"scatter","series":[{"name":"p","data":[[1,2],{"x":3,"y":4},["a",1]]}]}');
    expect(scatter.ok && scatter.spec.series[0]?.points).toEqual([
      [1, 2],
      [3, 4],
    ]);
    const gaps = parseChart('{"type":"line","series":[{"data":[1,null,3]}]}');
    expect(gaps.ok && gaps.spec.series[0]?.values).toEqual([1, null, 3]);
    expect(gaps.ok && gaps.spec.labels).toEqual(['1', '2', '3']);
    const many = parseChart(JSON.stringify({ type: 'bar', series: Array.from({ length: 30 }, (_, i) => ({ name: `s${i}`, data: [i] })) }));
    expect(many.ok && many.spec.series).toHaveLength(SERIES_MAX);
    const plain = parseChart('{"type":"pie","data":[3,4],"labels":["a","b"]}');
    expect(plain.ok && plain.spec.series[0]?.values).toEqual([3, 4]);
  });

  it('reads a dashboard of KPIs, charts and a table, skipping charts that do not read', () => {
    const out = parseDashboard(
      JSON.stringify({
        title: 'Week',
        kpis: [{ label: 'Users', value: '1.2K', change: '+4%' }, { value: 'no label' }],
        charts: [{ type: 'bar', series: [{ data: [1] }] }, { type: 'nope' }],
        table: { columns: ['a', 'b'], rows: [['1', 2], ['3']] },
      }),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.spec.kpis).toEqual([{ label: 'Users', value: '1.2K', change: '+4%' }]);
    expect(out.spec.charts).toHaveLength(1);
    expect(out.spec.table).toEqual({ columns: ['a', 'b'], rows: [['1', '2'], ['3', '']] });
    expect(parseDashboard('{}')).toEqual({ ok: false, problem: 'empty' });
  });

  it('makes round axis ticks that cover the range', () => {
    expect(niceTicks(0, 97)).toEqual([0, 20, 40, 60, 80, 100]);
    const flat = niceTicks(5, 5);
    expect(flat[0]).toBeLessThanOrEqual(5);
    expect(flat.at(-1)).toBeGreaterThanOrEqual(5);
  });
});
