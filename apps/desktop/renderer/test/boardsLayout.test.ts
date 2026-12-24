import { describe, expect, it } from 'vitest';
import { layoutDiagram, linkLines, nearestBox, type Box, type DiagramLayout } from '../src/boards/layout';
import { readMermaid } from '../src/boards/mermaid';
import type { Diagram, DiagramNode, Positions } from '../src/boards/types';

const diagram = (text: string): Diagram => {
  const out = readMermaid(text);
  if (!out.ok) throw new Error(out.problem);
  return out.diagram;
};
const boxOf = (layout: DiagramLayout, id: string): Box => {
  const box = layout.boxes.get(id);
  if (!box) throw new Error(`no box ${id}`);
  return box;
};
const positions = (layout: DiagramLayout): Positions => Object.fromEntries([...layout.boxes].map(([id, b]) => [id, { x: b.x, y: b.y }]));
const overlaps = (layout: DiagramLayout): string[] => {
  const boxes = [...layout.boxes];
  return boxes.flatMap(([a, p], i) => boxes.slice(i + 1).flatMap(([b, q]) => (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h ? [`${a} ${b}`] : [])));
};
const inside = (layout: DiagramLayout): boolean =>
  [...layout.boxes.values()].every((b) => b.x >= layout.x && b.y >= layout.y && b.x + b.w <= layout.x + layout.width && b.y + b.h <= layout.y + layout.height);

/** 200 boxes in a loop, with links across it. */
const LOOP: Diagram = {
  kind: 'diagram',
  direction: 'down',
  nodes: Array.from({ length: 200 }, (_, i): DiagramNode => ({ id: `n${String(i)}`, label: `Step ${String(i)} ${'word '.repeat(i % 12)}`, shape: (['box', 'round', 'decision', 'circle', 'store'] as const)[i % 5] ?? 'box' })),
  links: Array.from({ length: 400 }, (_, i) => ({ from: `n${String(i % 200)}`, to: `n${String(i < 200 ? (i + 1) % 200 : (i * 7) % 200)}`, line: 'solid', arrow: 'end' })),
};

describe('layoutDiagram', () => {
  it('goes the way the diagram says, one rank after the other', () => {
    const down = layoutDiagram(diagram('graph TD\nA --> B --> C\nA --> C'), {});
    expect(boxOf(down, 'A').y + boxOf(down, 'A').h).toBeLessThan(boxOf(down, 'B').y);
    expect(boxOf(down, 'B').y + boxOf(down, 'B').h).toBeLessThan(boxOf(down, 'C').y);
    const right = layoutDiagram(diagram('graph LR\nA --> B'), {});
    expect(boxOf(right, 'A').x + boxOf(right, 'A').w).toBeLessThan(boxOf(right, 'B').x);
    expect(boxOf(right, 'A').y).toBe(boxOf(right, 'B').y);
  });

  it('puts boxes of a rank in the order of what they link to, so links do not cross for nothing', () => {
    const layout = layoutDiagram(diagram('graph TD\nA & B & C\nX & Y & Z\nA --> Z\nB --> Y\nC --> X'), {});
    const order = (...ids: string[]) => [...ids].sort((a, b) => boxOf(layout, a).x - boxOf(layout, b).x);
    expect(order('X', 'Y', 'Z')).toEqual(['Z', 'Y', 'X']);
  });

  it('a loop and 200 boxes lay out in under 50 ms with no overlap', () => {
    layoutDiagram(LOOP, {});
    const times = Array.from({ length: 5 }, () => {
      const start = performance.now();
      layoutDiagram(LOOP, {});
      return performance.now() - start;
    });
    expect(Math.min(...times)).toBeLessThan(50);
    const layout = layoutDiagram(LOOP, {});
    expect(layout.boxes.size).toBe(200);
    expect(overlaps(layout)).toEqual([]);
    expect(inside(layout)).toBe(true);
  });

  it('gives the same picture for the same diagram, in whole numbers main can save', () => {
    for (const d of [LOOP, { ...LOOP, links: [] }, { ...LOOP, direction: 'right' as const, links: LOOP.links.slice(0, 199) }]) {
      const layout = layoutDiagram(d, {});
      expect(layoutDiagram(d, {})).toEqual(layout);
      expect(overlaps(layout)).toEqual([]);
      for (const { x, y } of layout.boxes.values()) {
        expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true);
        expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThanOrEqual(20_000);
      }
    }
  });

  it('a new box leaves every saved position alone, and stands beside a box it links to', () => {
    const before = diagram('graph TD\nA --> B --> C\nA --> D');
    const at = { ...positions(layoutDiagram(before, {})), B: { x: -300, y: 900 } };
    const after = layoutDiagram(diagram('graph TD\nA --> B --> C\nA --> D\nB --> E\nE --> F'), at);
    for (const [id, p] of Object.entries(at)) expect(boxOf(after, id)).toMatchObject(p);
    expect(overlaps(after)).toEqual([]);
    expect(inside(after)).toBe(true);
    const [b, e, f] = [boxOf(after, 'B'), boxOf(after, 'E'), boxOf(after, 'F')];
    expect(Math.hypot(e.x - b.x, e.y - b.y)).toBeLessThan(300);
    expect(e.y).toBeGreaterThan(b.y);
    expect(Math.hypot(f.x - e.x, f.y - e.y)).toBeLessThan(300);
  });

  it('finds room for a new box where the space beside is taken, and for one with no links', () => {
    const at = { A: { x: 0, y: 0 }, B: { x: 0, y: 110 }, C: { x: 140, y: 110 }, D: { x: -140, y: 110 } };
    const layout = layoutDiagram(diagram('graph TD\nA --> B & C & D & E\nF'), at);
    expect(overlaps(layout)).toEqual([]);
    expect(boxOf(layout, 'A')).toMatchObject(at.A);
    expect(boxOf(layout, 'F').y).toBeGreaterThan(boxOf(layout, 'B').y);
  });

  it('places 199 new boxes around one saved box without a wait', () => {
    const start = performance.now();
    const layout = layoutDiagram({ ...LOOP, links: LOOP.nodes.slice(1).map((n) => ({ from: 'n0', to: n.id, line: 'solid', arrow: 'end' })) }, { n0: { x: 19_900, y: 0 } });
    expect(performance.now() - start).toBeLessThan(1000);
    expect(overlaps(layout)).toEqual([]);
    expect(Math.max(...[...layout.boxes.values()].map((b) => b.x))).toBeLessThanOrEqual(20_000);
  });

  it('wraps a long label, breaks a long word, and makes room for the group', () => {
    const layout = layoutDiagram(diagram(`graph TD\nA["Check the credentials of the person before the order goes out"]\nB[${'x'.repeat(100)}]\nC\nsubgraph Shop\nD[C]\nend`), {});
    const a = boxOf(layout, 'A');
    expect(a.lines.length).toBeGreaterThan(1);
    expect(a.lines.join(' ')).toBe('Check the credentials of the person before the order goes out');
    expect(boxOf(layout, 'B').lines.join('')).toBe('x'.repeat(100));
    expect(Math.max(...[a, boxOf(layout, 'B')].map((b) => b.w))).toBeLessThan(320);
    expect(boxOf(layout, 'D').h).toBeGreaterThan(boxOf(layout, 'C').h);
  });

  it('reads ids that are also names on every object as plain ids', () => {
    const layout = layoutDiagram(diagram('graph TD\nconstructor --> toString'), {});
    expect([...layout.boxes.keys()]).toEqual(['constructor', 'toString']);
    expect(overlaps(layout)).toEqual([]);
  });

  it('an empty diagram has no size', () => {
    expect(layoutDiagram({ kind: 'diagram', direction: 'down', nodes: [], links: [] }, {})).toEqual({ boxes: new Map(), x: 0, y: 0, width: 0, height: 0 });
  });
});

describe('nearestBox', () => {
  const box = (x: number, y: number): Box => ({ x, y, w: 100, h: 40, lines: [] });
  const boxes = new Map([['a', box(0, 0)], ['b', box(200, 10)], ['c', box(400, 0)], ['d', box(0, 100)], ['e', box(210, 400)]]);

  it('goes to the box that way, the nearest first', () => {
    expect(nearestBox(boxes, 'a', 'ArrowRight')).toBe('b');
    expect(nearestBox(boxes, 'b', 'ArrowRight')).toBe('c');
    expect(nearestBox(boxes, 'c', 'ArrowLeft')).toBe('b');
    expect(nearestBox(boxes, 'a', 'ArrowDown')).toBe('d');
    expect(nearestBox(boxes, 'b', 'ArrowDown')).toBe('e');
    expect(nearestBox(boxes, 'd', 'ArrowUp')).toBe('a');
  });

  it('stays where nothing is that way', () => {
    expect(nearestBox(boxes, 'a', 'ArrowLeft')).toBeNull();
    expect(nearestBox(boxes, 'e', 'ArrowDown')).toBeNull();
    expect(nearestBox(boxes, 'gone', 'ArrowDown')).toBeNull();
  });
});

describe('linkLines', () => {
  it('runs from edge to edge, with the label in the middle', () => {
    const d = diagram('graph TD\nA -->|Yes| B');
    const layout = layoutDiagram(d, { A: { x: 0, y: 0 }, B: { x: 0, y: 200 } });
    const [line] = linkLines(d, layout.boxes);
    const a = boxOf(layout, 'A');
    const mid = a.x + a.w / 2;
    expect(line).toMatchObject({ link: d.links[0], d: `M${String(mid)} ${String(a.h)} L${String(mid)} 200`, x: mid, y: (a.h + 200) / 2 });
  });

  it('keeps two links between the same boxes apart, and draws a link to the same box as a loop', () => {
    const d = diagram('graph TD\nA --> B\nB --> A\nA --> A');
    const lines = linkLines(d, layoutDiagram(d, {}).boxes);
    expect(new Set(lines.map((l) => l.d)).size).toBe(3);
    expect(lines[0]?.x).not.toBe(lines[1]?.x);
    expect(lines[2]?.d).toContain('C');
  });
});
