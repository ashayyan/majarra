import { type Box, boxName, parseBox } from './address.js';
import { type LineShift, lost, readFormula, type Shift, shiftFormula, shiftLine, shiftSpan, translateFormula } from './refs.js';
import { attr, below, child, childrenOf, escapeText, unescapeXml, withAttr, XmlEdits, type XmlNode } from './xml.js';

/**
 * What a change to the rows, columns or name of one sheet does to the rest of a workbook's XML:
 * the ranges and formulas outside its cells.
 */

export const isLineShift = (change: Shift): change is LineShift => 'axis' in change;

/** Raised for something that names the sheet in a way only Excel can follow. */
export class Unknown extends Error {}

/** Raised when the change cannot be made, with the reason in plain words. */
export class Impossible extends Error {}

/** How the formulas of a workbook follow one change. */
export class FormulaShift {
  readonly #name: string;

  constructor(
    readonly change: Shift,
    private readonly names: ReadonlySet<string>,
    /** Every sheet in order, for `Jan:Mar!A1`. */
    private readonly order: readonly string[],
    /** The tables that go with a sheet that is taken away. */
    private readonly gone: ReadonlySet<string> = new Set(),
  ) {
    this.#name = change.sheet.toLowerCase();
  }

  /** The formula of a cell or part that belongs to sheet `home`. */
  of(formula: string, home: string): string {
    const text = formula.toLowerCase();
    const near = home.toLowerCase() === this.#name;
    if (!near && !text.includes(this.#name.replaceAll("'", "''")) && !/:[^:!]*!/.test(text) && ![...this.gone].some((t) => text.includes(t))) return formula;
    if (/:[^:!]*!/.test(text)) this.across(formula);
    const next = shiftFormula(formula, home, this.change, this.names);
    if (this.gone.size === 0) return next;
    return readFormula(next, this.names)
      .map((t) => ((t.t === 'table' || t.t === 'name') && this.gone.has(t.text.replace(/\[.*$/s, '').toLowerCase()) ? lost('') : t.text))
      .join('');
  }

  /** A reference through several sheets has no way to say that only one of them changed. */
  private across(formula: string): void {
    for (const token of readFormula(formula, this.names)) {
      if (token.t !== 'ref' || token.toSheet === null || token.external) continue;
      const at = (name: string | null) => this.order.findIndex((s) => s.toLowerCase() === name?.toLowerCase());
      const [a, b, own] = [at(token.sheet), at(token.toSheet), at(this.change.sheet)];
      const inside = own >= Math.min(a, b) && own <= Math.max(a, b);
      if (this.change.kind === 'rename' ? own === a || own === b : inside) throw new Unknown();
    }
  }

  /** The formula of a defined name; `home` is null when it counts for the whole workbook. */
  ofName(formula: string, home: string | null): string {
    if (isLineShift(this.change)) {
      for (const token of readFormula(formula, this.names)) {
        if (token.t !== 'ref' || token.external) continue;
        const sheet = token.sheet ?? home;
        if (sheet === null) throw new Unknown();
        const lines = this.change.axis === 'row' ? token.rows : token.cols;
        // Without `$` a name points somewhere else from every cell that uses it.
        if (sheet.toLowerCase() === this.#name && lines?.some((corner) => !corner.fixed)) throw new Unknown();
      }
    }
    return this.of(formula, home ?? '');
  }
}

/** The workbook's own text with its defined names, in their order, saying something else. */
export function writeNames(text: string, root: XmlNode, formulas: readonly string[]): string {
  const edits = new XmlEdits(text);
  for (const [i, node] of childrenOf(child(root, 'definedNames'), 'definedName').entries()) {
    const next = formulas[i];
    if (next !== undefined && next !== unescapeXml(text.slice(node.innerStart, node.innerEnd))) edits.inner(node, escapeText(next));
  }
  return edits.toString();
}

/** Where a box went, or null when nothing of it is left. */
export function shiftBox(box: Box, change: LineShift): Box | null {
  const span = change.axis === 'row' ? shiftSpan(box.r1, box.r2, change) : shiftSpan(box.c1, box.c2, change);
  if (!span) return null;
  return change.axis === 'row' ? { ...box, r1: span[0], r2: span[1] } : { ...box, c1: span[0], c2: span[1] };
}

const spanOf = (box: Box, axis: 'row' | 'col'): readonly [number, number] => (axis === 'row' ? [box.r1, box.r2] : [box.c1, box.c2]);

/** Whether the lines of a box still stand side by side, in their order, with nothing else between them. */
export function staysWhole(box: Box, change: LineShift): boolean {
  if (change.kind !== 'move') return true;
  const [a, b] = spanOf(box, change.axis);
  const first = shiftLine(a, change);
  const last = shiftLine(b, change);
  return first !== null && last !== null && last - first === b - a && shiftSpan(a, b, change)?.[0] === first;
}

function shiftList(sqref: string, change: LineShift): string | null {
  const boxes = sqref
    .trim()
    .split(/\s+/)
    .flatMap((ref) => {
      const box = parseBox(ref);
      if (!box) throw new Unknown();
      return shiftBox(box, change) ?? [];
    });
  return boxes.length > 0 ? boxes.map(boxName).join(' ') : null;
}

/** The line that now stands at `n`, or null for a new one. */
function lineBefore(n: number, change: LineShift): number | null {
  if (change.kind === 'insert') return n < change.at ? n : n < change.at + change.count ? null : n - change.count;
  if (change.kind === 'delete') return n < change.at ? n : n + change.count;
  const { from, count, to } = change;
  const put = to > from ? to - count : to;
  return shiftLine(n, { ...change, from: put, to: put > from ? from : from + count });
}

const corner = (sqref: string): { r: number; c: number } => {
  const boxes = sqref.trim().split(/\s+/).flatMap((ref) => parseBox(ref) ?? []);
  return { r: Math.min(...boxes.map((b) => b.r1)), c: Math.min(...boxes.map((b) => b.c1)) };
};

/** Parts of a sheet that say nothing about where its rows and columns are. */
const PLAIN = new Set(
  ('sheetPr sheetViews sheetFormatPr sheetCalcPr sheetData sheetProtection phoneticPr printOptions pageMargins pageSetup headerFooter drawing legacyDrawing legacyDrawingHF picture tableParts customProperties').split(' '),
);
const KNOWN = new Set('dimension cols autoFilter sortState mergeCells conditionalFormatting dataValidations hyperlinks rowBreaks colBreaks ignoredErrors'.split(' '));
const KNOWN_EXT = new Set(['conditionalFormattings', 'dataValidations', 'sparklineGroups']);
const FORMULAS = new Set(['formula', 'formula1', 'formula2', 'f']);

/** The parts of a sheet that may point at cells in a way this file does not know. */
export function strangers(root: XmlNode): XmlNode[] {
  const points = (node: XmlNode): boolean =>
    /\s(?:ref|sqref|r|cell|linkedCell|activeCell|topLeftCell)\s*=/.test(node.open) || FORMULAS.has(node.name) || node.name === 'sqref' || node.name === 'from' || node.children.some(points);
  return root.children.flatMap((node) => {
    if (PLAIN.has(node.name) || KNOWN.has(node.name)) return [];
    if (node.name !== 'extLst') return points(node) ? [node] : [];
    return node.children.flatMap((ext) => ext.children.filter((n) => !KNOWN_EXT.has(n.name) && points(n)));
  });
}

/** Whether a text names a sheet the way formulas do. */
export function namesSheet(text: string, sheet: string): boolean {
  const plain = unescapeXml(text).toLowerCase();
  const name = sheet.toLowerCase();
  return plain.includes(`${name}!`) || plain.includes(`${name.replaceAll("'", "''")}'!`);
}

/** Everything in a sheet but its rows, after the change. */
export function shiftFrame(text: string, root: XmlNode, own: string, fx: FormulaShift): string {
  const { change } = fx;
  const edits = new XmlEdits(text);
  const near = own.toLowerCase() === change.sheet.toLowerCase();
  const lines = near && isLineShift(change) ? change : null;
  const inner = (node: XmlNode) => unescapeXml(text.slice(node.innerStart, node.innerEnd));
  const formula = (node: XmlNode, before?: (f: string) => string) => {
    const old = inner(node);
    const next = fx.of(before ? before(old) : old, own);
    if (next !== old) edits.inner(node, escapeText(next));
  };
  /** Changes a list and takes it away when nothing is left in it. */
  const list = (node: XmlNode, keep: (item: XmlNode) => boolean): boolean => {
    const left = node.children.filter(keep).length;
    if (left === node.children.length) return true;
    if (left === 0) edits.remove(node);
    else edits.open(node, ['count', 'manualBreakCount'].reduce((open, name) => (Number(attr(open, name) ?? 0) > left ? withAttr(open, name, left) : open), node.open));
    return left > 0;
  };
  /** An element with one `ref`; false when its cells are gone. */
  const placed = (node: XmlNode): boolean => {
    const box = parseBox(attr(node.open, 'ref') ?? '');
    if (!lines || !box) return true;
    const to = shiftBox(box, lines);
    if (to) edits.open(node, withAttr(node.open, 'ref', boxName(to)));
    else edits.remove(node);
    return to !== null;
  };
  /** A conditional format or a validation: its cells, and formulas that are read from the first of them. */
  const ruled = (node: XmlNode): boolean => {
    const cells = child(node, 'sqref');
    const old = cells ? inner(cells) : (attr(node.open, 'sqref') ?? '');
    const formulas = [...below(node)].filter((n) => FORMULAS.has(n.name) && n.children.length === 0);
    if (!lines) {
      for (const f of formulas) formula(f);
      return true;
    }
    const next = shiftList(old, lines);
    if (next === null) {
      edits.remove(node);
      return false;
    }
    const from = corner(old);
    const to = corner(next);
    const back = lines.axis === 'row' ? { r: lineBefore(to.r, lines) ?? from.r, c: from.c } : { r: from.r, c: lineBefore(to.c, lines) ?? from.c };
    for (const f of formulas) formula(f, (body) => translateFormula(body, back.r - from.r, back.c - from.c));
    if (cells) edits.inner(cells, next);
    else edits.open(node, withAttr(node.open, 'sqref', next));
    return true;
  };
  const visit = (node: XmlNode): void => {
    switch (node.name) {
      case 'dimension':
        if (lines && !shiftBox(parseBox(attr(node.open, 'ref') ?? '') ?? { r1: 1, c1: 1, r2: 1, c2: 1 }, lines)) edits.open(node, withAttr(node.open, 'ref', 'A1'));
        else placed(node);
        return;
      case 'cols':
        if (lines?.axis === 'col') edits.replace(node.start, node.end, shiftColumns(node, lines));
        return;
      case 'mergeCells':
        list(node, (merge) => {
          const box = parseBox(attr(merge.open, 'ref') ?? '');
          if (!lines || !box) return true;
          if (!staysWhole(box, lines)) throw new Impossible(`This would pull the merged cells ${boxName(box)} apart.`);
          const to = shiftBox(box, lines);
          if (!to || (to.r1 === to.r2 && to.c1 === to.c2)) {
            edits.remove(merge);
            return false;
          }
          return placed(merge);
        });
        return;
      case 'autoFilter':
        if (lines) shiftFilter(edits, node, lines);
        return;
      case 'sortState':
        if (lines) shiftSortState(edits, node, lines);
        return;
      case 'conditionalFormatting':
        ruled(node);
        return;
      case 'dataValidations':
      case 'conditionalFormattings':
        list(node, ruled);
        return;
      case 'hyperlinks':
        list(node, (link) => {
          const place = attr(link.open, 'location');
          const open = place === undefined ? link.open : withAttr(link.open, 'location', fx.of(place, own));
          const box = parseBox(attr(open, 'ref') ?? '');
          const to = lines && box ? shiftBox(box, lines) : box;
          if (box && !to) edits.remove(link);
          else edits.open(link, to ? withAttr(open, 'ref', boxName(to)) : open);
          return !box || to !== null;
        });
        return;
      case 'rowBreaks':
      case 'colBreaks':
        if (lines && (lines.axis === 'row') === (node.name === 'rowBreaks')) {
          list(node, (brk) => {
            // The page ends after line `id`.
            const next = shiftLine(Number(attr(brk.open, 'id')) + 1, lines);
            if (next === null || next < 2) edits.remove(brk);
            else edits.open(brk, withAttr(brk.open, 'id', next - 1));
            return next !== null && next >= 2;
          });
        }
        return;
      case 'ignoredErrors':
        list(node, (item) => {
          const next = lines ? shiftList(attr(item.open, 'sqref') ?? '', lines) : '';
          if (next === null) edits.remove(item);
          else if (next) edits.open(item, withAttr(item.open, 'sqref', next));
          return next !== null;
        });
        return;
      case 'sparklineGroups':
        list(node, (group) => {
          const date = child(group, 'f');
          if (date) formula(date);
          const items = child(group, 'sparklines');
          const left =
            !items ||
            list(items, (item) => {
              const cells = child(item, 'sqref');
              const next = lines && cells ? shiftList(inner(cells), lines) : '';
              if (next === null) edits.remove(item);
              else if (cells && next) edits.inner(cells, next);
              for (const f of childrenOf(item, 'f')) formula(f);
              return next !== null;
            });
          if (!left) edits.remove(group);
          return left;
        });
        return;
      case 'extLst':
      case 'ext':
        node.children.forEach(visit);
        return;
    }
  };
  root.children.forEach(visit);
  // An extension whose only list is gone goes with it.
  return edits.toString().replace(/<((?:[^\s/>:]+:)?ext)(?:\s[^>]*)?><\/\1>/g, '').replace(/<((?:[^\s/>:]+:)?extLst)><\/\1>/g, '');
}

/** The column widths after columns moved. New ones take the width of the column they push away. */
function shiftColumns(node: XmlNode, change: LineShift): string {
  const cuts = change.kind === 'move' ? [change.from, change.from + change.count, change.to] : change.kind === 'delete' ? [change.at, change.at + change.count] : [change.at];
  const runs: { from: number; to: number; open: string }[] = [];
  for (const { open } of childrenOf(node, 'col')) {
    const min = Number(attr(open, 'min'));
    const max = Number(attr(open, 'max'));
    const edges = [min, ...cuts.filter((n) => n > min && n <= max).sort((a, b) => a - b), max + 1];
    for (const [i, from] of edges.slice(0, -1).entries()) {
      const size = (edges[i + 1] ?? from) - from;
      const to = shiftLine(from, change);
      if (size === 0) continue;
      if (change.kind === 'insert' && from === change.at) runs.push({ from, to: from + change.count - 1, open });
      if (to !== null) runs.push({ from: to, to: Math.min(to + size - 1, 16_384), open });
    }
  }
  const joined: typeof runs = [];
  for (const run of runs.sort((a, b) => a.from - b.from)) {
    const last = joined.at(-1);
    if (last && last.to === run.from - 1 && last.open === run.open) last.to = run.to;
    else joined.push({ ...run });
  }
  const name = /^<([^\s/>]+)/.exec(node.open)?.[1] ?? 'cols';
  return joined.length > 0 ? `<${name}>${joined.map((run) => withAttr(withAttr(run.open, 'min', run.from), 'max', run.to)).join('')}</${name}>` : '';
}

/** A filter keeps its headings row; its conditions follow their columns. */
function shiftFilter(edits: XmlEdits, node: XmlNode, change: LineShift): void {
  const box = parseBox(attr(node.open, 'ref') ?? '');
  if (!box) return;
  const to = shiftBox(box, change);
  if (!to || (change.axis === 'row' && shiftLine(box.r1, change) === null)) {
    edits.remove(node);
    return;
  }
  if (change.axis === 'row' && shiftLine(box.r1, change) !== to.r1) throw new Impossible('This would take the headings away from the filter.');
  edits.open(node, withAttr(node.open, 'ref', boxName(to)));
  for (const item of node.children) {
    if (item.name === 'sortState') shiftSortState(edits, item, change);
    if (item.name !== 'filterColumn' || change.axis === 'row') continue;
    const at = shiftLine(box.c1 + Number(attr(item.open, 'colId') ?? 0), change);
    if (at === null || at < to.c1 || at > to.c2) edits.remove(item);
    else edits.open(item, withAttr(item.open, 'colId', at - to.c1));
  }
}

function shiftSortState(edits: XmlEdits, node: XmlNode, change: LineShift): void {
  const boxes = [node, ...childrenOf(node, 'sortCondition')].map((n) => [n, shiftBox(parseBox(attr(n.open, 'ref') ?? '') ?? { r1: 1, c1: 1, r2: 1, c2: 1 }, change)] as const);
  if (boxes.some(([, box]) => box === null)) edits.remove(node);
  else for (const [n, box] of boxes) if (box) edits.open(n, withAttr(n.open, 'ref', boxName(box)));
}

/** A table's own part. `own` is the sheet it is on. */
export function shiftTable(text: string, root: XmlNode, own: string, fx: FormulaShift): string {
  const { change } = fx;
  const edits = new XmlEdits(text);
  for (const column of childrenOf(child(root, 'tableColumns'), 'tableColumn')) {
    for (const node of column.children) {
      if (node.name !== 'calculatedColumnFormula' && node.name !== 'totalsRowFormula') continue;
      const old = unescapeXml(text.slice(node.innerStart, node.innerEnd));
      const next = fx.of(old, own);
      if (next !== old) edits.inner(node, escapeText(next));
    }
  }
  if (!isLineShift(change) || own.toLowerCase() !== change.sheet.toLowerCase()) return edits.toString();
  const box = parseBox(attr(root.open, 'ref') ?? '');
  if (!box) throw new Unknown();
  const to = shiftBox(box, change);
  const heading = attr(root.open, 'headerRowCount') !== '0' ? 1 : 0;
  const totals = Number(attr(root.open, 'totalsRowCount') ?? 0);
  if (change.axis === 'row') {
    if (!to || to.r2 - to.r1 + 1 < heading + totals + 1) throw new Impossible('A table keeps its headings and at least one row.');
    if ((heading > 0 && shiftLine(box.r1, change) !== to.r1) || (totals > 0 && shiftLine(box.r2, change) !== to.r2)) throw new Impossible("This would take away a table's headings or its total row.");
  }
  if (!to) throw new Unknown();
  edits.open(root, withAttr(root.open, 'ref', boxName(to)));
  const filter = child(root, 'autoFilter');
  if (filter) shiftFilter(edits, filter, change);
  const sort = child(root, 'sortState');
  if (sort) shiftSortState(edits, sort, change);
  return edits.toString();
}

/** Whether a change to columns leaves those of a table side by side and in order. */
export function keepsColumns(box: Box, change: LineShift): boolean {
  if (change.axis === 'row') return true;
  if (change.kind === 'insert') return change.at <= box.c1 || change.at > box.c2;
  if (change.kind === 'delete') return change.at + change.count <= box.c1 || change.at > box.c2;
  return staysWhole(box, change);
}

/** Charts: every series, name and category says which cells it shows. */
export function shiftChart(text: string, root: XmlNode, fx: FormulaShift): string {
  const edits = new XmlEdits(text);
  for (const node of below(root)) {
    if (node.name !== 'f' || node.children.length > 0) continue;
    const old = unescapeXml(text.slice(node.innerStart, node.innerEnd));
    const next = fx.of(old, '');
    if (next !== old) edits.inner(node, escapeText(next));
  }
  return edits.toString();
}

/** Shapes that show a cell's text, and, for a drawing on the sheet itself, where each thing stands. */
export function shiftDrawing(text: string, root: XmlNode, fx: FormulaShift, onSheet: boolean): string {
  const { change } = fx;
  const edits = new XmlEdits(text);
  const number = (node: XmlNode | undefined) => Number(node ? text.slice(node.innerStart, node.innerEnd) : 0);
  for (const node of below(root)) {
    const link = attr(node.open, 'textlink');
    if (link) edits.open(node, withAttr(node.open, 'textlink', fx.of(link, onSheet ? change.sheet : '')));
    if (!onSheet || !isLineShift(change) || (node.name !== 'twoCellAnchor' && node.name !== 'oneCellAnchor')) continue;
    if (attr(node.open, 'editAs') === 'absolute') continue;
    const [from, to] = [child(child(node, 'from'), change.axis), child(child(node, 'to'), change.axis)];
    if (!from) continue;
    const start = number(from) + 1;
    const end = to ? number(to) + 1 : start;
    const first = shiftLine(start, change);
    const last = shiftLine(end, change);
    const stretch = attr(node.open, 'editAs') !== 'oneCell' && change.kind !== 'move';
    // What stood on a deleted line now starts where that line was, at its old size.
    const a = first ?? (change.kind === 'delete' ? change.at : start);
    const b = stretch && first !== null ? (last ?? (change.kind === 'delete' ? change.at : end)) : a + (stretch && last !== null ? Math.max(0, last - a) : end - start);
    edits.inner(from, String(a - 1));
    if (to) edits.inner(to, String(Math.max(a, b) - 1));
  }
  return edits.toString();
}

/** The sheet in the source of a pivot table, which follows its sheet's name and nothing else here. */
export function renameSource(text: string, root: XmlNode, change: Shift): string {
  const edits = new XmlEdits(text);
  const node = child(child(root, 'cacheSource'), 'worksheetSource');
  if (node && change.kind === 'rename' && attr(node.open, 'sheet')?.toLowerCase() === change.sheet.toLowerCase()) edits.open(node, withAttr(node.open, 'sheet', change.name));
  return edits.toString();
}
