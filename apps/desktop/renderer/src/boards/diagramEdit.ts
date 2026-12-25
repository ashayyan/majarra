import { layoutDiagram, PLACE_MAX, type Box } from './layout';
import { LINKS_MAX, LINK_LABEL_MAX, NODES_MAX, NODE_LABEL_MAX, oneLine, type Diagram, type DiagramLink, type DiagramNode, type Positions } from './types';

/** What the person may do to a diagram. Each answers a new one, and leaves the rest as it was. */

export const isFull = (diagram: Diagram): boolean => diagram.nodes.length >= NODES_MAX;

/** An id no box has yet. */
export function freshId(diagram: Diagram): string {
  const used = new Set(diagram.nodes.map((n) => n.id));
  let n = diagram.nodes.length + 1;
  while (used.has(`b${String(n)}`)) n++;
  return `b${String(n)}`;
}

/** Where every box is now: once this is saved, a later update moves none of them. */
export const placesOf = (boxes: ReadonlyMap<string, Box>): Record<string, { x: number; y: number }> =>
  Object.fromEntries([...boxes].map(([id, b]) => [id, { x: inRange(b.x), y: inRange(b.y) }]));
const inRange = (v: number): number => Math.max(-PLACE_MAX, Math.min(PLACE_MAX, Math.round(v)));

/** A new box and where it goes: at a point, or in the free space beside a box, or under all of them. */
export function withBox(
  diagram: Diagram,
  boxes: ReadonlyMap<string, Box>,
  node: DiagramNode,
  { by, at, link }: { by?: string | undefined; at?: { x: number; y: number } | undefined; link?: DiagramLink | undefined },
): { diagram: Diagram; at: Positions } {
  const next: Diagram = { ...diagram, nodes: [...diagram.nodes, node], links: link ? [...diagram.links, link] : diagram.links };
  const places = placesOf(boxes);
  // A link that is only there to be laid out by puts the box beside the one it follows.
  const beside = by === undefined ? next : { ...next, links: [...next.links, { from: by, to: node.id, line: 'solid', arrow: 'end' } as const] };
  const box = layoutDiagram(beside, places).boxes.get(node.id);
  if (!box) return { diagram: next, at: places };
  const spot = at ? { x: at.x - box.w / 2, y: at.y - box.h / 2 } : box;
  return { diagram: next, at: { ...places, [node.id]: { x: Math.round(spot.x), y: Math.round(spot.y) } } };
}

/** The box, renamed as it is typed: on one line, as long as main takes it. */
export const named = (diagram: Diagram, id: string, label: string): Diagram => changed(diagram, [id], { label: oneLine(label, NODE_LABEL_MAX) });

export const changed = (diagram: Diagram, ids: readonly string[], part: Partial<DiagramNode>): Diagram => ({
  ...diagram,
  nodes: diagram.nodes.map((n) => (ids.includes(n.id) ? { ...n, ...part } : n)),
});

export function linkNamed(diagram: Diagram, at: number, text: string): Diagram {
  const label = oneLine(text, LINK_LABEL_MAX);
  return linkChanged(diagram, at, (link) => {
    const next = { ...link, label };
    if (label === '') delete (next as DiagramLink).label;
    return next;
  });
}

export const linkChanged = (diagram: Diagram, at: number, change: (link: DiagramLink) => DiagramLink): Diagram => ({
  ...diagram,
  links: diagram.links.map((l, i) => (i === at ? change(l) : l)),
});

export const without = (diagram: Diagram, ids: ReadonlySet<string>): Diagram => ({
  ...diagram,
  nodes: diagram.nodes.filter((n) => !ids.has(n.id)),
  links: diagram.links.filter((l) => !ids.has(l.from) && !ids.has(l.to)),
});

export const withoutLink = (diagram: Diagram, at: number): Diagram => ({ ...diagram, links: diagram.links.filter((_, i) => i !== at) });

/** Two boxes joined; null when they are already, or when no more links fit. */
export function connected(diagram: Diagram, from: string, to: string): Diagram | null {
  if (diagram.links.length >= LINKS_MAX || diagram.links.some((l) => l.from === from && l.to === to)) return null;
  return { ...diagram, links: [...diagram.links, { from, to, line: 'solid', arrow: 'end' }] };
}

/** How close, in pixels on the screen, an edge or a middle comes before it lines up. */
const SNAP = 6;

export interface Guide {
  /** The way the line runs. */
  along: 'x' | 'y';
  at: number;
  from: number;
  to: number;
}

/** A moved box lines up with the nearest edge or middle of another; `by` is what to add to its move. */
export function lineUp(moved: Box, others: readonly Box[], zoom: number): { by: { x: number; y: number }; guides: Guide[] } {
  const reach = SNAP / zoom;
  const guides: Guide[] = [];
  const by = { x: 0, y: 0 };
  for (const axis of ['x', 'y'] as const) {
    const [size, cross, crossSize] = axis === 'x' ? (['w', 'y', 'h'] as const) : (['h', 'x', 'w'] as const);
    const marks = (b: Box) => [b[axis] + b[size] / 2, b[axis], b[axis] + b[size]];
    let best: { off: number; at: number; other: Box } | null = null;
    for (const other of others) {
      const theirs = marks(other);
      marks(moved).forEach((mine, i) => {
        // A middle to a middle, an edge to an edge: anything else lines up by chance.
        for (const their of i === 0 ? theirs.slice(0, 1) : theirs.slice(1)) {
          const off = their - mine;
          if (Math.abs(off) <= reach && (!best || Math.abs(off) < Math.abs(best.off))) best = { off, at: their, other };
        }
      });
    }
    // The compiler does not see that the callback above sets it.
    const found = best as { off: number; at: number; other: Box } | null;
    if (!found) continue;
    by[axis] = found.off;
    const ends = [moved[cross], moved[cross] + moved[crossSize], found.other[cross], found.other[cross] + found.other[crossSize]];
    guides.push({ along: axis === 'x' ? 'y' : 'x', at: found.at, from: Math.min(...ends), to: Math.max(...ends) });
  }
  return { by, guides };
}

/** The diagram as rows of text: each box, its group, and the boxes its links go to. */
export function asRows(diagram: Diagram): string[][] {
  const label = new Map(diagram.nodes.map((n) => [n.id, n.label]));
  return diagram.nodes.map((n) => [
    n.label,
    n.group ?? '',
    diagram.links
      .filter((l) => l.from === n.id)
      .map((l) => `${label.get(l.to) ?? ''}${l.label === undefined ? '' : ` (${l.label})`}`)
      .join(', '),
  ]);
}
