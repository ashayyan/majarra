import type { CellIn } from '@majarra/shared';
import { cellName, colNumber, parseBox } from './address.js';
import { fileFormula, needsArray } from './formula-text.js';
import { type Cell, type CellCodec, type CellKind, type CellValue, Row } from './grid.js';
import { type FormulaToken, readFormula, translateTokens } from './refs.js';
import { attr, escapeText, unescapeXml, withAttr } from './xml.js';

/** Reads and writes `<c>` elements. */

/** Excel's own way to hold a character XML has no place for. */
const unescapeCell = (text: string): string => (text.includes('_x') ? text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))) : text);

// eslint-disable-next-line no-control-regex
const HIDDEN = /[\x00-\x08\x0b\x0c\x0d\x0e-\x1f\ufffe\uffff]/g;
const escapeCell = (text: string): string =>
  escapeText(
    text
      .replace(/\p{Surrogate}/gu, '\ufffd')
      .replace(/_x(?=[0-9A-Fa-f]{4}_)/g, '_x005F_x')
      .replace(HIDDEN, (ch) => `_x${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`),
  );

/** The words of a `<si>` or `<is>`: its runs joined, without the reading aid of Japanese text. */
export function richText(inner: string, p: string): string {
  let out = '';
  const re = new RegExp(`<${p}rPh[\\s>][\\s\\S]*?</${p}rPh>|<${p}t(?:\\s[^>]*)?>([^<]*)</${p}t>`, 'g');
  for (const m of inner.matchAll(re)) out += m[1] ?? '';
  return unescapeCell(unescapeXml(out));
}

const DAY = 86_400_000;

/** A date written as ISO text, as the day number the rest of the sheet uses. */
function isoSerial(text: string, date1904: boolean): number | null {
  const time = /^T?(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(text);
  if (time) return (Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3])) / 86_400;
  const at = Date.parse(/T/.test(text) && !/(?:Z|[+-]\d{2}:?\d{2})$/.test(text) ? `${text}Z` : text);
  if (Number.isNaN(at)) return null;
  const serial = at / DAY + 25_569;
  return date1904 ? serial - 1462 : serial < 61 ? serial - 1 : serial;
}

const FAST = /<c r="([A-Z]{1,3})\d+"(?: s="(\d+)")?(?: t="([a-z]+)")?(?:\/>|>(?:<v>([^<]*)<\/v>)?<\/c>)/y;

interface Master {
  readonly tokens: readonly FormulaToken[];
  readonly r: number;
  readonly c: number;
  readonly group: number;
}

export class XmlCells implements CellCodec {
  readonly #masters = new Map<string, Master>();
  readonly #sizes = new Map<number, number>();
  #groups = 0;

  constructor(
    /** The prefix of the sheet's elements, usually ''. */
    private readonly p: string,
    private readonly strings: () => readonly string[],
    private readonly names: ReadonlySet<string>,
    private readonly date1904: boolean,
  ) {}

  read(row: Row): Cell[] {
    const raw = row.raw ?? '';
    const cells: Cell[] = [];
    const start = `<${this.p}c`;
    let last = 0;
    let at = raw.indexOf('>') + 1;
    for (;;) {
      if (this.p === '') {
        FAST.lastIndex = at;
        const m = FAST.exec(raw);
        if (m) {
          last = colNumber(m[1] ?? '');
          const s = m[2] === undefined ? 0 : Number(m[2]);
          cells.push({ c: last, s, ...this.value(m[3] ?? 'n', m[4]), f: null, group: 0, spill: null, raw: m[0] });
          at += m[0].length;
          continue;
        }
      }
      at = raw.indexOf(start, at);
      if (at < 0) return cells;
      if (!/[\s/>]/.test(raw[at + start.length] ?? '')) {
        at += start.length;
        continue;
      }
      const openEnd = raw.indexOf('>', at) + 1;
      const end = raw[openEnd - 2] === '/' ? openEnd : raw.indexOf(`</${this.p}c>`, openEnd) + 4 + this.p.length;
      const cell = this.one(raw.slice(at, end), openEnd - at, row.at, last + 1);
      last = cell.c;
      cells.push(cell);
      at = end;
    }
  }

  private one(raw: string, openLength: number, r: number, next: number): Cell {
    const open = raw.slice(0, openLength);
    const ref = attr(open, 'r');
    const c = ref ? colNumber(ref.replace(/\d+$/, '')) : next;
    const s = Number(attr(open, 's') ?? 0);
    const type = attr(open, 't') ?? 'n';
    const p = this.p;
    const v = new RegExp(`<${p}v(?:\\s[^>]*)?>([^<]*)</${p}v>`).exec(raw)?.[1];
    const is = type === 'inlineStr' ? new RegExp(`<${p}is>([\\s\\S]*)</${p}is>`).exec(raw)?.[1] : undefined;
    const value = is === undefined ? this.value(type, v) : ({ k: 's', v: richText(is, p) } as const);
    const placed = ref ? raw : withAttr(open, 'r', cellName(r, c)) + raw.slice(openLength);
    return { c, s, ...value, ...this.formula(raw, r, c), raw: placed };
  }

  private value(type: string, v: string | undefined): { k: CellKind; v: CellValue } {
    // A formula that gave an empty text has this type and nothing in its value.
    if (type === 'str') return { k: 's', v: unescapeCell(unescapeXml(v ?? '')) };
    if (v === undefined) return { k: 'z', v: null };
    if (type === 's') return { k: 's', v: this.strings()[Number(v)] ?? '' };
    if (type === 'b') return { k: 'b', v: v.trim() === '1' || v.trim() === 'true' };
    if (type === 'e') return { k: 'e', v: v.trim() };
    if (type === 'd') {
      const serial = isoSerial(v.trim(), this.date1904);
      return serial === null ? { k: 's', v } : { k: 'n', v: serial };
    }
    return v.trim() === '' ? { k: 'z', v: null } : { k: 'n', v: Number(v) };
  }

  private formula(raw: string, r: number, c: number): Pick<Cell, 'f' | 'group' | 'spill'> {
    const m = this.formulaElement(raw);
    if (!m) return { f: null, group: 0, spill: null };
    const text = unescapeXml(m.text);
    const kind = attr(m.open, 't');
    if (kind === 'array' || kind === 'dataTable') return { f: text, group: 0, spill: attr(m.open, 'ref') ?? cellName(r, c) };
    if (kind !== 'shared') return { f: text, group: 0, spill: null };
    const id = attr(m.open, 'si') ?? '';
    if (text) {
      const master = { tokens: readFormula(text, this.names), r, c, group: ++this.#groups };
      this.#masters.set(id, master);
      this.#sizes.set(master.group, 1);
      return { f: text, group: master.group, spill: null };
    }
    const master = this.#masters.get(id);
    if (master) this.#sizes.set(master.group, this.groupSize(master.group) + 1);
    return master ? { f: translateTokens(master.tokens, r - master.r, c - master.c), group: master.group, spill: null } : { f: '', group: 0, spill: null };
  }

  /** How many cells of the file use a shared formula. */
  groupSize(group: number): number {
    return this.#sizes.get(group) ?? 0;
  }

  private formulaElement(raw: string): { open: string; text: string; start: number; end: number } | null {
    const m = new RegExp(`<${this.p}f(?:\\s[^>]*?)?(?:/>|>([^<]*)</${this.p}f>)`).exec(raw);
    return m && { open: m[0].slice(0, m[0].indexOf('>') + 1), text: m[1] ?? '', start: m.index, end: m.index + m[0].length };
  }

  make(r: number, c: number, s: number, v: CellIn, old: Cell | undefined): Cell {
    const p = this.p;
    const at = cellName(r, c);
    // What the old cell said about its place and look stays; what it said about its content goes.
    let open = old ? old.raw.slice(0, old.raw.indexOf('>') + 1).replace(/\s*\/?>$/, '>') : `<${p}c>`;
    for (const name of ['t', 'cm', 'vm']) open = withAttr(open, name, null);
    open = withAttr(withAttr(open, 'r', at), 's', s === 0 ? null : s);
    const cell = (k: CellKind, value: CellValue, type: string | null, inner: string): Cell => {
      const tag = withAttr(open, 't', type);
      const raw = inner ? `${tag}${inner}</${p}c>` : `${tag.slice(0, -1)}/>`;
      return { c, s, k, v: value, f: null, group: 0, spill: null, raw };
    };
    if (v === null || v === '') return cell('z', null, null, '');
    if (typeof v === 'number') return cell('n', v, null, `<${p}v>${String(v)}</${p}v>`);
    if (typeof v === 'boolean') return cell('b', v, 'b', `<${p}v>${v ? '1' : '0'}</${p}v>`);
    if (typeof v === 'string') return cell('s', v, 'inlineStr', `<${p}is><${p}t xml:space="preserve">${escapeCell(v)}</${p}t></${p}is>`);
    const f = fileFormula(v.f);
    const spill = needsArray(readFormula(f, this.names), this.names) ? at : null;
    return { ...cell('z', null, null, this.formulaText(f, spill)), f, spill };
  }

  /** A cell that holds an error itself, not as the result of a formula. */
  makeError(r: number, old: Cell, v: string): Cell {
    return this.withResult(this.make(r, old.c, old.s, 0, old), 'e', v);
  }

  private formulaText(f: string, spill: string | null, open = `<${this.p}f>`): string {
    let tag = open.replace(/\s*\/>$/, '>');
    for (const name of ['si', 'ref', 't']) tag = withAttr(tag, name, null);
    if (spill !== null) tag = withAttr(withAttr(tag, 't', 'array'), 'ref', spill);
    return `${tag}${escapeText(f)}</${this.p}f>`;
  }

  place(cell: Cell, r: number, c: number): Cell {
    const at = cellName(r, c);
    const end = cell.raw.indexOf('>') + 1;
    const next = { ...cell, c, raw: withAttr(cell.raw.slice(0, end), 'r', at) + cell.raw.slice(end) };
    const box = cell.spill === null ? null : parseBox(cell.spill);
    return box && box.r1 === box.r2 && box.c1 === box.c2 ? this.withFormula(next, cell.f ?? '', at) : next;
  }

  /** The cell with its formula written another way; its look and its saved result stay. */
  withFormula(cell: Cell, f: string, spill = cell.spill): Cell {
    const m = this.formulaElement(cell.raw);
    const raw = m ? cell.raw.slice(0, m.start) + this.formulaText(f, spill, m.open) + cell.raw.slice(m.end) : cell.raw;
    return { ...cell, f, group: 0, spill, raw };
  }

  withLook(cell: Cell, s: number): Cell {
    const end = cell.raw.indexOf('>') + 1;
    return { ...cell, s, raw: withAttr(cell.raw.slice(0, end), 's', s === 0 ? null : s) + cell.raw.slice(end) };
  }

  /** The cell with another saved result for its formula, null for none. */
  withResult(cell: Cell, k: CellKind, v: CellValue): Cell {
    const p = this.p;
    const end = cell.raw.indexOf('>') + 1;
    const type = k === 's' ? 'str' : k === 'b' ? 'b' : k === 'e' ? 'e' : null;
    const open = withAttr(cell.raw.slice(0, end), 't', type);
    const body = cell.raw.slice(end).replace(new RegExp(`<${p}v(?:\\s[^>]*)?(?:/>|>[^<]*</${p}v>)`), '');
    const text = typeof v === 'boolean' ? (v ? '1' : '0') : typeof v === 'string' ? escapeCell(v) : String(v);
    const at = this.formulaElement(body)?.end ?? 0;
    const value = v === null ? '' : `<${p}v>${text}</${p}v>`;
    return { ...cell, k, v, raw: open + body.slice(0, at) + value + body.slice(at) };
  }

  blank(n: number): Row {
    return new Row(this, { at: n, raw: null, open: `<${this.p}row r="${String(n)}">`, width: 0, formulas: false, hidden: false, count: 0 }, []);
  }

  write(row: Row, n: number): string {
    const p = this.p;
    const open = withAttr(withAttr(row.open, 'spans', null), 'r', n).replace(/\s*\/?>$/, '');
    const cells = row.cells.map((cell) => (row.at === n ? cell : this.place(cell, n, cell.c)).raw).join('');
    return cells ? `${open}>${cells}</${p}row>` : `${open}/>`;
  }
}
