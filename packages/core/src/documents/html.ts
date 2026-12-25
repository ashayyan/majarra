import type { Pictures } from './picture.js';
import { type DocumentWords, isRtl, LOOK_COLORS } from './write.js';

/**
 * The page a PDF is printed from: the document's words as plain, escaped HTML with no script, no
 * link and nothing loaded from anywhere, so Chromium can shape Arabic and lay out right-to-left
 * text. Each block sets its own direction from its first strong letter (dir="auto"). Pictures are
 * inside the page itself. A deck is a page for each slide.
 */

/** Text safe inside HTML, with characters HTML can't hold left out. */
export function htmlText(text: string): string {
  let kept = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const ok = code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000;
    if (ok) kept += ch;
  }
  return kept.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Line breaks the writer kept inside a paragraph. */
const lines = (text: string): string => htmlText(text).replace(/\r?\n/g, '<br>');

const STYLE: readonly string[] = [
  '@page { size: A4; margin: 20mm; }',
  'html { -webkit-print-color-adjust: exact; }',
  'body { margin: 0; color: #111; font: 11pt/1.5 "Segoe UI", Tahoma, Arial, "Noto Sans", "Noto Naskh Arabic", "Noto Sans Arabic", "DejaVu Sans", sans-serif; }',
  'h1 { font-size: 22pt; margin: 0 0 14pt; }',
  'h2 { font-size: 16pt; margin: 14pt 0 6pt; }',
  'h3 { font-size: 13pt; margin: 12pt 0 6pt; }',
  'p { margin: 0 0 6pt; }',
  'ul { margin: 0 0 6pt; padding-inline-start: 18pt; }',
  'li { margin: 0 0 3pt; }',
  'h1, h2, h3 { break-after: avoid; }',
  'table { width: 100%; margin: 0 0 10pt; border-collapse: collapse; font-size: 10pt; }',
  'th, td { border: 0.5pt solid #bfbfbf; padding: 3pt 5pt; text-align: start; vertical-align: top; overflow-wrap: anywhere; }',
  'th { border-bottom: 1.5pt solid #404040; }',
  'tr { break-inside: avoid; }',
  'thead { display: table-header-group; }',
  'img { display: block; max-width: 100%; max-height: 210mm; margin: 0 0 8pt; }',
];
const SLIDE_STYLE = [
  '@page { size: 338.6mm 190.5mm; margin: 0; }',
  'section { box-sizing: border-box; height: 190.4mm; padding: 14mm 17mm; overflow: hidden; break-after: page; }',
  'section:last-child { break-after: auto; }',
  'section h2 { font-size: 32pt; margin: 0 0 8mm; }',
  'section div { display: flex; gap: 10mm; }',
  'section ul { flex: 1; margin: 0; font-size: 20pt; }',
  'section img { flex: 0 1 auto; max-width: 145mm; max-height: 125mm; margin: 0 auto; object-fit: contain; }',
  'section img:only-child { max-width: 100%; }',
  'section.cover { padding-top: 62mm; }',
  'section.cover h2 { font-size: 44pt; }',
  'section.cover ul { padding: 0; list-style: none; }',
];

const bullets = (items: readonly string[]): string => `<ul dir="auto">${items.map((item) => `<li dir="auto">${lines(item)}</li>`).join('')}</ul>`;

function picture(pictures: Pictures, { path, alt }: { readonly path: string; readonly alt: string }): string {
  const found = pictures.get(path);
  if (!found) throw new Error(`there is no picture ${path}`);
  return `<img alt="${htmlText(alt)}" src="data:image/${found.type};base64,${Buffer.from(found.bytes).toString('base64')}">`;
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const columns = Math.max(header.length, ...rows.map((row) => row.length));
  const row = (cells: readonly string[], tag: string): string => `<tr>${Array.from({ length: columns }, (_, c) => `<${tag} dir="auto">${lines(cells[c] ?? '')}</${tag}>`).join('')}</tr>`;
  // Auto would not look inside the cells, which have a direction of their own.
  return `<table dir="${isRtl(header.join('')) ? 'rtl' : 'ltr'}"><thead>${row(header, 'th')}</thead><tbody>${rows.map((cells) => row(cells, 'td')).join('')}</tbody></table>`;
}

function slidesHtml({ slides = [] }: DocumentWords, pictures: Pictures): string[] {
  return slides.map(({ title, bullets: items = [], image }, i) => {
    const body = [...(items.length > 0 ? [bullets(items)] : []), ...(image ? [picture(pictures, image)] : [])];
    return `<section${i === 0 && !image ? ' class="cover"' : ''}><h2 dir="auto">${lines(title)}</h2>${body.length > 0 ? `<div>${body.join('')}</div>` : ''}</section>`;
  });
}

function blocksHtml({ title, blocks = [] }: DocumentWords, pictures: Pictures): string[] {
  const body = [`<h1 dir="auto">${lines(title)}</h1>`];
  for (const block of blocks) {
    if (block.kind === 'heading') {
      const tag = block.level === 2 ? 'h3' : 'h2';
      body.push(`<${tag} dir="auto">${lines(block.text)}</${tag}>`);
    } else if (block.kind === 'paragraph') body.push(`<p dir="auto">${lines(block.text)}</p>`);
    else if (block.kind === 'table') body.push(table(block.header, block.rows));
    else if (block.kind === 'image') body.push(picture(pictures, block));
    else body.push(bullets(block.items));
  }
  return body;
}

/** A page to print: `body` is HTML already, with every word in it escaped (htmlText). */
export function htmlPage(page: { readonly title: string; readonly style?: readonly string[]; readonly body: readonly string[]; readonly pictures?: boolean }): string {
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8">',
    // Nothing on this page may load or run: the styles and the pictures are in it, and there is nothing else.
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'${page.pictures === true ? '; img-src data:' : ''}">`,
    `<title>${htmlText(page.title)}</title>`,
    `<style>${[...STYLE, ...(page.style ?? [])].join('\n')}</style>`,
    '</head><body>',
    ...page.body,
    '</body></html>',
  ].join('\n');
}

/** A whole HTML page for the words of a document, or of a deck. */
export function documentHtml(words: DocumentWords, pictures: Pictures = new Map()): string {
  const color = LOOK_COLORS[words.look ?? 'plain'];
  return htmlPage({
    title: words.title,
    style: [...(words.slides ? SLIDE_STYLE : []), ...(color === null ? [] : [`h1, h2, h3, th { color: #${color}; }`, `th { border-bottom-color: #${color}; }`])],
    body: words.slides ? slidesHtml(words, pictures) : blocksHtml(words, pictures),
    pictures: pictures.size > 0,
  });
}
