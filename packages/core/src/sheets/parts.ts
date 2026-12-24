import { isUtf8 } from 'node:buffer';
import { attr, childrenOf, escapeAttr, parseXml, relationId, withAttr, XmlEdits, type XmlNode } from './xml.js';

export interface Relation {
  readonly id: string;
  /** The last word of its type address, `worksheet`, which the strict and the usual form share. */
  readonly type: string;
  /** The part it points at by its full name, or the address when it is outside the file. */
  readonly target: string;
  readonly external: boolean;
}

const CONTENT_TYPES = '[Content_Types].xml';
export const WORKBOOK_RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const relsName = (part: string): string => part.replace(/([^/]*)$/, '_rels/$1.rels');

function resolve(part: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const out = part.split('/').slice(0, -1);
  for (const step of target.split('/')) {
    if (step === '..') out.pop();
    else if (step !== '.') out.push(step);
  }
  return out.join('/');
}

/** What is known about an opened file's own parts, kept once for every version of it. */
interface Origin {
  readonly parts: ReadonlyMap<string, Buffer>;
  readonly texts: Map<string, string | null>;
  readonly trees: Map<string, { text: string; root: XmlNode | null }>;
}

/** The parts of a file with some of them changed. A change gives a new `Parts`; this one stays as it is. */
export class Parts {
  private constructor(
    private readonly origin: Origin,
    private readonly changed: ReadonlyMap<string, string | null>,
  ) {}

  static of(parts: ReadonlyMap<string, Buffer>): Parts {
    return new Parts({ parts, texts: new Map(), trees: new Map() }, new Map());
  }

  has(name: string): boolean {
    const next = this.changed.get(name);
    return next === undefined ? this.origin.parts.has(name) : next !== null;
  }

  names(): string[] {
    const kept = [...this.origin.parts.keys()].filter((n) => this.has(n));
    return [...kept, ...[...this.changed].flatMap(([n, text]) => (text !== null && !this.origin.parts.has(n) ? [n] : []))];
  }

  /** A part's text, or null when it is missing or not UTF-8. */
  text(name: string): string | null {
    const next = this.changed.get(name);
    if (next !== undefined) return next;
    let text = this.origin.texts.get(name);
    if (text === undefined) {
      const bytes = this.origin.parts.get(name);
      text = bytes && isUtf8(bytes) ? bytes.toString('utf8') : null;
      this.origin.texts.set(name, text);
    }
    return text;
  }

  /** A part's root element, or null when it is missing or not whole XML. */
  root(name: string): XmlNode | null {
    const text = this.text(name);
    if (text === null) return null;
    const known = this.origin.trees.get(name);
    if (known?.text === text) return known.root;
    const root = parseXml(text);
    this.origin.trees.set(name, { text, root });
    return root;
  }

  with(changes: Iterable<readonly [string, string | null]>): Parts {
    const next = new Map(this.changed);
    for (const [name, text] of changes) next.set(name, text);
    return new Parts(this.origin, next);
  }

  /** The parts that differ from the file, null for the ones taken out. */
  changes(): ReadonlyMap<string, string | null> {
    return new Map([...this.changed].filter(([name, text]) => (text === null ? this.origin.parts.has(name) : text !== this.original(name))));
  }

  private original(name: string): string | null {
    return new Parts(this.origin, new Map()).text(name);
  }

  relations(part: string): Relation[] {
    return childrenOf(this.root(relsName(part)), 'Relationship').map(({ open }) => {
      const external = attr(open, 'TargetMode') === 'External';
      const target = attr(open, 'Target') ?? '';
      return { id: attr(open, 'Id') ?? '', type: (attr(open, 'Type') ?? '').split('/').at(-1) ?? '', target: external ? target : resolve(part, target), external };
    });
  }

  /** The part an element of `part` points at through its relationship. */
  related(part: string, node: XmlNode): string | undefined {
    const id = relationId(node.open);
    return id === undefined ? undefined : this.relations(part).find((r) => r.id === id && !r.external)?.target;
  }

  /** Adds a part and says what kind it is. */
  add(name: string, contentType: string, text: string): Parts {
    const types = this.text(CONTENT_TYPES) ?? '';
    const entry = `<Override PartName="${escapeAttr(`/${name}`)}" ContentType="${contentType}"/>`;
    return this.with([[name, text], [CONTENT_TYPES, types.replace(/(<\/(?:[^\s/>:]+:)?Types>\s*)$/, `${entry}$1`)]]);
  }

  /** Takes parts out together with their kind and their own relationships. */
  remove(names: Iterable<string>): Parts {
    const gone = new Set([...names].flatMap((name) => (this.has(relsName(name)) ? [name, relsName(name)] : [name])));
    const root = this.root(CONTENT_TYPES);
    const edits = new XmlEdits(this.text(CONTENT_TYPES) ?? '');
    for (const node of childrenOf(root, 'Override')) if (gone.has((attr(node.open, 'PartName') ?? '').replace(/^\//, ''))) edits.remove(node);
    return this.with([[CONTENT_TYPES, edits.toString()], ...[...gone].map((name) => [name, null] as const)]);
  }

  /** Points `part` at another part and gives back the relationship's id. */
  relate(part: string, type: string, target: string): { parts: Parts; id: string } {
    const name = relsName(part);
    const text = this.text(name) ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    const used = new Set(this.relations(part).map((r) => r.id));
    let n = used.size + 1;
    while (used.has(`rId${String(n)}`)) n++;
    const id = `rId${String(n)}`;
    const entry = `<Relationship Id="${id}" Type="${WORKBOOK_RELATIONS}/${type}" Target="${escapeAttr(`/${target}`)}"/>`;
    const closed = text.replace(/<((?:[^\s/>:]+:)?Relationships)([^>]*)\/>\s*$/, '<$1$2></$1>');
    return { id, parts: this.with([[name, closed.replace(/(<\/(?:[^\s/>:]+:)?Relationships>\s*)$/, `${entry}$1`)]]) };
  }

  /** Drops the relationships of `part` that `gone` picks. */
  unrelate(part: string, gone: (relation: Relation) => boolean): Parts {
    const name = relsName(part);
    const nodes = childrenOf(this.root(name), 'Relationship');
    const edits = new XmlEdits(this.text(name) ?? '');
    for (const [i, relation] of this.relations(part).entries()) if (gone(relation) && nodes[i]) edits.remove(nodes[i]);
    return this.with([[name, edits.toString()]]);
  }

  /** The links of `part` to places in this file (`#Plan!B3`), each given to `change` without its mark. */
  relink(part: string, change: (place: string) => string): Parts {
    const name = relsName(part);
    const edits = new XmlEdits(this.text(name) ?? '');
    for (const node of childrenOf(this.root(name), 'Relationship')) {
      const target = attr(node.open, 'Target') ?? '';
      if (target.startsWith('#')) edits.open(node, withAttr(node.open, 'Target', `#${change(target.slice(1))}`));
    }
    const text = edits.toString();
    return text === (this.text(name) ?? '') ? this : this.with([[name, text]]);
  }

  /** Every part that can be reached from the file's own relationships. */
  reachable(): Set<string> {
    const seen = new Set<string>();
    const walk = (part: string) => {
      for (const { target, external } of this.relations(part)) {
        if (external || seen.has(target) || !this.has(target)) continue;
        seen.add(target);
        walk(target);
      }
    };
    walk('');
    return seen;
  }
}
