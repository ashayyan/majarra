import type { DocumentWords } from './write.js';

/**
 * The page a PDF is printed from: the document's words as plain, escaped HTML with no script, no
 * link and nothing loaded from anywhere, so Chromium can shape Arabic and lay out right-to-left
 * text. Each block sets its own direction from its first strong letter (dir="auto").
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

const STYLE = [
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
].join('\n');

/** A whole HTML page for one document's words. Slides are not printed this way. */
export function documentHtml(words: DocumentWords): string {
  const body: string[] = [`<h1 dir="auto">${lines(words.title)}</h1>`];
  for (const block of words.blocks ?? []) {
    if (block.kind === 'heading') {
      const tag = block.level === 2 ? 'h3' : 'h2';
      body.push(`<${tag} dir="auto">${lines(block.text)}</${tag}>`);
    } else if (block.kind === 'paragraph') body.push(`<p dir="auto">${lines(block.text)}</p>`);
    else body.push(`<ul dir="auto">${block.items.map((item) => `<li dir="auto">${lines(item)}</li>`).join('')}</ul>`);
  }
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8">',
    // Nothing on this page may load or run: styles are inline and there is nothing else.
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`,
    `<title>${htmlText(words.title)}</title>`,
    `<style>${STYLE}</style>`,
    '</head><body>',
    ...body,
    '</body></html>',
  ].join('\n');
}
