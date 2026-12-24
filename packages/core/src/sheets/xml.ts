/**
 * Just enough XML to read the small parts of a workbook and to change one place in them: every
 * element knows where it stands in the text, so an edit is a cut in that text and the rest stays as
 * it was written.
 */

export interface XmlNode {
  /** Its name without a prefix. */
  readonly name: string;
  /** The whole opening tag, `<c r="A1">`. */
  readonly open: string;
  readonly start: number;
  readonly end: number;
  /** Between the tags; both are `end` for `<c/>`. */
  readonly innerStart: number;
  readonly innerEnd: number;
  readonly children: readonly XmlNode[];
}

const TAG = /<(?:!--[\s\S]*?--|!\[CDATA\[[\s\S]*?\]\]|\?[\s\S]*?\?|(\/?)([^\s/>=!?<]+)((?:\s+[^\s/>=<]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?))>/g;

/** The document's root, or null when the text is not whole XML or declares a document type. */
export function parseXml(text: string): XmlNode | null {
  interface Open {
    readonly node: XmlNode & { end: number; innerEnd: number };
    readonly tag: string;
    readonly children: XmlNode[];
  }
  const stack: Open[] = [];
  let root: XmlNode | null = null;
  let at = 0;
  TAG.lastIndex = 0;
  for (;;) {
    const next = text.indexOf('<', at);
    if (next < 0) break;
    TAG.lastIndex = next;
    const m = TAG.exec(text);
    if (!m || m.index !== next) return null;
    at = next + m[0].length;
    const tag = m[2];
    if (tag === undefined) continue;
    if (m[1]) {
      const top = stack.pop();
      if (!top || top.tag !== tag) return null;
      top.node.innerEnd = next;
      top.node.end = at;
      continue;
    }
    if (root && stack.length === 0) return null;
    const children: XmlNode[] = [];
    const node = { name: tag.slice(tag.indexOf(':') + 1), open: m[0], start: next, end: at, innerStart: at, innerEnd: at, children };
    stack.at(-1)?.children.push(node);
    root ??= node;
    if (!m[4]) stack.push({ node, tag, children });
  }
  return stack.length === 0 ? root : null;
}

export const child = (node: XmlNode | null | undefined, name: string): XmlNode | undefined => node?.children.find((c) => c.name === name);

export const childrenOf = (node: XmlNode | null | undefined, name: string): XmlNode[] => node?.children.filter((c) => c.name === name) ?? [];

/** Every element below `node`, in the order of the text. */
export function* below(node: XmlNode): Generator<XmlNode> {
  for (const c of node.children) {
    yield c;
    yield* below(c);
  }
}

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function unescapeXml(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/g, (all, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (name) return NAMED[name] ?? all;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

export const escapeText = (text: string): string => text.replace(/[&<>]/g, (ch) => (ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : '&gt;'));

export const escapeAttr = (text: string): string => escapeText(text).replaceAll('"', '&quot;').replace(/[\t\n\r]/g, (ch) => `&#${String(ch.charCodeAt(0))};`);

const attrPatterns = new Map<string, RegExp>();

/** Finds ` name="value"` in an opening tag; `name` may carry a prefix. */
function attrPattern(name: string): RegExp {
  let re = attrPatterns.get(name);
  if (!re) {
    re = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
    attrPatterns.set(name, re);
  }
  return re;
}

export function attr(open: string, name: string): string | undefined {
  const m = attrPattern(name).exec(open);
  return m ? unescapeXml(m[1] ?? m[2] ?? '') : undefined;
}

/** The opening tag with one attribute set, or taken away when `value` is null. */
export function withAttr(open: string, name: string, value: string | number | null): string {
  const m = attrPattern(name).exec(open);
  if (value === null) return m ? open.slice(0, m.index) + open.slice(m.index + m[0].length) : open;
  if (m && unescapeXml(m[1] ?? m[2] ?? '') === String(value)) return open;
  const text = ` ${name}="${escapeAttr(String(value))}"`;
  if (m) return open.slice(0, m.index) + text + open.slice(m.index + m[0].length);
  const end = open.endsWith('/>') ? open.length - 2 : open.length - 1;
  return open.slice(0, end).trimEnd() + text + open.slice(end);
}

export const isTrue = (value: string | undefined): boolean => value === '1' || value === 'true';

/** The relationship an element points at: the `id` attribute that carries a prefix. */
export const relationId = (open: string): string | undefined => attr(open, '[^\\s/>=:]+:id');

/** Cuts collected against one text and made together. A cut inside a longer one goes with it. */
export class XmlEdits {
  readonly #cuts: { start: number; end: number; text: string }[] = [];

  constructor(private readonly text: string) {}

  replace(start: number, end: number, text: string): void {
    this.#cuts.push({ start, end, text });
  }

  remove(node: XmlNode): void {
    this.replace(node.start, node.end, '');
  }

  open(node: XmlNode, open: string): void {
    if (open !== node.open) this.replace(node.start, node.start + node.open.length, open);
  }

  /** Replaces what stands between a node's tags. */
  inner(node: XmlNode, text: string): void {
    if (node.innerStart === node.end) {
      const name = /^<([^\s/>]+)/.exec(node.open)?.[1] ?? '';
      this.replace(node.start, node.end, `${node.open.slice(0, -2).trimEnd()}>${text}</${name}>`);
    } else if (this.text.slice(node.innerStart, node.innerEnd) !== text) this.replace(node.innerStart, node.innerEnd, text);
  }

  toString(): string {
    if (this.#cuts.length === 0) return this.text;
    let out = '';
    let at = 0;
    for (const cut of this.#cuts.sort((a, b) => a.start - b.start || a.end - b.end)) {
      if (cut.start < at) continue;
      out += this.text.slice(at, cut.start) + cut.text;
      at = cut.end;
    }
    return out + this.text.slice(at);
  }
}

/** The prefix of the root element, `x:` in `<x:worksheet>`, or ''. */
export const prefixOf = (root: XmlNode): string => /^<([^\s/>:]+:)/.exec(root.open)?.[1] ?? '';
