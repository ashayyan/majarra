import type { Diagram, DiagramLink, DiagramNode, Positions } from './types';

/** One box as it is drawn: its place, its size, and its label cut into lines. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
}
/** The boxes, and the rectangle that holds them all. */
export interface DiagramLayout {
  boxes: Map<string, Box>;
  x: number;
  y: number;
  width: number;
  height: number;
}
type Point = { x: number; y: number };
type Size = { w: number; h: number };

/** Sizes a label is measured with; the drawing uses the same ones. */
export const LINE_HEIGHT = 20;
export const GROUP_HEIGHT = 18;
const CHAR_WIDTH = 7.5;
const LINE_CHARS = 26;
const BOX_MIN_WIDTH = 72;
const PAD_X = 32;
const PAD_Y = 22;

const BOX_GAP = 40;
const RANK_GAP = { down: 64, right: 96 } as const;
/** A rank wider than this goes on in the next row, and a longer picture goes on beside itself. */
const ROW_MAX = 2400;
const BAND_MAX = 8000;
/** The farthest place main saves a box at. */
export const PLACE_MAX = 20_000;
const SEARCH_STEP = 32;
const SWEEPS = 4;

/** How wide text is, in letters. Wide scripts and emoji count twice. */
const lengthOf = (text: string): number => [...text].reduce((n, ch) => n + ((ch.codePointAt(0) ?? 0) >= 0x1100 ? 2 : 1), 0);

function wrap(label: string): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of label.split(' ')) {
    if (line !== '' && lengthOf(line) + 1 + lengthOf(word) <= LINE_CHARS) {
      line += ` ${word}`;
      continue;
    }
    if (line !== '') lines.push(line);
    line = '';
    for (const ch of word) {
      if (lengthOf(line) + lengthOf(ch) > LINE_CHARS) {
        lines.push(line);
        line = '';
      }
      line += ch;
    }
  }
  return [...lines, line];
}

const even = (n: number): number => Math.ceil(n / 2) * 2;

function measure(node: DiagramNode): Box {
  const lines = wrap(node.label);
  const letters = Math.max(...lines.map(lengthOf), Math.min(LINE_CHARS, lengthOf(node.group ?? '')));
  let w = Math.max(BOX_MIN_WIDTH, letters * CHAR_WIDTH + PAD_X);
  let h = lines.length * LINE_HEIGHT + PAD_Y + (node.group === undefined ? 0 : GROUP_HEIGHT);
  if (node.shape === 'decision') {
    w *= 1.4;
    h *= 1.6;
  } else if (node.shape === 'circle') w = h = Math.hypot(w - PAD_X / 2, h);
  else if (node.shape === 'store') h += 16;
  return { x: 0, y: 0, w: even(w), h: even(h), lines };
}

const average = (values: readonly number[]): number | null => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length);

/** The links by index, without the ones that close a loop: what is left has a first and a last box. */
function withoutLoops(count: number, out: readonly (readonly number[])[], roots: readonly number[]): number[][] {
  const state = new Uint8Array(count);
  const kept: number[][] = Array.from({ length: count }, () => []);
  for (const root of roots) {
    if (state[root] !== 0) continue;
    const path: { node: number; next: number }[] = [{ node: root, next: 0 }];
    state[root] = 1;
    for (let top = path.at(-1); top; top = path.at(-1)) {
      const to = out[top.node]?.[top.next++];
      if (to === undefined) {
        state[top.node] = 2;
        path.pop();
      } else if (state[to] !== 1) {
        kept[top.node]?.push(to);
        if (state[to] === 0) {
          state[to] = 1;
          path.push({ node: to, next: 0 });
        }
      }
    }
  }
  return kept;
}

/**
 * The picture for a diagram nobody has moved: each box one rank after the longest way to it, a rank
 * ordered by the average of its neighbours, with fixed gaps. The same diagram gives the same one.
 */
function ranked(diagram: Diagram, sizes: readonly Size[]): Point[] {
  const count = diagram.nodes.length;
  const index = new Map(diagram.nodes.map((n, i) => [n.id, i]));
  const out: number[][] = Array.from({ length: count }, () => []);
  const into: number[][] = Array.from({ length: count }, () => []);
  for (const link of diagram.links) {
    const from = index.get(link.from);
    const to = index.get(link.to);
    if (from === undefined || to === undefined || from === to || out[from]?.includes(to)) continue;
    out[from]?.push(to);
    into[to]?.push(from);
  }
  const all = diagram.nodes.map((_, i) => i);
  const roots = [...all.filter((i) => into[i]?.length === 0), ...all];
  const forward = withoutLoops(count, out, roots);

  const waiting = all.map(() => 0);
  for (const targets of forward) for (const to of targets) waiting[to] = (waiting[to] ?? 0) + 1;
  const rank = all.map(() => 0);
  const queue = all.filter((i) => waiting[i] === 0);
  for (const node of queue) {
    for (const to of forward[node] ?? []) {
      rank[to] = Math.max(rank[to] ?? 0, (rank[node] ?? 0) + 1);
      waiting[to] = (waiting[to] ?? 0) - 1;
      if (waiting[to] === 0) queue.push(to);
    }
  }

  const ranks: number[][] = [];
  for (const i of all) (ranks[rank[i] ?? 0] ??= []).push(i);
  const seat = all.map(() => 0);
  const sit = (row: readonly number[]) => row.forEach((node, i) => (seat[node] = i - (row.length - 1) / 2));
  ranks.forEach(sit);
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const down = sweep % 2 === 0;
    for (const row of down ? ranks : [...ranks].reverse()) {
      const wish = new Map(row.map((node) => {
        const near = [...(into[node] ?? []), ...(out[node] ?? [])].filter((n) => (down ? (rank[n] ?? 0) < (rank[node] ?? 0) : (rank[n] ?? 0) > (rank[node] ?? 0)));
        return [node, average(near.map((n) => seat[n] ?? 0)) ?? seat[node] ?? 0];
      }));
      row.sort((a, b) => (wish.get(a) ?? 0) - (wish.get(b) ?? 0));
      sit(row);
    }
  }

  // Along: the way the diagram runs. Across: the other one.
  const right = diagram.direction === 'right';
  const along = (i: number): number => (right ? sizes[i]?.w : sizes[i]?.h) ?? 0;
  const across = (i: number): number => (right ? sizes[i]?.h : sizes[i]?.w) ?? 0;
  const rows = ranks.flatMap((row) => {
    const split: number[][] = [[]];
    let width = 0;
    for (const node of row) {
      width += across(node) + BOX_GAP;
      if (width > ROW_MAX && split.at(-1)?.length !== 0) {
        split.push([]);
        width = across(node) + BOX_GAP;
      }
      split.at(-1)?.push(node);
    }
    return split;
  });

  const centre = all.map(() => 0);
  const spread = (row: readonly number[], near: (node: number) => readonly number[]) => {
    const wish = row.map((node) => average(near(node).map((n) => centre[n] ?? 0)));
    let end = -Infinity;
    const starts = row.map((node, i) => {
      const half = across(node) / 2;
      const at = Math.max(end === -Infinity ? (wish[i] ?? 0) - half : end + BOX_GAP, (wish[i] ?? -Infinity) - half);
      end = at + across(node);
      return at;
    });
    const off = average(row.flatMap((node, i) => (wish[i] == null ? [] : [wish[i] - ((starts[i] ?? 0) + across(node) / 2)]))) ?? -((starts[0] ?? 0) + end) / 2;
    row.forEach((node, i) => (centre[node] = (starts[i] ?? 0) + off + across(node) / 2));
  };
  const before = (node: number) => (into[node] ?? []).filter((n) => (rank[n] ?? 0) < (rank[node] ?? 0));
  const later = (node: number) => (out[node] ?? []).filter((n) => (rank[n] ?? 0) > (rank[node] ?? 0));
  rows.forEach((row) => spread(row, before));
  [...rows].reverse().forEach((row) => spread(row, later));
  rows.forEach((row) => spread(row, before));

  const points: Point[] = [];
  let start = 0;
  let band: number[] = [];
  let bandAt = 0;
  const closeBand = () => {
    const from = Math.min(...band.map((n) => (centre[n] ?? 0) - across(n) / 2));
    const to = Math.max(...band.map((n) => (centre[n] ?? 0) + across(n) / 2));
    for (const node of band) {
      const a = points[node];
      const c = Math.round((centre[node] ?? 0) - across(node) / 2 - from + bandAt);
      if (a) points[node] = right ? { x: a.x, y: c } : { x: c, y: a.y };
    }
    bandAt += Math.ceil(to - from) + 2 * BOX_GAP;
    band = [];
    start = 0;
  };
  for (const row of rows) {
    const depth = Math.max(...row.map(along));
    if (start > 0 && start + depth > BAND_MAX) closeBand();
    for (const node of row) {
      const a = Math.round(start + (depth - along(node)) / 2);
      points[node] = right ? { x: a, y: 0 } : { x: 0, y: a };
    }
    band.push(...row);
    start += depth + RANK_GAP[diagram.direction];
  }
  closeBand();
  return points;
}

/** The free place nearest to `start`, looked for in growing squares around it. */
function freePlace(start: Point, size: Size, taken: readonly Box[]): Point {
  const inRange = (v: number): number => Math.min(PLACE_MAX, Math.max(-PLACE_MAX, Math.round(v)));
  const at = { x: inRange(start.x), y: inRange(start.y) };
  // Two places side by side are mostly under the same box, so the last one in the way is asked first.
  let inTheWay: Box | undefined;
  const free = (x: number, y: number): boolean => {
    if (Math.abs(x) > PLACE_MAX || Math.abs(y) > PLACE_MAX) return false;
    const covers = (b: Box): boolean => x < b.x + b.w + BOX_GAP / 2 && b.x < x + size.w + BOX_GAP / 2 && y < b.y + b.h + BOX_GAP / 2 && b.y < y + size.h + BOX_GAP / 2;
    if (inTheWay && covers(inTheWay)) return false;
    inTheWay = taken.find(covers);
    return inTheWay === undefined;
  };
  for (let ring = 0; ; ring++) {
    let best: Point | null = null;
    let bestAway = Infinity;
    const look = (dx: number, dy: number) => {
      const away = Math.hypot(dx, dy);
      if (away < bestAway && free(at.x + dx * SEARCH_STEP, at.y + dy * SEARCH_STEP)) {
        best = { x: at.x + dx * SEARCH_STEP, y: at.y + dy * SEARCH_STEP };
        bestAway = away;
      }
    };
    for (let i = -ring; i <= ring; i++) {
      look(i, ring);
      look(i, -ring);
      look(ring, i);
      look(-ring, i);
    }
    if (best) return best;
  }
}

/** Puts the boxes nobody has placed yet beside one they link to, without moving any other. */
function placeNew(diagram: Diagram, boxes: ReadonlyMap<string, Box>, placed: Set<string>): void {
  const gap = RANK_GAP[diagram.direction];
  const right = diagram.direction === 'right';
  const taken = [...placed].flatMap((id) => boxes.get(id) ?? []);
  const below = { x: Math.min(...taken.map((b) => b.x)), y: Math.max(...taken.map((b) => b.y + b.h)) + gap };
  const waiting = diagram.nodes.map((n) => n.id).filter((id) => !placed.has(id));
  const put = (id: string, start: (box: Box) => Point) => {
    const box = boxes.get(id);
    if (!box) return;
    Object.assign(box, freePlace(start(box), box, taken));
    taken.push(box);
    placed.add(id);
  };
  while (waiting.length > 0) {
    const link = diagram.links.find((l) => placed.has(l.from) !== placed.has(l.to));
    if (!link) {
      put(waiting[0] as string, () => below);
    } else {
      const after = placed.has(link.from);
      const id = after ? link.to : link.from;
      const by = boxes.get(after ? link.from : link.to) as Box;
      put(id, (box) =>
        right
          ? { x: after ? by.x + by.w + gap : by.x - gap - box.w, y: by.y + (by.h - box.h) / 2 }
          : { x: by.x + (by.w - box.w) / 2, y: after ? by.y + by.h + gap : by.y - gap - box.h },
      );
    }
    waiting.splice(0, waiting.length, ...waiting.filter((id) => !placed.has(id)));
  }
}

/** Where every box goes. One with a saved position keeps it. */
export function layoutDiagram(diagram: Diagram, at: Positions): DiagramLayout {
  const boxes = new Map(diagram.nodes.map((n) => [n.id, measure(n)]));
  if (boxes.size === 0) return { boxes, x: 0, y: 0, width: 0, height: 0 };
  const placed = new Set<string>();
  for (const [id, box] of boxes) {
    const saved = Object.hasOwn(at, id) ? at[id] : undefined;
    if (!saved) continue;
    box.x = saved.x;
    box.y = saved.y;
    placed.add(id);
  }
  if (placed.size === 0) {
    const points = ranked(diagram, [...boxes.values()]);
    [...boxes.values()].forEach((box, i) => Object.assign(box, points[i]));
  } else placeNew(diagram, boxes, placed);
  const all = [...boxes.values()];
  const x = Math.min(...all.map((b) => b.x));
  const y = Math.min(...all.map((b) => b.y));
  return { boxes, x, y, width: Math.max(...all.map((b) => b.x + b.w)) - x, height: Math.max(...all.map((b) => b.y + b.h)) - y };
}

const centreOf = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** The box an arrow key goes to: the nearest one that way, with the ones straight ahead first. */
export function nearestBox(boxes: ReadonlyMap<string, Box>, from: string, key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'): string | null {
  const start = boxes.get(from);
  if (!start) return null;
  const at = centreOf(start);
  let best: string | null = null;
  let bestAway = Infinity;
  for (const [id, box] of boxes) {
    const to = centreOf(box);
    const [dx, dy] = [to.x - at.x, to.y - at.y];
    const ahead = { ArrowUp: -dy, ArrowDown: dy, ArrowLeft: -dx, ArrowRight: dx }[key];
    const aside = Math.abs(key === 'ArrowUp' || key === 'ArrowDown' ? dx : dy);
    const away = ahead + 2 * aside;
    if (id !== from && ahead > 0 && away < bestAway) {
      best = id;
      bestAway = away;
    }
  }
  return best;
}

/** A link as an SVG path, and where its label goes. */
export interface LinkLine {
  link: DiagramLink;
  d: string;
  x: number;
  y: number;
}

/** Links between the same two boxes stand this far apart. */
const LINK_GAP = 24;
const LOOP_REACH = 40;
const tenth = (v: number): number => Math.round(v * 10) / 10;

function holds(box: Box, shape: DiagramNode['shape'], p: Point): boolean {
  const c = centreOf(box);
  const dx = Math.abs(p.x - c.x) / (box.w / 2);
  const dy = Math.abs(p.y - c.y) / (box.h / 2);
  if (shape === 'decision') return dx + dy <= 1;
  if (shape === 'circle') return Math.hypot(dx, dy) <= 1;
  return dx <= 1 && dy <= 1;
}

/** Where the line from a point in the box to one outside it crosses the box's edge. */
function edge(box: Box, shape: DiagramNode['shape'], inside: Point, outside: Point): Point {
  let [near, far] = [0, 1];
  for (let i = 0; i < 24; i++) {
    const mid = (near + far) / 2;
    if (holds(box, shape, { x: inside.x + (outside.x - inside.x) * mid, y: inside.y + (outside.y - inside.y) * mid })) near = mid;
    else far = mid;
  }
  return { x: tenth(inside.x + (outside.x - inside.x) * near), y: tenth(inside.y + (outside.y - inside.y) * near) };
}

export function linkLines(diagram: Diagram, boxes: ReadonlyMap<string, Box>): LinkLine[] {
  const shapes = new Map(diagram.nodes.map((n) => [n.id, n.shape]));
  const pair = (l: DiagramLink): string => [l.from, l.to].sort().join(' ');
  const together = new Map<string, number>();
  for (const l of diagram.links) together.set(pair(l), (together.get(pair(l)) ?? 0) + 1);
  const drawn = new Map<string, number>();
  return diagram.links.flatMap((link) => {
    const a = boxes.get(link.from);
    const b = boxes.get(link.to);
    if (!a || !b) return [];
    const nth = drawn.get(pair(link)) ?? 0;
    drawn.set(pair(link), nth + 1);
    const [shapeA, shapeB] = [shapes.get(link.from) ?? 'box', shapes.get(link.to) ?? 'box'];
    if (a === b) {
      const c = centreOf(a);
      const reach = a.x + a.w + LOOP_REACH + nth * LINK_GAP;
      const [from, to] = [c.y - a.h / 5, c.y + a.h / 5].map((y) => edge(a, shapeA, { x: c.x, y }, { x: a.x + a.w + 1, y })) as [Point, Point];
      return [{ link, d: `M${String(from.x)} ${String(from.y)} C${String(reach)} ${String(from.y)} ${String(reach)} ${String(to.y)} ${String(to.x)} ${String(to.y)}`, x: tenth((from.x + 3 * reach) / 4), y: c.y }];
    }
    const [ca, cb] = [centreOf(a), centreOf(b)];
    const length = Math.hypot(cb.x - ca.x, cb.y - ca.y) || 1;
    // The same side for both ways round, so a link back does not cover the one there.
    const side = link.from < link.to ? 1 : -1;
    const room = Math.min(a.w, a.h, b.w, b.h) / 2 - 4;
    const off = Math.max(-room, Math.min(room, (nth - ((together.get(pair(link)) ?? 1) - 1) / 2) * LINK_GAP)) * side;
    const [ox, oy] = [(-(cb.y - ca.y) / length) * off, ((cb.x - ca.x) / length) * off];
    const [pa, pb] = [{ x: ca.x + ox, y: ca.y + oy }, { x: cb.x + ox, y: cb.y + oy }];
    const [from, to] = [edge(a, shapeA, pa, pb), edge(b, shapeB, pb, pa)];
    return [{ link, d: `M${String(from.x)} ${String(from.y)} L${String(to.x)} ${String(to.y)}`, x: tenth((from.x + to.x) / 2), y: tenth((from.y + to.y) / 2) }];
  });
}

/** How far a store's lid bends. */
const LID = 8;

/** The outline of a box as an SVG path. */
export function shapePath(shape: DiagramNode['shape'], { x, y, w, h }: Pick<Box, 'x' | 'y' | 'w' | 'h'>): string {
  const [cx, cy, right, foot] = [x + w / 2, y + h / 2, x + w, y + h];
  switch (shape) {
    case 'decision':
      return `M${String(cx)} ${String(y)} L${String(right)} ${String(cy)} L${String(cx)} ${String(foot)} L${String(x)} ${String(cy)} Z`;
    case 'circle': {
      const half = (to: number) => `A${String(w / 2)} ${String(h / 2)} 0 0 1 ${String(to)} ${String(cy)}`;
      return `M${String(x)} ${String(cy)} ${half(right)} ${half(x)} Z`;
    }
    case 'store': {
      const arc = (sweep: 0 | 1, to: number) => `A${String(w / 2)} ${String(LID)} 0 0 ${String(sweep)} ${String(to)}`;
      const [top, low] = [y + LID, foot - LID];
      return `M${String(x)} ${String(top)} ${arc(1, right)} ${String(top)} V${String(low)} ${arc(1, x)} ${String(low)} Z M${String(x)} ${String(top)} ${arc(0, right)} ${String(top)}`;
    }
    default: {
      const r = shape === 'round' ? Math.min(h / 2, 24) : 6;
      const turn = (dx: number, dy: number) => `a${String(r)} ${String(r)} 0 0 1 ${String(dx)} ${String(dy)}`;
      return `M${String(x + r)} ${String(y)} H${String(right - r)} ${turn(r, r)} V${String(foot - r)} ${turn(-r, r)} H${String(x + r)} ${turn(-r, -r)} V${String(y + r)} ${turn(r, -r)} Z`;
    }
  }
}

/** The box at a point, the one drawn last first. */
export function boxAt(boxes: ReadonlyMap<string, Box>, p: Point): string | null {
  let found: string | null = null;
  for (const [id, b] of boxes) if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) found = id;
  return found;
}
