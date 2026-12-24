import { GROUP_MAX, LINKS_MAX, LINK_LABEL_MAX, NODES_MAX, NODE_LABEL_MAX, TILE_NAME_MAX, oneLine, type Diagram, type DiagramLink, type DiagramNode } from './types';

/** Why a block was not drawn: another kind of Mermaid, a line that does not read, no boxes, or too many. */
export type MermaidProblem = 'kind' | 'shape' | 'empty' | 'too_large';
/** `dropped` counts the style, class and click lines that were left out. */
export type MermaidRead = { ok: true; diagram: Diagram; title: string; dropped: number } | { ok: false; problem: MermaidProblem };

/** Longest text read, in characters. */
const TEXT_MAX = 100_000;
const ID_MAX = 40;

type Shape = DiagramNode['shape'];
/** Longest openers first. Each Mermaid shape becomes the nearest of our five. */
const SHAPES: readonly { open: string; close: readonly string[]; shape: Shape }[] = [
  { open: '(((', close: [')))'], shape: 'circle' },
  { open: '((', close: ['))'], shape: 'circle' },
  { open: '([', close: ['])'], shape: 'round' },
  { open: '[(', close: [')]'], shape: 'store' },
  { open: '[[', close: [']]'], shape: 'box' },
  { open: '[/', close: ['/]', '\\]'], shape: 'box' },
  { open: '[\\', close: ['\\]', '/]'], shape: 'box' },
  { open: '{{', close: ['}}'], shape: 'box' },
  { open: '[', close: [']'], shape: 'box' },
  { open: '(', close: [')'], shape: 'round' },
  { open: '{', close: ['}'], shape: 'decision' },
  { open: '>', close: [']'], shape: 'box' },
];

const HEADER = /(?:graph|flowchart(?:-elk)?)(?=[\s;]|$)/y;
const DIRECTION = /[ \t]+(TB|TD|BT|RL|LR)\b/y;
const LEFT_OUT = /(?:style|classDef|class|click|linkStyle|accTitle|accDescr)(?=[\s:])/y;
const INNER_DIRECTION = /direction[ \t]+(?:TB|TD|BT|RL|LR)\b/y;
const SUBGRAPH = /subgraph(?=[\s;]|$)/y;
const END = /end(?=[\s;]|$)/y;
const CLASS_MARK = /:::[\w-]+/y;
/** An o or x that ends or starts a link, not the first letter of a box. */
const ROUND_START = /[ox](?=--|==|-\.)/y;
const ROUND_END = /[ox](?=[\s|]|$)/y;
const ID_CHAR = /[^\s[\](){}<>|&;"'@%=-]/;

const NAMED: Readonly<Record<string, string>> = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: ' ' };

/** Words from a label: breaks become spaces, tags go, and written-out characters are read. */
function words(raw: string, max: number): string {
  const inner = raw.length > 1 && raw.startsWith('`') && raw.endsWith('`') ? raw.slice(1, -1) : raw;
  const plain = inner
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-z!][^<>]*>/gi, '')
    .replace(/(?:&#?|#)(\w{1,8});/g, (whole, code: string) => {
      if (!/^\d+$/.test(code)) return NAMED[code] ?? whole;
      const n = Number(code);
      return n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    });
  return oneLine(plain, max);
}

class Unread extends Error {
  constructor(readonly problem: MermaidProblem) {
    super(problem);
  }
}

/** Reads one text from start to end. It goes back only to try a shorter opener on the same label. */
class Reader {
  #at = 0;
  #dropped = 0;
  #title = '';
  #direction: Diagram['direction'] = 'down';
  readonly #nodes = new Map<string, DiagramNode>();
  readonly #named = new Set<string>();
  readonly #ids = new Set<string>();
  readonly #links: DiagramLink[] = [];
  /** Subgraph titles by id, and the ones open now. */
  readonly #groups = new Map<string, string>();
  readonly #open: string[] = [];

  constructor(readonly text: string) {}

  read(): Extract<MermaidRead, { ok: true }> {
    this.#frontMatter();
    this.#blank();
    if (this.#at >= this.text.length) throw new Unread('empty');
    if (this.#match(HEADER) === null) throw new Unread('kind');
    const way = this.#match(DIRECTION)?.trim();
    this.#direction = way === 'LR' || way === 'RL' ? 'right' : 'down';
    for (this.#blank(); this.#at < this.text.length; this.#blank()) this.#statement();
    if (this.#nodes.size === 0) throw new Unread('empty');
    // A link to a subgraph is drawn as a link to a box with its title.
    for (const [raw, node] of this.#nodes) if (!this.#named.has(raw)) node.label = this.#groups.get(raw) ?? node.label;
    return { ok: true, title: this.#title, dropped: this.#dropped, diagram: { kind: 'diagram', direction: this.#direction, nodes: [...this.#nodes.values()], links: this.#links } };
  }

  #frontMatter(): void {
    const start = this.text.search(/\S/);
    if (start < 0 || !/^---[ \t]*\r?\n/.test(this.text.slice(start, start + 80))) return;
    let at = this.text.indexOf('\n', start) + 1;
    while (at > 0 && at < this.text.length) {
      const next = this.text.indexOf('\n', at);
      const line = this.text.slice(at, next < 0 ? this.text.length : next).trimEnd();
      at = next + 1;
      if (line === '---') {
        this.#at = next < 0 ? this.text.length : at;
        return;
      }
      if (line.startsWith('title:')) this.#title = words(line.slice(6).trim().replace(/^(["'])(.*)\1$/, '$2'), TILE_NAME_MAX);
    }
  }

  #statement(): void {
    if (this.#match(LEFT_OUT) !== null) {
      this.#dropped++;
      this.#spaces();
      if (this.text[this.#at] === '{') this.#skipTo('}');
      this.#restOfStatement();
    } else if (this.#match(SUBGRAPH) !== null) this.#subgraph(this.#restOfStatement().trim());
    else if (this.#match(END) !== null) this.#open.pop();
    else if (this.#match(INNER_DIRECTION) === null) this.#chain();
  }

  #subgraph(head: string): void {
    const bracket = head.startsWith('"') || !head.endsWith(']') ? -1 : head.indexOf('[');
    const title = (bracket < 0 ? head : head.slice(bracket + 1, -1)).trim().replace(/^"([^"]*)"$/, '$1');
    const id = bracket < 0 ? title : head.slice(0, bracket).trim();
    const name = words(title, GROUP_MAX) || oneLine(id, GROUP_MAX);
    if (id !== '') this.#groups.set(id, name);
    this.#open.push(name);
  }

  /** `a & b --> c -- text --> d`, to the end of the line. */
  #chain(): void {
    let from = this.#boxes();
    for (;;) {
      this.#spaces();
      if (this.#atEnd()) return;
      const link = this.#link();
      this.#blank();
      const to = this.#boxes();
      if (link) {
        if (this.#links.length + from.length * to.length > LINKS_MAX) throw new Unread('too_large');
        for (const a of from) for (const b of to) this.#links.push({ ...link.ends, from: link.back ? b : a, to: link.back ? a : b });
      }
      from = to;
    }
  }

  #boxes(): string[] {
    const ids = [this.#box()];
    for (;;) {
      this.#spaces();
      if (this.text[this.#at] !== '&') return ids;
      this.#at++;
      this.#spaces();
      ids.push(this.#box());
    }
  }

  #box(): string {
    const start = this.#at;
    for (;;) {
      const ch = this.text[this.#at] ?? ' ';
      if (this.text.startsWith(':::', this.#at)) break;
      if (!ID_CHAR.test(ch) && !(ch === '-' && this.#at > start && /[\w]/.test(this.text[this.#at + 1] ?? ' '))) break;
      this.#at++;
    }
    if (this.#at === start) throw new Unread('shape');
    const raw = this.text.slice(start, this.#at);
    const node = this.#nodes.get(raw) ?? this.#newBox(raw);
    const drawn = this.#shape();
    if (drawn) {
      this.#named.add(raw);
      node.label = words(drawn.label, NODE_LABEL_MAX);
      node.shape = drawn.shape;
    }
    if (this.#match(CLASS_MARK) !== null) this.#dropped++;
    const group = this.#open.at(-1);
    if (node.group === undefined && group) node.group = group;
    return node.id;
  }

  #newBox(raw: string): DiagramNode {
    if (this.#nodes.size >= NODES_MAX) throw new Unread('too_large');
    const plain = raw.replace(/[^\w-]/g, '_').slice(0, ID_MAX - 4);
    const base = /[A-Za-z0-9]/.test(plain) ? plain : `n${String(this.#nodes.size + 1)}`;
    let id = base;
    for (let n = 2; this.#ids.has(id); n++) id = `${base}_${String(n)}`;
    this.#ids.add(id);
    const node: DiagramNode = { id, label: oneLine(raw, NODE_LABEL_MAX), shape: 'box' };
    this.#nodes.set(raw, node);
    return node;
  }

  #shape(): { label: string; shape: Shape } | null {
    const start = this.#at;
    let opened = false;
    for (const { open, close, shape } of SHAPES) {
      if (!this.text.startsWith(open, start)) continue;
      opened = true;
      for (const closer of close) {
        this.#at = start + open.length;
        const label = this.#label(closer);
        if (label !== null) return { label, shape };
      }
    }
    if (opened) throw new Unread('shape');
    return null;
  }

  /** The text up to `closer`, in quotes or on one line. Null when it does not end that way. */
  #label(closer: string): string | null {
    const from = this.#at;
    this.#spaces();
    if (this.text[this.#at] === '"') {
      const quoted = this.#quoted();
      this.#spaces();
      if (quoted === null || !this.text.startsWith(closer, this.#at)) return null;
      this.#at += closer.length;
      return quoted;
    }
    const outer = closer.slice(-1);
    const first = this.#onLine(outer, from);
    const end = first - closer.indexOf(outer);
    if (first < 0 || end < from || !this.text.startsWith(closer, end)) return null;
    this.#at = end + closer.length;
    return this.text.slice(from, end);
  }

  #quoted(): string | null {
    const end = this.text.indexOf('"', this.#at + 1);
    if (end < 0) return null;
    const inner = this.text.slice(this.#at + 1, end);
    this.#at = end + 1;
    return inner;
  }

  /** A link and its label. Null for one Mermaid does not draw (~~~); `back` when its only head is at the start. */
  #link(): { ends: Omit<DiagramLink, 'from' | 'to'>; back: boolean } | null {
    if (this.text.startsWith('~~~', this.#at)) {
      this.#run('~');
      this.#dropped++;
      return null;
    }
    const start = this.text[this.#at] === '<' ? '<' : this.#match(ROUND_START);
    if (start === '<') this.#at++;
    const { line, label: inside } = this.#line();
    const end = this.text[this.#at] === '>' ? '>' : this.#match(ROUND_END);
    if (end === '>') this.#at++;
    this.#spaces();
    const label = words((this.text[this.#at] === '|' ? this.#barred() : inside) ?? '', LINK_LABEL_MAX);
    const arrow = start === null ? (end === null ? 'none' : 'end') : end === null ? 'end' : 'both';
    return { ends: { line, arrow, ...(label !== '' && { label }) }, back: start !== null && end === null };
  }

  /** The strokes, with the words written between them: `-- yes --`, `-. yes .-`, `== yes ==`. */
  #line(): { line: DiagramLink['line']; label: string | null } {
    if (this.text.startsWith('-.', this.#at)) {
      this.#at++;
      this.#run('.');
      if (this.text[this.#at] === '-') {
        this.#at++;
        return { line: 'dashed', label: null };
      }
      return { line: 'dashed', label: this.#between('.-', () => { this.#run('.'); this.#at++; }) };
    }
    const stroke = this.text[this.#at] === '=' ? '=' : '-';
    const line = stroke === '=' ? 'thick' : 'solid';
    const length = this.#run(stroke);
    if (length < 2) throw new Unread('shape');
    if (length > 2 || this.text[this.#at] === '>' || (/[ox]/.test(this.text[this.#at] ?? '') && /[\s|]/.test(this.text[this.#at + 1] ?? ' '))) return { line, label: null };
    return { line, label: this.#between(stroke.repeat(2), () => this.#run(stroke)) };
  }

  #between(closer: string, close: () => void): string {
    this.#spaces();
    let label: string | null;
    if (this.text[this.#at] === '"') {
      label = this.#quoted();
      this.#spaces();
      if (label === null || !this.text.startsWith(closer, this.#at)) throw new Unread('shape');
    } else {
      const end = this.#onLine(closer, this.#at);
      if (end < 0) throw new Unread('shape');
      label = this.text.slice(this.#at, end);
      this.#at = end;
    }
    close();
    return label;
  }

  /** `|yes|` after a link. */
  #barred(): string {
    this.#at++;
    const label = this.#label('|');
    if (label === null) throw new Unread('shape');
    return label;
  }

  // ------------------------------------------------------------------ moving along

  #match(pattern: RegExp): string | null {
    pattern.lastIndex = this.#at;
    const found = pattern.exec(this.text);
    if (!found) return null;
    this.#at = pattern.lastIndex;
    return found[0];
  }

  #run(ch: string): number {
    const start = this.#at;
    while (this.text[this.#at] === ch) this.#at++;
    return this.#at - start;
  }

  #spaces(): void {
    while (this.text[this.#at] === ' ' || this.text[this.#at] === '\t') this.#at++;
  }

  /** Spaces, line breaks, semicolons and comments. */
  #blank(): void {
    for (;;) {
      if (this.text.startsWith('%%{', this.#at)) this.#skipTo('}%%');
      else if (this.text.startsWith('%%', this.#at)) this.#skipTo('\n');
      else if (/[\s;]/.test(this.text[this.#at] ?? '')) this.#at++;
      else return;
    }
  }

  #skipTo(end: string): void {
    const found = this.text.indexOf(end, this.#at);
    this.#at = found < 0 ? this.text.length : found + end.length;
  }

  /** Whether the line, or the statement, ends here. */
  #atEnd(): boolean {
    return this.#at >= this.text.length || /[\r\n;]/.test(this.text[this.#at] ?? '') || this.text.startsWith('%%', this.#at);
  }

  /** The rest of the line, or up to a semicolon outside quotes. */
  #restOfStatement(): string {
    const start = this.#at;
    let quoted = false;
    for (; this.#at < this.text.length; this.#at++) {
      const ch = this.text[this.#at];
      if (ch === '\n' || (ch === ';' && !quoted)) break;
      if (ch === '"') quoted = !quoted;
    }
    return this.text.slice(start, this.#at);
  }

  /** Where `find` stands on this line, or -1. */
  #onLine(find: string, from: number): number {
    for (let i = from; i < this.text.length && this.text[i] !== '\n'; i++) if (this.text.startsWith(find, i)) return i;
    return -1;
  }
}

/**
 * Reads the flowcharts bots write in Mermaid into boxes and links. Positions, styles, classes and
 * click lines are left out, a subgraph's title becomes the group of its boxes, and labels are plain
 * words. Any other kind of Mermaid, or a line that does not read, is refused with its reason, and
 * the reply shows the text instead.
 */
export function readMermaid(text: string): MermaidRead {
  if (text.length > TEXT_MAX) return { ok: false, problem: 'too_large' };
  try {
    return new Reader(text).read();
  } catch (error) {
    if (error instanceof Unread) return { ok: false, problem: error.problem };
    throw error;
  }
}
