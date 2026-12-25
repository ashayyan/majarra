import type { DocumentFormat } from '@majarra/shared';
import { openWorkbook } from '../sheets/workbook.js';
import { pdfWords } from './pdf-text.js';
import { readZip } from './zip.js';

/**
 * P12-O1: whether a file opens as the document it says it is, and its words, so a job can count a
 * written document as done and look for text in it. Checks the parts each format can't open
 * without; it never runs anything in the file.
 */
export type DocumentCheck = { ok: true; text: string } | { ok: false; detail: string };

/** Most opened bytes read from one file's parts. */
export const INSPECT_OPEN_MAX = 100 * 1024 * 1024;
/** Most characters taken from the cells of a spreadsheet. */
const SHEET_TEXT_MAX = 2_000_000;

const unescape = (s: string): string =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');

/** The text of every `<tag>` element in an XML part, joined by spaces. */
function xmlWords(xml: string, tag: string): string {
  const out: string[] = [];
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, 'g');
  for (const m of xml.matchAll(re)) out.push(unescape(m[1] ?? ''));
  return out.join(' ');
}

const slideNumber = (name: string): number => Number(/slide(\d+)\.xml$/.exec(name)?.[1] ?? 0);

function office(bytes: Uint8Array, format: 'docx' | 'pptx'): DocumentCheck {
  const parts = readZip(bytes, INSPECT_OPEN_MAX);
  if (!parts) return { ok: false, detail: 'it is not a readable Office file' };
  if (!parts.has('[Content_Types].xml') || !parts.has('_rels/.rels')) return { ok: false, detail: 'it is missing the parts every Office file has' };
  if (format === 'docx') {
    const doc = parts.get('word/document.xml');
    if (!doc) return { ok: false, detail: 'it has no Word document inside' };
    return { ok: true, text: xmlWords(doc.toString('utf8'), 'w:t') };
  }
  if (!parts.has('ppt/presentation.xml')) return { ok: false, detail: 'it has no PowerPoint presentation inside' };
  const slides = [...parts.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => slideNumber(a) - slideNumber(b));
  if (slides.length === 0) return { ok: false, detail: 'the deck has no slides' };
  return { ok: true, text: slides.map((n) => xmlWords(parts.get(n)?.toString('utf8') ?? '', 'a:t')).join(' ') };
}

function pdf(bytes: Uint8Array): DocumentCheck {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return { ok: false, detail: 'it does not start like a PDF' };
  const tail = buf.subarray(Math.max(0, buf.length - 2048)).toString('latin1');
  if (!tail.includes('%%EOF') || !tail.includes('startxref')) return { ok: false, detail: 'the PDF is cut off before its end' };
  if (!/\/Type\s*\/Page[^s]/.test(buf.toString('latin1'))) return { ok: false, detail: 'the PDF has no pages' };
  return { ok: true, text: pdfWords(buf, INSPECT_OPEN_MAX) };
}

/** The cells of an Excel file as they show, a line for each row. */
function workbook(bytes: Uint8Array, format: 'xlsx' | 'xlsm'): DocumentCheck {
  const opened = openWorkbook(bytes, `book.${format}`);
  if (opened.ok) return { ok: true, text: opened.book.text(SHEET_TEXT_MAX) };
  return { ok: false, detail: opened.problem === 'locked_file' ? 'it has a password' : opened.problem === 'too_large' ? 'it is too large to read' : 'it is not a readable Excel file' };
}

export function inspectDocument(bytes: Uint8Array, format: DocumentFormat | 'xlsx' | 'xlsm'): DocumentCheck {
  try {
    if (format === 'xlsx' || format === 'xlsm') return workbook(bytes, format);
    return format === 'pdf' ? pdf(bytes) : office(bytes, format);
  } catch {
    return { ok: false, detail: 'the file could not be read' };
  }
}

/** Whether a document's words hold `needle`, spaces and case aside. */
export function documentHolds(text: string, needle: string): boolean {
  const squash = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  return squash(text).includes(squash(needle));
}
