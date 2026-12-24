import { isUtf8 } from 'node:buffer';

/** Reads CSV and TSV text so that every line nobody edits goes back byte for byte. */

export type CsvEncoding = 'utf8' | 'windows-1252';

/** One line as it stands in the file. `end` is its line break, '' for a last line without one. */
export interface CsvLine {
  readonly raw: string;
  readonly end: string;
}

export interface CsvFile {
  readonly separator: string;
  readonly encoding: CsvEncoding;
  readonly mark: boolean;
  /** An Excel `sep=;` line, kept in front and not shown. */
  readonly hint: string;
  /** The line break new lines get. */
  readonly end: string;
  readonly lines: readonly CsvLine[];
}

const MARK = Buffer.from([0xef, 0xbb, 0xbf]);
/** The characters of Windows-1252 at 0x80 to 0x9f; a byte without one keeps its own number. */
const HIGH = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';
const HIGH_BYTES = new Map([...HIGH].map((ch, i) => [ch, 0x80 + i]));

const decode1252 = (bytes: Buffer): string => bytes.toString('latin1').replace(/[\x80-\x9f]/g, (ch) => HIGH[ch.charCodeAt(0) - 0x80] ?? ch);

/** The bytes of a text, or null when the encoding has no place for one of its characters. */
export function encodeCsv(text: string, encoding: CsvEncoding): Buffer | null {
  if (encoding === 'utf8') return Buffer.from(text, 'utf8');
  let fits = true;
  // eslint-disable-next-line no-control-regex
  const narrow = text.replace(/[^\x00-\x7f\xa0-\xff]/gu, (ch) => {
    const byte = HIGH_BYTES.get(ch);
    if (byte === undefined) fits = false;
    return String.fromCharCode(byte ?? 0);
  });
  return fits ? Buffer.from(narrow, 'latin1') : null;
}

/** Cuts the text at line breaks that stand outside quotes. A quote opens a field only at its start. */
function linesOf(text: string, separator: string): CsvLine[] {
  const lines: CsvLine[] = [];
  const quotes = text.includes('"');
  const stop = quotes ? new RegExp(`[\\r\\n\\${separator}]`, 'g') : /[\r\n]/g;
  const next = (from: number): number => {
    stop.lastIndex = from;
    return stop.exec(text)?.index ?? text.length;
  };
  for (let start = 0; start < text.length; ) {
    let at = start;
    for (;;) {
      if (text[at] === '"') at = Math.min(text.length, quoteEnd(text, at));
      at = next(at);
      if (!quotes || text[at] !== separator) break;
      at++;
    }
    const end = text[at] === '\r' && text[at + 1] === '\n' ? '\r\n' : (text[at] ?? '');
    lines.push({ raw: text.slice(start, at), end });
    start = at + end.length;
  }
  return lines;
}

/** Just past the quote that closes the one at `i`, or past the text when none does. */
function quoteEnd(text: string, i: number): number {
  let k = i + 1;
  for (;;) {
    k = text.indexOf('"', k);
    if (k < 0) return text.length + 1;
    if (text[k + 1] !== '"') return k + 1;
    k += 2;
  }
}

/** A line's fields as written, quotes and all. */
export function csvFields(raw: string, separator: string): string[] {
  if (!raw.includes('"')) return raw.split(separator);
  const out: string[] = [];
  let i = 0;
  for (;;) {
    const from = raw[i] === '"' ? Math.min(raw.length, quoteEnd(raw, i)) : i;
    const next = raw.indexOf(separator, from);
    if (next < 0) {
      out.push(raw.slice(i));
      return out;
    }
    out.push(raw.slice(i, next));
    i = next + separator.length;
  }
}

/** What a field says, without its quotes. */
export function csvText(field: string): string {
  if (!field.startsWith('"')) return field;
  const end = quoteEnd(field, 0);
  if (end > field.length) return field.slice(1).replaceAll('""', '"');
  return field.slice(1, end - 1).replaceAll('""', '"') + field.slice(end);
}

export const csvField = (text: string, separator: string): string => (/["\r\n]/.test(text) || text.includes(separator) ? `"${text.replaceAll('"', '""')}"` : text);

/** The number a field holds, or null when it is text. Long digit runs and `007` stay text. */
export function csvNumber(text: string, separator: string): number | null {
  const plain = separator === ';' && /^-?\d+,\d+$/.test(text) ? text.replace(',', '.') : text;
  return /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,15})?$/.test(plain) ? Number(plain) : null;
}

/** The separator that cuts most of the first lines into the same number of fields, more than one. */
function guessSeparator(text: string): string {
  const head = text.slice(0, 64 * 1024);
  let best = { separator: ',', share: 0 };
  // `1,5;2,5` is cut at the semicolon, so the comma comes last.
  for (const separator of ['\t', ';', ',']) {
    const counts = linesOf(head, separator).slice(0, 20).filter((l) => l.raw !== '').map((l) => csvFields(l.raw, separator).length);
    const share = (counts[0] ?? 1) < 2 ? 0 : counts.filter((n) => n === counts[0]).length / counts.length;
    if (share > best.share) best = { separator, share };
  }
  return best.separator;
}

/** Null when the bytes are not text this reads (UTF-16, or a binary file). */
export function readCsv(bytes: Uint8Array, kind: 'csv' | 'tsv'): CsvFile | null {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.includes(0)) return null;
  const mark = buf.subarray(0, 3).equals(MARK);
  const body = mark ? buf.subarray(3) : buf;
  const encoding = isUtf8(body) ? 'utf8' : 'windows-1252';
  const text = encoding === 'utf8' ? body.toString('utf8') : decode1252(body);
  const hinted = /^"?sep=([^"\w\r\n])"?(?:\r\n|\r|\n|$)/i.exec(text);
  const hint = hinted?.[0] ?? '';
  const rest = text.slice(hint.length);
  const separator = hinted?.[1] ?? (kind === 'tsv' ? '\t' : guessSeparator(rest));
  const lines = linesOf(rest, separator);
  return { separator, encoding, mark, hint, end: lines[0]?.end || '\r\n', lines };
}

export function writeCsv(file: Pick<CsvFile, 'encoding' | 'mark' | 'hint'>, text: string): Buffer | null {
  const body = encodeCsv(file.hint + text, file.encoding);
  return body && (file.mark ? Buffer.concat([MARK, body]) : body);
}
