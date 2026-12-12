/**
 * Fact-check (P12-B6): the figures in a piece of outside text, and how each one compares with
 * the same figure in sources the bot can read (files, mail). A figure is a number with the words
 * just before it on its line as its label ("Invoice total 1,250 SAR" → label "invoice total").
 * A source agrees when a line of it carries the label and the same number, differs when the label
 * is there with another number, and says nothing when the label is not there at all.
 */

/** One number found in the text, with what it is about. */
export interface Figure {
  /** The words just before the number on its line, lowercased; empty when the line starts with it. */
  readonly label: string;
  readonly value: number;
  /** The number as written, for the answer. */
  readonly raw: string;
  /** '%' or a currency code or sign written right next to the number; '' when none. */
  readonly unit: string;
}

export interface FactSource {
  /** Where it came from in a few words, e.g. "Q3 report.xlsx" or "mail from Sara, 3 Dec". */
  readonly name: string;
  readonly text: string;
}

export type FactVerdict = 'match' | 'differ' | 'not_found';

export interface FactFinding {
  readonly source: string;
  readonly verdict: FactVerdict;
  /** What the source says, as written, when it differs. */
  readonly found?: string;
}

export interface FactCheck {
  readonly figure: Figure;
  readonly findings: readonly FactFinding[];
}

/** Most figures read from one item; the rest are left out. */
export const FIGURES_MAX = 20;
/** Words of a label kept, counted back from the number. */
const LABEL_WORDS = 4;

const ARABIC_INDIC = /[٠-٩۰-۹]/g;
const UNITS = /^(%|٪|sar|ر\.?س|usd|\$|eur|€|gbp|£|aed|kwd|qar|bhd|omr|egp|jod)$/i;

/** Arabic-Indic and Persian digits as ASCII, the Arabic decimal and thousands marks as . and , */
export function normaliseDigits(text: string): string {
  return text
    .replace(ARABIC_INDIC, (d) => String((d.charCodeAt(0) - (d.charCodeAt(0) >= 0x06f0 ? 0x06f0 : 0x0660)) % 10))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
}

// A number: digits with optional thousands commas and an optional decimal part.
const NUMBER = /(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?![\w])/g;

function toValue(whole: string, fraction: string | undefined): number {
  return Number(`${whole.replace(/,/g, '')}${fraction === undefined ? '' : `.${fraction}`}`);
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w !== '' && !/^\d+$/.test(w));
}

function unitNear(line: string, start: number, end: number): string {
  const after = line.slice(end).trimStart().split(/\s+/)[0] ?? '';
  const before = line.slice(0, start).trimEnd().split(/\s+/).at(-1) ?? '';
  for (const token of [after.replace(/[.,;:)]+$/, ''), before]) {
    if (UNITS.test(token)) return token.toUpperCase().replace('٪', '%');
  }
  return '';
}

/** Every figure in the text, in order, at most FIGURES_MAX. Years alone (1900 to 2100) are skipped. */
export function extractFigures(text: string): Figure[] {
  const out: Figure[] = [];
  for (const line of normaliseDigits(text).split(/\r?\n/)) {
    for (const m of line.matchAll(NUMBER)) {
      const whole = m[1] ?? '';
      const value = toValue(whole, m[2]);
      if (!Number.isFinite(value)) continue;
      const start = m.index ?? 0;
      const label = words(line.slice(0, start)).slice(-LABEL_WORDS).join(' ');
      const unit = unitNear(line, start, start + m[0].length);
      if (unit === '' && m[2] === undefined && !whole.includes(',') && value >= 1900 && value <= 2100) continue;
      out.push({ label, value, raw: m[0], unit });
      if (out.length >= FIGURES_MAX) return out;
    }
  }
  return out;
}

/** True when every word of the label shows up in the line, in any order. */
function carriesLabel(lineWords: ReadonlySet<string>, label: string): boolean {
  const wanted = label.split(' ').filter((w) => w !== '');
  return wanted.length > 0 && wanted.every((w) => lineWords.has(w));
}

/** Two values agree when they are equal to a part in a million (rounding in a sheet). */
function same(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-6;
}

/**
 * Compare each figure with every source, in the sources' order. A figure without a label cannot
 * be looked up, so every source reports not_found for it.
 */
export function checkFigures(figures: readonly Figure[], sources: readonly FactSource[]): FactCheck[] {
  const lines = sources.map((s) =>
    normaliseDigits(s.text)
      .split(/\r?\n/)
      .map((line) => ({ words: new Set(words(line)), numbers: [...line.matchAll(NUMBER)].map((m) => ({ raw: m[0], value: toValue(m[1] ?? '', m[2]) })) })),
  );
  return figures.map((figure) => ({
    figure,
    findings: sources.map((source, i): FactFinding => {
      const hits = figure.label === '' ? [] : (lines[i] ?? []).filter((l) => carriesLabel(l.words, figure.label) && l.numbers.length > 0);
      if (hits.length === 0) return { source: source.name, verdict: 'not_found' };
      if (hits.some((l) => l.numbers.some((n) => same(n.value, figure.value)))) return { source: source.name, verdict: 'match' };
      return { source: source.name, verdict: 'differ', found: hits[0]?.numbers[0]?.raw ?? '' };
    }),
  }));
}

/**
 * The instructions added to a fact-check question from the ask bar: the figures read from the item,
 * and the answer's shape, one line per figure and source. The item itself goes as outside text.
 */
export function factCheckInstructions(figures: readonly Figure[]): string {
  const list = figures.map((f, i) => `${i + 1}. ${f.label === '' ? '(no label)' : f.label}: ${f.raw}${f.unit === '' ? '' : ` ${f.unit}`}`);
  return [
    'Check each figure below against the files and mail you can read. Change nothing and send nothing.',
    ...list,
    'For every figure, list each source you checked on its own line as: figure, source, then match, differ (with the value the source has) or not found.',
    'Say plainly if you could not read a source.',
  ].join('\n');
}
