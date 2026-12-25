import type { BoardContent, BoardDiagram, BoardView } from '../featureRequests';

export type Cell = string | number | null;
export type BoardData = Extract<BoardContent, { kind: 'data' }>;
/** How the person sees a data tile: chart or table, its columns, filters and sort. */
export type DataView = Extract<BoardView, { as: unknown }>;

/** A box and a link with nothing left out, as main sends them back. */
export type DiagramNode = Required<Omit<BoardDiagram['nodes'][number], 'group'>> & { group?: string };
export type DiagramLink = Required<Omit<BoardDiagram['links'][number], 'label'>> & { label?: string };
export interface Diagram {
  kind: 'diagram';
  direction: 'down' | 'right';
  nodes: DiagramNode[];
  links: DiagramLink[];
}

/** Where the person's boxes sit, by box id. It is part of the view, so a bot's update never moves one. */
export type Positions = Readonly<Record<string, { x: number; y: number }>>;

/** The limits main checks a diagram with (packages/shared/src/board.ts). */
export const NODES_MAX = 200;
export const LINKS_MAX = 400;
export const NODE_LABEL_MAX = 120;
export const LINK_LABEL_MAX = 80;
export const GROUP_MAX = 60;
export const TILE_NAME_MAX = 80;
/** The column across a kept chart whose axis had no name. It tells nothing, so no axis says it. */
export const NO_AXIS_NAME = 'Label';

/** Text on one line, cut without splitting a character in two. */
export function oneLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : line.slice(0, max).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
}
