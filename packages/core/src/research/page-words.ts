/**
 * The title, text and links of a web page, read in one pass from left to right. The page comes
 * from anyone, and main is one thread, so the time taken grows with the length only: a page made
 * of a million unclosed tags must not hold up the app, as patterns that look ahead would.
 */

export interface PageWords {
  readonly title: string;
  readonly text: string;
  /** https addresses the page links to, whole, without the part after #. */
  readonly links: readonly string[];
}

/** Elements whose content is not text for a reader. */
const UNSHOWN = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'select']);
const OWN_LINE = new Set(['p', 'div', 'br', 'hr', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'table', 'tr', 'section', 'article', 'header', 'footer', 'nav', 'main', 'aside', 'blockquote', 'pre', 'figure', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const CELLS = new Set(['td', 'th']);
const TAG_NAME = /<\/?([a-zA-Z][a-zA-Z0-9-]{0,30})/y;
const HREF = /\shref\s{0,5}=\s{0,5}(?:"([^"]{0,2048})"|'([^']{0,2048})'|([^\s>"']{1,2048}))/i;
const TAG_CHARS_MAX = 5_000;
const LINKS_MAX = 1_000;

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', hellip: '...', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', middot: ' ', copy: '(c)', eacute: 'é' };

function decoded(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/g, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name !== undefined) return NAMED[name.toLowerCase()] ?? whole;
    const code = dec !== undefined ? Number(dec) : parseInt(hex ?? '', 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
  });
}

/** Text as a model may see it: no control or text-direction override characters, no runs of space. */
export function plainText(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex -- the point is to remove them
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069]/g, ' ')
      .split('\n')
      .map((line) => line.replace(/[\s\u00a0]+/g, ' ').trim())
      .filter((line) => line !== '')
      .join('\n')
  );
}

/** The same on one line, no longer than `max`. */
export const plainLine = (text: string, max: number): string => plainText(text).replace(/\n/g, ' ').slice(0, max).trim();

/** Where the tag that starts at `from` ends, quotes respected; -1 when it never does. */
function tagEnd(html: string, from: number): number {
  let quote = '';
  for (let i = from; i < html.length; i += 1) {
    const c = html.charAt(i);
    if (quote !== '') {
      if (c === quote) quote = '';
    } else if (c === '>') return i;
    else if ((c === '"' || c === "'") && html.charAt(i - 1) === '=') quote = c;
  }
  return -1;
}

/** An address as this package compares it: https, without the part after #. Null when it is none. */
export function pageAddress(raw: string, base?: string): string | null {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  url.hash = '';
  return url.protocol === 'https:' && url.href.length <= 2_048 ? url.href : null;
}

export function pageWords(html: string, address: string): PageWords {
  const out: string[] = [];
  const links = new Set<string>();
  let title: string | null = null;
  let i = 0;
  while (i < html.length) {
    const open = html.indexOf('<', i);
    if (open === -1) {
      out.push(html.slice(i));
      break;
    }
    out.push(html.slice(i, open));
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    TAG_NAME.lastIndex = open;
    const name = TAG_NAME.exec(html)?.[1]?.toLowerCase();
    if (name === undefined && !/[!?/]/.test(html.charAt(open + 1))) {
      out.push('<');
      i = open + 1;
      continue;
    }
    const end = tagEnd(html, open);
    if (end === -1) break;
    i = end + 1;
    if (name === undefined) continue;
    const opens = html.charAt(open + 1) !== '/';
    if (opens && (UNSHOWN.has(name) || name === 'title')) {
      const close = new RegExp(`</${name}`, 'gi');
      close.lastIndex = i;
      const found = close.exec(html);
      if (found === null) break;
      if (name === 'title') title ??= html.slice(i, found.index);
      i = found.index;
    } else if (opens && name === 'a' && links.size < LINKS_MAX) {
      const href = HREF.exec(html.slice(open, Math.min(end, open + TAG_CHARS_MAX)));
      const link = href ? pageAddress(decoded(href[1] ?? href[2] ?? href[3] ?? ''), address) : null;
      if (link !== null) links.add(link);
    }
    if (OWN_LINE.has(name)) out.push('\n');
    else if (CELLS.has(name)) out.push(' ');
  }
  return { title: plainLine(decoded(title ?? ''), 500), text: plainText(decoded(out.join(''))), links: [...links] };
}
