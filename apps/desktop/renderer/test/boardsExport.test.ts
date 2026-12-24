import { describe, expect, it } from 'vitest';
import { dataToExport, diagramToSvg } from '../src/boards/exportText';
import type { BoardData, DataView, Diagram } from '../src/boards/types';

const diagram: Diagram = {
  kind: 'diagram',
  direction: 'down',
  nodes: [
    { id: 'pay', label: 'Pay <script>alert(1)</script> & "go"', shape: 'decision', group: 'Shop' },
    { id: 'log', label: 'Log', shape: 'store' },
    { id: 'done', label: 'Done', shape: 'circle' },
    { id: 'end', label: 'End', shape: 'round' },
    { id: 'box', label: 'Box', shape: 'box' },
  ],
  links: [
    { from: 'pay', to: 'log', label: 'Yes & no', line: 'dashed', arrow: 'end' },
    { from: 'log', to: 'done', line: 'thick', arrow: 'both' },
    { from: 'done', to: 'end', line: 'solid', arrow: 'none' },
  ],
};

describe('diagramToSvg', () => {
  const parse = (svg: string) => {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    return doc.documentElement;
  };

  it('is a picture on its own, with labels as text only', () => {
    const svg = diagramToSvg(diagram, {});
    const root = parse(svg);
    expect(root.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(root.querySelectorAll('script, foreignObject, image, a, style')).toHaveLength(0);
    const text = [...root.querySelectorAll('text')].map((t) => [...t.querySelectorAll('tspan')].map((s) => s.textContent).join(' ') || t.textContent);
    expect(text).toContain('Yes & no');
    expect(text).toContain('Shop');
    expect(text.join(' ')).toContain('<script>alert(1)</script>');
    expect(svg).not.toMatch(/var\(|https?:\/\/(?!www\.w3\.org)/);
  });

  it('draws each shape, each kind of line and its heads', () => {
    const root = parse(diagramToSvg(diagram, {}));
    expect(root.querySelectorAll('g.box')).toHaveLength(5);
    const links = [...root.querySelectorAll('path.link')];
    expect(links.map((l) => [l.hasAttribute('stroke-dasharray'), l.getAttribute('stroke-width'), l.hasAttribute('marker-start'), l.hasAttribute('marker-end')])).toEqual([
      [true, '1.5', false, true],
      [false, '3', true, true],
      [false, '1.5', false, false],
    ]);
  });

  it('shows every box, also one the person moved past the edge', () => {
    const root = parse(diagramToSvg(diagram, { pay: { x: -500, y: -300 }, log: { x: 0, y: 0 }, done: { x: 0, y: 200 }, end: { x: 0, y: 400 }, box: { x: 900, y: 0 } }));
    const [x = 0, y = 0, w = 0] = (root.getAttribute('viewBox') ?? '').split(' ').map(Number);
    expect(x).toBeLessThanOrEqual(-500);
    expect(y).toBeLessThanOrEqual(-300);
    expect(x + w).toBeGreaterThan(900);
  });
});

describe('dataToExport', () => {
  it('sends the rows the person sees, with numbers as numbers', () => {
    const data: BoardData = { kind: 'data', columns: ['Month', 'Sales'], rows: [['May', 10], ['June', 3], ['July', null], ['August', 12]] };
    const view: DataView = { as: 'bar', x: 'Month', y: ['Sales'], stacked: false, filters: [{ column: 'Sales', op: 'over', value: '5' }], sort: { column: 'Sales', direction: 'desc' } };
    expect(dataToExport(data, view)).toEqual({ columns: ['Month', 'Sales'], rows: [['August', 12], ['May', 10]] });
  });
});
