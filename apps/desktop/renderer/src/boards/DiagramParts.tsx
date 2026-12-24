import { memo } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { DataTable } from '../viz/DataTable';
import { asRows, type Guide } from './diagramEdit';
import { shapePath, type Box, type LinkLine } from './layout';
import type { Diagram, DiagramLink, DiagramNode } from './types';

interface BoxProps {
  node: DiagramNode;
  box: Box;
  name: string;
  chosen: boolean;
  /** A link that is being drawn would end here. */
  over: boolean;
  /** The one box Tab stops at. */
  stop: boolean;
  /** Its label is being written over it. */
  writing: boolean;
}

/** One box of a diagram: a button, drawn in its shape, with its label as text. */
export const DiagramBox = memo(
  function DiagramBox({ node, box, name, chosen, over, stop, writing }: BoxProps) {
    return (
      <button
        type="button"
        className="dg-box"
        data-box={node.id}
        data-over={over || undefined}
        aria-label={name}
        aria-pressed={chosen}
        tabIndex={stop ? 0 : -1}
        style={{ transform: `translate(${String(box.x)}px, ${String(box.y)}px)`, inlineSize: box.w, blockSize: box.h }}
      >
        <svg className="dg-shape" width={box.w} height={box.h} aria-hidden="true" focusable="false">
          <path d={shapePath(node.shape, { x: 1, y: 1, w: box.w - 2, h: box.h - 2 })} />
        </svg>
        {node.group !== undefined && <span className="dg-group">{node.group}</span>}
        {!writing &&
          box.lines.map((line, i) => (
            <span key={i} className="dg-line" dir="auto">
              {line}
            </span>
          ))}
      </button>
    );
  },
  (a, b) => a.node === b.node && a.name === b.name && a.chosen === b.chosen && a.over === b.over && a.stop === b.stop && a.writing === b.writing && sameBox(a.box, b.box),
);
const sameBox = (a: Box, b: Box): boolean => a === b || (a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.lines === b.lines);

interface LinksProps {
  lines: readonly LinkLine[];
  names: readonly string[];
  chosen: number | null;
  /** The link that is being drawn. */
  drawing: LinkLine | null;
  guides: readonly Guide[];
  head: string;
  /** The label that is being written over the line. */
  writing: number | null;
}

/** The links under the boxes, each with a wide line that is easy to press. */
export function DiagramLinks({ lines, names, chosen, drawing, guides, head, writing }: LinksProps) {
  const heads = (link: DiagramLink) => ({
    ...(link.arrow === 'both' && { markerStart: `url(#${head})` }),
    ...(link.arrow !== 'none' && { markerEnd: `url(#${head})` }),
  });
  return (
    <svg className="dg-links" focusable="false">
      <defs>
        <marker id={head} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
          <path className="dg-head" d="M1 1 L9 5 L1 9 Z" />
        </marker>
      </defs>
      {lines.map(({ link, d, x, y }, i) => (
        <g key={i} className="dg-link" data-link={i} data-chosen={chosen === i || undefined} role="button" tabIndex={-1} aria-label={names[i]} aria-pressed={chosen === i}>
          <path className="dg-link-reach" d={d} />
          <path className="dg-link-line" data-line={link.line} d={d} {...heads(link)} />
          {link.label !== undefined && writing !== i && (
            <text className="dg-link-label" x={x} y={y + 4} aria-hidden="true">
              {link.label}
            </text>
          )}
        </g>
      ))}
      {drawing && <path className="dg-link-line dg-link-new" d={drawing.d} {...heads(drawing.link)} aria-hidden="true" />}
      {guides.map((g, i) => (
        <line key={i} className="dg-guide" aria-hidden="true" {...(g.along === 'y' ? { x1: g.at, x2: g.at, y1: g.from, y2: g.to } : { y1: g.at, y2: g.at, x1: g.from, x2: g.to })} />
      ))}
    </svg>
  );
}

export interface DiagramTool {
  id: string;
  name: MessageKey;
  icon: LineIconName;
  /** The key that does the same, as it is written on it. */
  keys?: string;
  off?: boolean;
  open?: boolean;
  run: () => void;
}

/** A row of the diagram's tools. One that cannot be used now stays in its place and says so. */
export function DiagramTools({ tools }: { tools: readonly DiagramTool[] }) {
  const t = useT();
  return tools.map(({ id, name, icon, keys, off = false, open, run }) => (
    <button
      key={id}
      type="button"
      className="btn btn-icon"
      aria-label={t(name)}
      title={keys === undefined ? t(name) : `${t(name)} (${keys})`}
      aria-disabled={off || undefined}
      aria-expanded={open}
      onClick={() => {
        if (!off) run();
      }}
    >
      <LineIcon name={icon} size={16} />
    </button>
  ));
}

const SHAPES: readonly { shape: DiagramNode['shape']; name: MessageKey }[] = [
  { shape: 'box', name: 'boardShapeBox' },
  { shape: 'round', name: 'boardShapeRound' },
  { shape: 'decision', name: 'boardShapeDecision' },
  { shape: 'circle', name: 'boardShapeCircle' },
  { shape: 'store', name: 'boardShapeStore' },
];

/** The five shapes a box can have, each drawn as it is. */
export function ShapePicker({ value, onPick }: { value: DiagramNode['shape'] | null; onPick: (shape: DiagramNode['shape']) => void }) {
  const t = useT();
  return (
    <div className="dg-picks" role="group" aria-label={t('boardShape')}>
      {SHAPES.map(({ shape, name }) => (
        <button key={shape} type="button" className="btn btn-icon" aria-label={t(name)} title={t(name)} aria-pressed={value === shape} onClick={() => onPick(shape)}>
          <svg className="dg-pick" viewBox="0 0 26 20" width={26} height={20} aria-hidden="true" focusable="false">
            <path d={shapePath(shape, shape === 'circle' ? { x: 4, y: 1, w: 18, h: 18 } : shape === 'store' ? { x: 4, y: -4, w: 18, h: 28 } : { x: 1, y: 2, w: 24, h: 16 })} />
          </svg>
        </button>
      ))}
    </div>
  );
}

const LINES: readonly { line: DiagramLink['line']; name: MessageKey }[] = [
  { line: 'solid', name: 'boardLineSolid' },
  { line: 'dashed', name: 'boardLineDashed' },
  { line: 'thick', name: 'boardLineThick' },
];
const ARROWS: readonly { arrow: DiagramLink['arrow']; name: MessageKey; d: string }[] = [
  { arrow: 'end', name: 'boardArrowEnd', d: 'M2 8H22M17 3.5 22 8l-5 4.5' },
  { arrow: 'both', name: 'boardArrowBoth', d: 'M2 8H22M17 3.5 22 8l-5 4.5M7 3.5 2 8l5 4.5' },
  { arrow: 'none', name: 'boardArrowNone', d: 'M2 8H22' },
];

/** How a link is drawn, and which of its ends have a head. */
export function LinePicker({ link, onPick }: { link: DiagramLink; onPick: (part: Partial<DiagramLink>) => void }) {
  const t = useT();
  return (
    <div className="dg-picks" role="group" aria-label={t('boardLine')}>
      {LINES.map(({ line, name }) => (
        <button key={line} type="button" className="btn btn-icon" aria-label={t(name)} title={t(name)} aria-pressed={link.line === line} onClick={() => onPick({ line })}>
          <svg className="dg-pick" viewBox="0 0 24 16" width={24} height={16} aria-hidden="true" focusable="false">
            <path data-line={line} d="M2 8H22" />
          </svg>
        </button>
      ))}
      <span className="dg-tools-gap" />
      {ARROWS.map(({ arrow, name, d }) => (
        <button key={arrow} type="button" className="btn btn-icon" aria-label={t(name)} title={t(name)} aria-pressed={link.arrow === arrow} onClick={() => onPick({ arrow })}>
          <svg className="dg-pick" viewBox="0 0 24 16" width={24} height={16} aria-hidden="true" focusable="false">
            <path d={d} />
          </svg>
        </button>
      ))}
    </div>
  );
}

/** The same diagram as text, folded away under it. */
export function DiagramAsText({ diagram }: { diagram: Diagram }) {
  const t = useT();
  const rows = asRows(diagram);
  const grouped = rows.some((r) => r[1] !== '');
  const columns = [t('boardTextBox'), ...(grouped ? [t('boardTextGroup')] : []), t('boardTextTo')];
  return (
    <details className="viz-data dg-text">
      <summary>
        <LineIcon name="chevron" size={14} />
        {t('boardAsText')}
      </summary>
      <DataTable columns={columns} rows={grouped ? rows : rows.map(([box = '', , to = '']) => [box, to])} caption={fillTemplate(t('boardTextCaption'), { boxes: String(diagram.nodes.length), links: String(diagram.links.length) })} inside />
    </details>
  );
}
