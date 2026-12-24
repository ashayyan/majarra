import { shownRows } from './chartData';
import { GROUP_HEIGHT, layoutDiagram, LINE_HEIGHT, linkLines, type Box } from './layout';
import { oneLine, type BoardData, type Cell, type DataView, type Diagram, type DiagramLink, type DiagramNode, type Positions } from './types';

const OPEN: Readonly<Record<DiagramNode['shape'], readonly [string, string]>> = {
  box: ['[', ']'],
  round: ['(', ')'],
  decision: ['{', '}'],
  circle: ['((', '))'],
  store: ['[(', ')]'],
};
const STROKES: Readonly<Record<DiagramLink['line'], Readonly<Record<DiagramLink['arrow'], string>>>> = {
  solid: { end: '-->', both: '<-->', none: '---' },
  dashed: { end: '-.->', both: '<-.->', none: '-.-' },
  thick: { end: '==>', both: '<==>', none: '===' },
};

/** Mermaid keeps some words for itself and reads some marks as links, so a box with such an id gets a plain one. */
const PLAIN_ID = /^[A-Za-z]\w*$/;
const KEPT_WORDS = /^(?:end|graph|subgraph|flowchart|style|class|classDef|click|linkStyle|direction|default|href|call)$/i;

/** Words in quotes, with the characters Mermaid would read as markup written out. */
const quoted = (text: string): string => `"${text === '' ? ' ' : text.replace(/["#&<>`]/g, (ch) => `#${String(ch.charCodeAt(0))};`)}"`;

/** The diagram as a Mermaid flowchart, for the clipboard or a file. Positions are not in it. */
export function diagramToMermaid(diagram: Diagram): string {
  const used = new Set(diagram.nodes.map((n) => n.id));
  const fresh = (letter: string): string => {
    let n = 1;
    while (used.has(`${letter}${String(n)}`)) n++;
    used.add(`${letter}${String(n)}`);
    return `${letter}${String(n)}`;
  };
  const names = new Map(diagram.nodes.map((n) => [n.id, PLAIN_ID.test(n.id) && !KEPT_WORDS.test(n.id) ? n.id : fresh('b')]));
  const name = (id: string): string => names.get(id) ?? id;
  const lines = [`flowchart ${diagram.direction === 'right' ? 'LR' : 'TD'}`];
  for (const n of diagram.nodes) lines.push(`  ${name(n.id)}${OPEN[n.shape][0]}${quoted(n.label)}${OPEN[n.shape][1]}`);
  const groups = [...new Set(diagram.nodes.flatMap((n) => (n.group === undefined ? [] : [n.group])))];
  for (const group of groups) {
    lines.push(`  subgraph ${fresh('g')}[${quoted(group)}]`);
    for (const n of diagram.nodes) if (n.group === group) lines.push(`    ${name(n.id)}`);
    lines.push('  end');
  }
  for (const l of diagram.links) lines.push(`  ${name(l.from)} ${STROKES[l.line][l.arrow]}${l.label === undefined ? '' : `|${quoted(l.label)}|`} ${name(l.to)}`);
  return `${lines.join('\n')}\n`;
}

/** A saved file has no stylesheet to take colours from: black lines on white boxes, as on paper. */
const INK = 'black';
const PAPER = 'white';
const MARGIN = 56;
const GROUP_CHARS = 30;

// eslint-disable-next-line no-control-regex
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const ENTITY: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const xml = (text: string): string => text.replace(NOT_XML, '').replace(/[&<>"]/g, (ch) => ENTITY[ch] ?? ch);

function outline(shape: DiagramNode['shape'], { x, y, w, h }: Box): string {
  const look = `fill="${PAPER}" stroke="${INK}" stroke-width="1.5"`;
  const [cx, cy] = [x + w / 2, y + h / 2];
  const cap = 8;
  switch (shape) {
    case 'decision':
      return `<path d="M${String(cx)} ${String(y)} L${String(x + w)} ${String(cy)} L${String(cx)} ${String(y + h)} L${String(x)} ${String(cy)} Z" ${look}/>`;
    case 'circle':
      return `<ellipse cx="${String(cx)}" cy="${String(cy)}" rx="${String(w / 2)}" ry="${String(h / 2)}" ${look}/>`;
    case 'store': {
      const arc = (sweep: 0 | 1, to: number) => `A${String(w / 2)} ${String(cap)} 0 0 ${String(sweep)} ${String(to)}`;
      const [top, foot] = [y + cap, y + h - cap];
      return `<path d="M${String(x)} ${String(top)} ${arc(1, x + w)} ${String(top)} V${String(foot)} ${arc(1, x)} ${String(foot)} Z M${String(x)} ${String(top)} ${arc(0, x + w)} ${String(top)}" ${look}/>`;
    }
    default:
      return `<rect x="${String(x)}" y="${String(y)}" width="${String(w)}" height="${String(h)}" rx="${String(shape === 'round' ? Math.min(h / 2, 24) : 4)}" ${look}/>`;
  }
}

function drawnBox(node: DiagramNode, box: Box): string {
  const cx = String(box.x + box.w / 2);
  const group = node.group === undefined ? 0 : GROUP_HEIGHT;
  const top = box.y + (box.h - box.lines.length * LINE_HEIGHT - group) / 2 + (node.shape === 'store' ? 4 : 0);
  const line = (text: string, i: number) => `<tspan x="${cx}" y="${String(top + group + i * LINE_HEIGHT + 15)}">${xml(text)}</tspan>`;
  const title = node.group === undefined ? '' : `<text x="${cx}" y="${String(top + 13)}" font-size="11">${xml(oneLine(node.group, GROUP_CHARS))}</text>`;
  return `<g class="box">${outline(node.shape, box)}${title}<text>${box.lines.map(line).join('')}</text></g>`;
}

/** The diagram as a picture on its own: no script, no link, nothing to load, and every label as text. */
export function diagramToSvg(diagram: Diagram, at: Positions): string {
  const { boxes, x, y, width, height } = layoutDiagram(diagram, at);
  const lines = linkLines(diagram, boxes);
  const heads = (l: DiagramLink) => `${l.arrow === 'both' ? ' marker-start="url(#head)"' : ''}${l.arrow === 'none' ? '' : ' marker-end="url(#head)"'}`;
  const paths = lines.map(({ link, d }) => `<path class="link" d="${d}" fill="none" stroke="${INK}" stroke-width="${link.line === 'thick' ? '3' : '1.5'}"${link.line === 'dashed' ? ' stroke-dasharray="6 5"' : ''}${heads(link)}/>`);
  const labels = lines.flatMap(({ link, x: lx, y: ly }) =>
    link.label === undefined ? [] : [`<text x="${String(lx)}" y="${String(ly + 4)}" font-size="12" stroke="${PAPER}" stroke-width="5" stroke-linejoin="round" paint-order="stroke">${xml(link.label)}</text>`],
  );
  const drawn = diagram.nodes.flatMap((n) => {
    const box = boxes.get(n.id);
    return box ? [drawnBox(n, box)] : [];
  });
  const [w, h] = [width + 2 * MARGIN, height + 2 * MARGIN];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${String(x - MARGIN)} ${String(y - MARGIN)} ${String(w)} ${String(h)}" width="${String(w)}" height="${String(h)}" font-family="sans-serif" font-size="14" text-anchor="middle" fill="${INK}">`,
    `<defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="${INK}"/></marker></defs>`,
    `<rect x="${String(x - MARGIN)}" y="${String(y - MARGIN)}" width="${String(w)}" height="${String(h)}" fill="${PAPER}"/>`,
    ...paths,
    ...drawn,
    ...labels,
    '</svg>',
    '',
  ].join('\n');
}

/** The rows as the person sees them, for sheets.export and the clipboard. */
export function dataToExport(data: BoardData, view: DataView): { columns: string[]; rows: Cell[][] } {
  return { columns: data.columns, rows: shownRows(data, view) };
}
