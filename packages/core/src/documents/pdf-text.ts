import { inflateSync } from 'node:zlib';

/**
 * The words a PDF shows, read from its content streams. Handles the plain literal strings
 * Majarra's own writer uses and the font-coded hex strings Chromium's print writes: those are
 * turned back into text through each font's ToUnicode map, and marked content that carries its
 * own ActualText (Chromium does this for Arabic letters) or is marked ReversedChars (right-to-left
 * text drawn in visual order) is read the way it was written. Nothing in the file is run.
 */

interface PdfObject {
  readonly dict: string;
  readonly stream?: Buffer;
}

/** The objects in a PDF by number, with their streams undecoded. Later copies win, as in an update. */
function objects(buf: Buffer): Map<number, PdfObject> {
  const body = buf.toString('latin1');
  const found = new Map<number, PdfObject>();
  let integers: Map<string, number> | null = null;
  const lengthOf = (dict: string): number | null =>
    streamLength(dict, () => (integers ??= integerObjects(body)));
  const header = /(?:^|[\r\n\s])(\d+)\s+\d+\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = header.exec(body)) !== null) {
    const num = Number(m[1]);
    const start = m.index + m[0].length;
    const at = objectEnd(body, start);
    if (!at) break;
    if (!at.stream) {
      found.set(num, { dict: body.slice(start, at.index) });
      header.lastIndex = at.end;
      continue;
    }
    const dict = body.slice(start, at.index);
    const dataStart = at.end;
    // Read the stream by its length, so its bytes are never taken for endstream or endobj.
    const length = lengthOf(dict);
    let dataEnd = length === null ? -1 : dataStart + length;
    if (dataEnd < dataStart || !/^\s*endstream/.test(body.slice(dataEnd, dataEnd + 32))) dataEnd = body.indexOf('endstream', dataStart);
    if (dataEnd < 0) {
      header.lastIndex = dataStart;
      continue;
    }
    found.set(num, { dict, stream: buf.subarray(dataStart, dataEnd) });
    const close = body.indexOf('endobj', dataEnd);
    header.lastIndex = close < 0 ? dataEnd : close + 'endobj'.length;
  }
  return found;
}

const LINE_END = /[\r\n]/g;
// PDF white space (NUL, tab, line feed, form feed, carriage return, space) and delimiters.
const DELIMITERS = new Set(['\0', '\t', '\n', '\f', '\r', ' ', '(', ')', '<', '>', '[', ']', '{', '}', '/', '%']);
const isDelimiter = (c: string | undefined): boolean => c === undefined || DELIMITERS.has(c);

/**
 * Where an object's body ends: at its `stream` keyword (with the line end after it) or at
 * `endobj`. Literal strings, hex strings, names and comments are stepped over, so a title that
 * holds the word "stream" or a resource named `/stream` is never taken for one.
 */
function objectEnd(body: string, from: number): { index: number; end: number; stream: boolean } | null {
  let i = from;
  while (i < body.length) {
    const c = body[i];
    if (c === '(') {
      // A literal string: balanced parentheses, with backslash escapes.
      let depth = 0;
      for (; i < body.length; i++) {
        const d = body[i];
        if (d === '\\') i++;
        else if (d === '(') depth++;
        else if (d === ')' && --depth === 0) break;
      }
      i++;
      continue;
    }
    if (c === '%') {
      LINE_END.lastIndex = i;
      if (!LINE_END.exec(body)) return null;
      i = LINE_END.lastIndex - 1;
      continue;
    }
    if (c === '<') {
      if (body[i + 1] === '<') {
        i += 2;
        continue;
      }
      const close = body.indexOf('>', i + 1);
      if (close < 0) return null;
      i = close + 1;
      continue;
    }
    if (c === '/') {
      // A name such as /stream: its letters are never a keyword.
      i++;
      while (i < body.length && !isDelimiter(body[i])) i++;
      continue;
    }
    if (isDelimiter(body[i - 1])) {
      if (body.startsWith('endobj', i) && isDelimiter(body[i + 6])) return { index: i, end: i + 6, stream: false };
      if (body.startsWith('stream', i)) {
        let end = i + 6;
        if (body[end] === '\r') end++;
        if (body[end] === '\n') return { index: i, end: end + 1, stream: true };
      }
    }
    i++;
  }
  return null;
}

/** A stream's /Length: given in its dictionary, or (as many writers do) in an object it refers to. */
function streamLength(dict: string, integers: () => Map<string, number>): number | null {
  // The \b stops "10 0 R" from being read as a direct length of 1.
  const direct = /\/Length\s+(\d+)\b(?!\s+\d+\s+R)/.exec(dict);
  if (direct) return Number(direct[1]);
  const indirect = /\/Length\s+(\d+)\s+(\d+)\s+R/.exec(dict);
  if (!indirect) return null;
  return integers().get(`${indirect[1] ?? ''} ${indirect[2] ?? ''}`) ?? null;
}

/** Objects that hold just a whole number ("12 0 obj 3456 endobj"), by "number generation". Read once. */
function integerObjects(body: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of body.matchAll(/(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\s*(\d+)\s*endobj/g)) {
    out.set(`${m[1] ?? ''} ${m[2] ?? ''}`, Number(m[3]));
  }
  return out;
}

/** A stream's bytes, inflated when Flate-encoded; null for any other filter or a bad stream. */
function decoded(obj: PdfObject | undefined, budget: { left: number }): Buffer | null {
  if (!obj?.stream || budget.left <= 0) return null;
  if (/\/FlateDecode/.test(obj.dict)) {
    try {
      const out = inflateSync(obj.stream, { maxOutputLength: Math.min(10 * 1024 * 1024, budget.left) });
      budget.left -= out.length;
      return out;
    } catch {
      return null;
    }
  }
  if (/\/Filter/.test(obj.dict)) return null;
  budget.left -= obj.stream.length;
  return obj.stream;
}

const ref = (dict: string, key: string): number | null => {
  const m = new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R`).exec(dict);
  return m ? Number(m[1]) : null;
};

/** UTF-16BE hex (as ToUnicode maps and ActualText use) to text. */
function utf16(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  const units: number[] = [];
  for (let i = 0; i + 4 <= clean.length; i += 4) units.push(parseInt(clean.slice(i, i + 4), 16));
  return String.fromCharCode(...units);
}

interface CMap {
  readonly bytes: number;
  readonly map: Map<number, string>;
}

/** A ToUnicode CMap: its code width and code-to-text entries (bfchar and bfrange). */
function readCMap(text: string): CMap {
  const space = /<([0-9a-fA-F]+)>\s*<[0-9a-fA-F]+>/.exec(/begincodespacerange([^]*?)endcodespacerange/.exec(text)?.[1] ?? '');
  const bytes = space ? Math.max(1, Math.ceil((space[1]?.length ?? 4) / 2)) : 2;
  const map = new Map<number, string>();
  for (const block of text.matchAll(/beginbfchar([^]*?)endbfchar/g)) {
    for (const e of (block[1] ?? '').matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(parseInt(e[1] ?? '0', 16), utf16(e[2] ?? ''));
  }
  for (const block of text.matchAll(/beginbfrange([^]*?)endbfrange/g)) {
    for (const e of (block[1] ?? '').matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const lo = parseInt(e[1] ?? '0', 16);
      const hi = Math.min(parseInt(e[2] ?? '0', 16), lo + 0xffff);
      const dest = e[3] ?? '';
      if (dest.startsWith('[')) {
        const list = [...dest.matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => utf16(x[1] ?? ''));
        for (let c = lo; c <= hi && c - lo < list.length; c++) map.set(c, list[c - lo] ?? '');
      } else {
        const base = utf16(dest.slice(1, -1));
        const last = base.length > 0 ? base.charCodeAt(base.length - 1) : 0;
        for (let c = lo; c <= hi; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - lo)));
      }
    }
  }
  return { bytes, map };
}

/** Font resource names to their ToUnicode maps, from every font dictionary in the file. */
function fontMaps(objs: Map<number, PdfObject>, budget: { left: number }): Map<string, CMap> {
  const cmaps = new Map<number, CMap>();
  const cmapOf = (fontNum: number): CMap | null => {
    const font = objs.get(fontNum);
    const to = font ? ref(font.dict, 'ToUnicode') : null;
    if (to === null) return null;
    const known = cmaps.get(to);
    if (known) return known;
    const data = decoded(objs.get(to), budget);
    if (!data) return null;
    const cmap = readCMap(data.toString('latin1'));
    cmaps.set(to, cmap);
    return cmap;
  };
  const names = new Map<string, CMap>();
  const addFrom = (fontDict: string) => {
    for (const e of fontDict.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
      const cmap = cmapOf(Number(e[2]));
      if (cmap && !names.has(e[1] ?? '')) names.set(e[1] ?? '', cmap);
    }
  };
  for (const obj of objs.values()) {
    const inline = /\/Font\s*<<([^]*?)>>/.exec(obj.dict);
    if (inline) addFrom(inline[1] ?? '');
    const byRef = ref(obj.dict, 'Font');
    if (byRef !== null) addFrom(objs.get(byRef)?.dict ?? '');
  }
  return names;
}

interface Frame {
  kind: 'reversed' | 'actual' | 'other';
  actual?: string;
  out: string;
}

/** One text object's words (BT to ET), with where it sits and whether it was drawn right to left. */
interface Segment {
  text: string;
  rtl: boolean;
  y: number | null;
}

/**
 * Right-to-left words are drawn in visual order, left to right across the page. On each line, a
 * run of right-to-left segments (and the blank ones between them) is put back in reading order.
 */
function readingOrder(segments: readonly Segment[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < segments.length) {
    const line: Segment[] = [];
    const y = segments[i]?.y ?? null;
    while (i < segments.length && (segments[i]?.y ?? null) === y) line.push(segments[i++] as Segment);
    let k = 0;
    while (k < line.length) {
      if (!line[k]?.rtl) {
        out.push(line[k]?.text ?? '');
        k++;
        continue;
      }
      let end = k;
      for (let n = k + 1; n < line.length; n++) {
        const seg = line[n] as Segment;
        if (seg.rtl) end = n;
        else if (seg.text.trim() !== '') break;
      }
      for (let n = end; n >= k; n--) out.push(line[n]?.text ?? '');
      k = end + 1;
    }
  }
  return out.join(' ');
}

/** The text of one content stream. */
function streamWords(stream: string, fonts: Map<string, CMap>): string {
  const segments: Segment[] = [];
  let seg: Segment = { text: '', rtl: false, y: null };
  // Marked content: only ActualText and ReversedChars change the words; other marks pass through.
  const stack: Frame[] = [];
  const flush = () => {
    if (seg.text !== '') segments.push(seg);
    seg = { text: '', rtl: false, y: seg.y };
  };
  let font: CMap | undefined;
  const show = (s: string) => {
    const into = stack.findLast((f) => f.kind !== 'other');
    if (into) into.out += s;
    else seg.text += s;
  };
  const fromHex = (hex: string): string => {
    const clean = hex.replace(/\s+/g, '');
    if (!font) {
      let s = '';
      for (let i = 0; i + 2 <= clean.length; i += 2) s += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16));
      return s;
    }
    const w = font.bytes * 2;
    let s = '';
    for (let i = 0; i + w <= clean.length; i += w) s += font.map.get(parseInt(clean.slice(i, i + w), 16)) ?? '';
    return s;
  };
  const fromLiteral = (raw: string): string => {
    const s = raw.replace(/\\([()\\])/g, '$1').replace(/\\n/g, '\n');
    if (!font) return s;
    let hex = '';
    for (const ch of s) hex += (ch.charCodeAt(0) & 0xff).toString(16).padStart(2, '0');
    return fromHex(hex);
  };
  const strings = (array: string): string =>
    [...array.matchAll(/\(((?:\\.|[^\\)])*)\)|<([0-9a-fA-F\s]*)>/g)].map((p) => (p[1] !== undefined ? fromLiteral(p[1]) : fromHex(p[2] ?? ''))).join('');
  const tokens =
    /\/([^\s/<>[\]()]+)\s+[-\d.]+\s+Tf|\(((?:\\.|[^\\)])*)\)\s*(?:Tj|'|")|<([0-9a-fA-F\s]*)>\s*(?:Tj|'|")|\[((?:\((?:\\.|[^\\)])*\)|<[0-9a-fA-F\s]*>|[^\]])*)\]\s*TJ|\/ReversedChars\s+BMC|\/[^\s/<>[\]()]+\s*<<((?:[^<>]|<[0-9a-fA-F\s]*>|<<[^]*?>>)*)>>\s*BDC|\/[^\s/<>[\]()]+\s+\/?[^\s/<>[\]()]*\s+BDC|\/[^\s/<>[\]()]+\s+BMC|\bEMC\b|\bBT\b|\bET\b|\bT\*|(?:[-\d.]+\s+){5}([-\d.]+)\s+Tm\b|[-\d.]+\s+([-\d.]+)\s+T[dD]\b/g;
  for (const m of stream.matchAll(tokens)) {
    const t = m[0];
    if (m[1] !== undefined) font = fonts.get(m[1]);
    else if (m[2] !== undefined) show(fromLiteral(m[2]));
    else if (m[3] !== undefined) show(fromHex(m[3]));
    else if (m[4] !== undefined) show(strings(m[4]));
    else if (t.startsWith('/ReversedChars')) stack.push({ kind: 'reversed', out: '' });
    else if (m[5] !== undefined) {
      const actual = /\/ActualText\s*(?:<([0-9a-fA-F\s]*)>|\(((?:\\.|[^\\)])*)\))/.exec(m[5]);
      if (actual) stack.push({ kind: 'actual', actual: actual[1] !== undefined ? utf16(actual[1].replace(/^\s*feff/i, '')) : (actual[2] ?? ''), out: '' });
      else stack.push({ kind: 'other', out: '' });
    } else if (t.endsWith('BDC') || t.endsWith('BMC')) stack.push({ kind: 'other', out: '' });
    else if (t === 'EMC') {
      if (stack.length === 0) continue;
      const done = stack.pop() as Frame;
      if (done.kind === 'reversed') seg.rtl = true;
      show(done.kind === 'actual' ? (done.actual ?? '') : done.kind === 'reversed' ? [...done.out].reverse().join('') : done.out);
    } else if (m[6] !== undefined) {
      // A new text position: a new line when it moves up or down.
      const y = Number(m[6]);
      if (seg.y !== y) {
        flush();
        seg.y = y;
      }
    } else if (m[7] !== undefined) {
      if (Number(m[7]) !== 0) {
        flush();
        seg.y = (seg.y ?? 0) + Number(m[7]);
      }
    } else if (t === 'T*') {
      flush();
      seg.y = (seg.y ?? 0) - 1e-3;
    } else flush();
  }
  while (stack.length > 0) {
    const done = stack.pop() as Frame;
    show(done.kind === 'actual' ? (done.actual ?? '') : done.out);
  }
  flush();
  return readingOrder(segments).replace(/\s+/g, ' ').trim();
}

/** The words of every content stream in a PDF, within the byte budget. */
export function pdfWords(buf: Buffer, budgetBytes: number): string {
  const objs = objects(buf);
  const budget = { left: budgetBytes };
  const fonts = fontMaps(objs, budget);
  const contents = new Set<number>();
  for (const obj of objs.values()) {
    if (!/\/Type\s*\/Page[^s]/.test(obj.dict)) continue;
    const list = /\/Contents\s*\[([^\]]*)\]/.exec(obj.dict);
    if (list) for (const r of (list[1] ?? '').matchAll(/(\d+)\s+\d+\s+R/g)) contents.add(Number(r[1]));
    const one = ref(obj.dict, 'Contents');
    if (one !== null) contents.add(one);
  }
  const words: string[] = [];
  for (const num of [...contents].sort((a, b) => a - b)) {
    const data = decoded(objs.get(num), budget);
    if (data) words.push(streamWords(data.toString('latin1'), fonts));
  }
  return words.filter(Boolean).join(' ');
}
