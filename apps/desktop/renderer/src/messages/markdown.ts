/**
 * A small Markdown subset for chat replies: paragraphs, headings, lists, quotes, fenced code, tables
 * (GitHub style), formulas, inline code, bold and links. It returns data, never HTML, so React escapes
 * everything and raw HTML in a reply shows as text. A fenced block keeps its language, so the message
 * can draw ```majarra-chart, ```majarra-dashboard and ```html as visuals.
 */
export type CellAlign = 'start' | 'center' | 'end' | null;

export type Block =
  | { kind: 'paragraph'; lines: string[] }
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  /** Lines that start with `>`: what someone or something else said. */
  | { kind: 'quote'; blocks: Block[] }
  /** `open` while the closing fence has not streamed in yet. */
  | { kind: 'code'; lang: string; code: string; open: boolean }
  /** A GitHub-style table: the header row, each column's alignment, and the body rows (same width). */
  | { kind: 'table'; headers: string[]; align: CellAlign[]; rows: string[][] }
  /** A formula on lines of its own, in TeX. */
  | { kind: 'math'; tex: string };

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'strong'; text: string }
  | { kind: 'link'; text: string; href: string }
  /** A link to a file the viewer opens (a path, never a web address); main judges the path. */
  | { kind: 'file'; text: string; path: string }
  /** A formula in TeX; `text` is it as written, with its signs. */
  | { kind: 'math'; text: string; tex: string };

const FENCE = /^```\s*([\w+#.-]*)\s*$/u;
const HEADING = /^(#{1,6})\s+(.*)$/u;
const BULLET = /^\s*[-*]\s+(.*)$/u;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/u;
const QUOTE = /^ {0,3}>/u;
/** Quotes in quotes, no deeper than this: past it the signs show as they are. */
const QUOTE_DEPTH_MAX = 4;
const TABLE_RULE = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/u;
/** Most rows and columns a table keeps. */
export const TABLE_ROWS_MAX = 500;
export const TABLE_COLUMNS_MAX = 30;

/** A table row's cells: outer pipes dropped, `\|` kept as a pipe. */
export function tableCells(line: string): string[] {
  let body = line.trim();
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\' && body[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (ch === '|') {
      cells.push(cell.trim());
      cell = '';
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells.slice(0, TABLE_COLUMNS_MAX);
}

/** True when lines[i] opens a table: a row with a pipe, then a rule row with as many columns. */
function tableAt(lines: readonly string[], i: number): boolean {
  const head = lines[i] ?? '';
  const rule = lines[i + 1] ?? '';
  return head.includes('|') && TABLE_RULE.test(rule) && rule.includes('-') && tableCells(rule).length === tableCells(head).length;
}

/** A formula on lines of its own that starts at lines[i], and the line after it; never past an empty line or a fence. */
function mathAt(lines: readonly string[], i: number): { tex: string; next: number } | null {
  const first = (lines[i] ?? '').trim();
  const close = first.startsWith('$$') ? '$$' : first.startsWith('\\[') ? '\\]' : null;
  if (!close) return null;
  const body: string[] = [];
  for (let at = i, line = first.slice(2); ; line = (lines[++at] ?? '').trim()) {
    if (at > i && (!line || line.startsWith('\\[') || FENCE.test(line))) return null;
    const end = line.indexOf(close);
    if (end >= 0) {
      body.push(line.slice(0, end));
      const tex = body.join('\n').trim();
      return tex && end + 2 === line.length ? { tex, next: at + 1 } : null;
    }
    body.push(line);
  }
}

/** `src` as blocks. `within` is how many quotes it is already in. */
export function parseMarkdown(src: string, within = 0): Block[] {
  const quotes = within < QUOTE_DEPTH_MAX;
  const blocks: Block[] = [];
  const lines = src.replace(/\r\n?/gu, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/u.test(lines[i] ?? '')) body.push(lines[i++] ?? '');
      const open = i >= lines.length;
      i++;
      const lang = fence[1] ?? '';
      blocks.push(lang.toLowerCase() === 'math' && !open ? { kind: 'math', tex: body.join('\n') } : { kind: 'code', lang, code: body.join('\n'), open });
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    if (quotes && QUOTE.test(line)) {
      const inside: string[] = [];
      while (QUOTE.test(lines[i] ?? '')) inside.push((lines[i++] ?? '').replace(/^ {0,3}> ?/u, ''));
      blocks.push({ kind: 'quote', blocks: parseMarkdown(inside.join('\n'), within + 1) });
      continue;
    }
    const math = mathAt(lines, i);
    if (math) {
      blocks.push({ kind: 'math', tex: math.tex });
      i = math.next;
      continue;
    }
    if (tableAt(lines, i)) {
      const headers = tableCells(line);
      const align = tableCells(lines[i + 1] ?? '').map((c): CellAlign => {
        const left = c.startsWith(':');
        const right = c.endsWith(':');
        return left && right ? 'center' : right ? 'end' : left ? 'start' : null;
      });
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? '').trim() !== '' && (lines[i] ?? '').includes('|')) {
        const cells = tableCells(lines[i++] ?? '');
        if (rows.length < TABLE_ROWS_MAX) rows.push(headers.map((_, c) => cells[c] ?? ''));
      }
      blocks.push({ kind: 'table', headers, align, rows });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = Math.min((heading[1] ?? '').length, 3) as 1 | 2 | 3;
      blocks.push({ kind: 'heading', level, text: (heading[2] ?? '').trim() });
      i++;
      continue;
    }
    const listRe = BULLET.test(line) ? BULLET : NUMBERED.test(line) ? NUMBERED : null;
    if (listRe) {
      const items: string[] = [];
      while (i < lines.length && listRe.test(lines[i] ?? '')) items.push(listRe.exec(lines[i++] ?? '')?.[1] ?? '');
      blocks.push({ kind: 'list', ordered: listRe === NUMBERED, items });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() &&
      !FENCE.test(lines[i] ?? '') &&
      !HEADING.test(lines[i] ?? '') &&
      !BULLET.test(lines[i] ?? '') &&
      !NUMBERED.test(lines[i] ?? '') &&
      !(quotes && QUOTE.test(lines[i] ?? '')) &&
      !mathAt(lines, i) &&
      !tableAt(lines, i)
    )
      para.push(lines[i++] ?? '');
    blocks.push({ kind: 'paragraph', lines: para });
  }
  return blocks;
}

/** Files the viewer opens from a link in a reply. */
const VIEWABLE = /\.(csv|tsv|txt|md|markdown|json|jsonl|log|pdf|ya?ml|xml|sql|toml|ini)$/iu;

/**
 * A link target that names a file for the viewer: a relative or absolute path (or file:// address)
 * ending in a format it opens. Never a web address or any other scheme. Main still judges it
 * against the chat's own folder before anything is read.
 */
export function filePathHref(href: string): string | null {
  const path = href.replace(/^file:\/\//iu, '');
  if (/^[a-z][a-z0-9+.-]*:(?![\\/])/iu.test(path) || path.length > 1024 || [...path].some((ch) => ch.charCodeAt(0) < 0x20)) return null;
  return VIEWABLE.test(path) ? path : null;
}

/** Only web links open; anything else (javascript:, file:, data:) is dropped. */
export function safeHref(href: string): string | null {
  return /^https?:\/\//iu.test(href) ? href : null;
}

/** Formulas: `\(…\)`, `\[…\]`, `$$…$$`, and `$…$` only where it is surely one, for prices and shell names use the sign too. */
const MATH = /\\\((?<round>(?:[^\\\n]|\\[^()\n])+)\\\)|\\\[(?<square>(?:[^\\\n]|\\[^[\]\n])+)\\\]|\$\$(?<two>[^$\n]+)\$\$|(?<![\p{L}\p{N}$\\])\$(?<one>[^$\s](?:[^$\n]*[^$\s])?)\$(?![\p{L}\p{N}_$])/u;
/** What only TeX has between two dollar signs: one of its signs, or a letter by itself. */
const SURELY_TEX = /[\\^_{]|^\p{L}$/u;
const INLINE = new RegExp(`${/`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^[\]\n]+)\]\(([^)\s]+)\)/u.source}|${MATH.source}`, 'gu');

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last?.kind === 'text') last.text += t;
    else out.push({ kind: 'text', text: t });
  };
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    pushText(text.slice(at, m.index));
    if (m[1] !== undefined) out.push({ kind: 'code', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'strong', text: m[2] });
    else if (m[3] === undefined) {
      const { round, square, two, one } = m.groups ?? {};
      if (one !== undefined && !SURELY_TEX.test(one)) pushText(m[0]);
      else out.push({ kind: 'math', text: m[0], tex: (round ?? square ?? two ?? one ?? '').trim() });
    } else {
      const href = safeHref(m[4] ?? '');
      const file = href ? null : filePathHref(m[4] ?? '');
      if (href) out.push({ kind: 'link', text: m[3] ?? '', href });
      else if (file) out.push({ kind: 'file', text: m[3] ?? '', path: file });
      else pushText(m[3] ?? '');
    }
    at = m.index + m[0].length;
  }
  pushText(text.slice(at));
  return out;
}
