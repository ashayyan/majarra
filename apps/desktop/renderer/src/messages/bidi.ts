/**
 * Splits one line of chat text into the parts that need a direction isolate (<bdi>).
 *
 * The line's base direction is the first strong letter outside the always-isolated tokens,
 * falling back to rtl (AC7, QA corpus e2e/fixtures/bidi/cases.json). A leading run of
 * Capitalised English words ("Claude Code", "Windows 11 Pro") does not decide the base when
 * Arabic follows it: that is an Arabic sentence starting with a product name.
 */
export type Dir = 'rtl' | 'ltr';

export interface LinePart {
  text: string;
  /** Offset of this part in the line, in UTF-16 code units. */
  start: number;
  /** Set when the part is isolated; plain text runs have no dir. */
  dir?: Dir;
}

export interface SegmentedLine {
  base: Dir;
  parts: LinePart[];
}

export interface Span {
  start: number;
  end: number;
  dir?: Dir;
}

// Script_Extensions, so the tatweel in "الـ" counts as Arabic.
const ARABIC = /\p{Script_Extensions=Arabic}/u;
const LETTER = /\p{L}/u;

const MARK = /\p{M}/u;

const isArabic = (ch: string) => LETTER.test(ch) && ARABIC.test(ch);
const isLatin = (ch: string) => LETTER.test(ch) && !ARABIC.test(ch);
const isWord = (ch: string | undefined) => !!ch && /[\p{L}\p{N}_]/u.test(ch);

/** Tokens that are always LTR, whatever the line's direction. */
const SPECIALS: RegExp[] = [
  /`[^`\n]+`/gu,
  /https?:\/\/\S+/gu,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu,
  /\b[A-Za-z]:\\\S*/gu,
  /(?<![\w@])@\w+/gu,
  /(?<![\w&#])#[\w-]*\w/gu,
];

const TRAILING_PUNCT = /[.,;:!?،؛؟'")\]}]+$/u;

function specialSpans(text: string): Span[] {
  const spans: Span[] = [];
  for (const re of SPECIALS) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      let value = m[0];
      if (!value.startsWith('`')) value = value.replace(TRAILING_PUNCT, '');
      if (!value) continue;
      const span = { start: m.index, end: m.index + value.length };
      if (!spans.some((s) => span.start < s.end && s.start < span.end)) spans.push(span);
    }
  }
  return spans;
}

/** The text with the given spans blanked out, offsets unchanged. */
function outside(text: string, spans: Span[]): string {
  const chars = [...text.split('')];
  for (const s of spans) for (let i = s.start; i < s.end; i++) chars[i] = ' ';
  return chars.join('');
}

function baseDirection(masked: string): Dir {
  const i = masked.split('').findIndex((ch) => LETTER.test(ch));
  if (i < 0) return 'rtl';
  if (isArabic(masked[i] ?? '')) return 'rtl';
  // Skip a leading run of Capitalised words and numbers; Arabic right after it means rtl.
  const run = /^(?:\p{Lu}[\p{L}\p{N}.-]*|\d[\d.]*)(?:\s+(?:\p{Lu}[\p{L}\p{N}.-]*|\d[\d.]*))*/u.exec(
    masked.slice(i),
  );
  const rest = masked.slice(i + (run ? run[0].length : 0));
  const next = rest.split('').find((ch) => LETTER.test(ch));
  return next && isArabic(next) ? 'rtl' : 'ltr';
}

const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '"': '"', '`': '`', "'": "'" };

/** Is the quote at i an opener/closer, not an apostrophe inside a word (don't)? */
function isQuote(text: string, i: number): boolean {
  return !(text[i] === "'" && isWord(text[i - 1]) && isWord(text[i + 1]));
}

/** Extend the run so every bracket or quote it opens is closed inside it. */
function closeOpeners(text: string, start: number, end: number): number {
  for (;;) {
    const stack: string[] = [];
    for (let i = start; i < end; i++) {
      const ch = text[i] ?? '';
      const top = stack[stack.length - 1];
      if (top && PAIRS[top] === ch && isQuote(text, i)) stack.pop();
      else if (ch in PAIRS && isQuote(text, i)) stack.push(ch);
      else if (')]}'.includes(ch) && top !== undefined) stack.pop();
    }
    if (!stack.length) return end;
    const closer = PAIRS[stack[stack.length - 1] ?? ''] ?? '';
    let found = -1;
    for (let i = end; i < text.length; i++) {
      if (text[i] === closer && isQuote(text, i)) {
        found = i;
        break;
      }
    }
    if (found < 0) return end;
    end = found + 1;
  }
}

/** Runs of letters against the base direction, with the neutrals between their words. */
function oppositeRuns(text: string, masked: string, base: Dir, specials: Span[]): Span[] {
  const opposite = base === 'rtl' ? isLatin : isArabic;
  const own = base === 'rtl' ? isArabic : isLatin;
  const runs: Span[] = [];
  let i = 0;
  while (i < masked.length) {
    if (!opposite(masked[i] ?? '')) {
      i++;
      continue;
    }
    const start = i;
    // A run never crosses an always-isolated token (URL, path, code): it ends at the next one.
    const limit = Math.min(masked.length, ...specials.filter((s) => s.start >= start).map((s) => s.start));
    let lastStrong = i;
    let j = i + 1;
    for (; j < limit; j++) {
      const ch = masked[j] ?? '';
      if (own(ch)) break;
      if (opposite(ch)) lastStrong = j;
      else if (ch === ' ' && masked.slice(j).trim() === '') break;
    }
    // Stop at the last opposite letter, then take what is attached to it.
    let end = lastStrong + 1;
    // Combining marks (harakat, shadda, tanween) belong to the letter before them.
    while (end < limit && MARK.test(masked[end] ?? '')) end++;
    // Neutrals after the last letter are not part of the run unless more opposite text follows.
    if (base === 'rtl') {
      const tail = /^[\w.\-/:]*\w/u.exec(masked.slice(end));
      if (tail) end += tail[0].length;
      const version = /^ \d+(?:\.\d+)+/u.exec(masked.slice(end));
      if (version) end += version[0].length;
      end = Math.min(closeOpeners(text, start, end), limit);
    }
    runs.push({ start, end, dir: base === 'rtl' ? 'ltr' : 'rtl' });
    i = Math.max(end, j);
  }
  return runs;
}

// Signed decimals first, so "-12.5" is one isolate and not "-12" plus ".5".
const NUMBER =
  /(?<![\w-])[-+]\d+(?:[.,]\d+)+%?|(?<!\S)\+\d+(?:\s\d+)*|\d+(?:[.,:\-/]\d+)+%?|(?<![\w-])[-+]\d+%?|\d+%/gu;

function numberSpans(masked: string): Span[] {
  NUMBER.lastIndex = 0;
  return [...masked.matchAll(NUMBER)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

/**
 * `forcedBase` fixes the line's direction, for a piece of a line whose direction is already known.
 * `fixed` marks extra ranges that are always their own ltr token (inline code with its backticks
 * already stripped by the Markdown parser).
 */
export function segmentLine(text: string, forcedBase?: Dir, fixed: Span[] = []): SegmentedLine {
  if (!text) return { base: forcedBase ?? 'rtl', parts: [] };
  const own = fixed.map(({ start, end }) => ({ start, end }));
  const specials = [
    ...own,
    ...specialSpans(text).filter((s) => !own.some((f) => s.start < f.end && f.start < s.end)),
  ].sort((a, b) => a.start - b.start);
  const masked = outside(text, specials);
  const base = forcedBase ?? baseDirection(masked);
  const isolates: Span[] = [...specials];
  const runs = oppositeRuns(text, masked, base, specials).filter(
    (r) => !isolates.some((s) => r.start < s.end && s.start < r.end),
  );
  isolates.push(...runs);
  if (base === 'rtl') {
    const free = outside(text, isolates);
    isolates.push(...numberSpans(free));
  }
  isolates.sort((a, b) => a.start - b.start);

  const parts: LinePart[] = [];
  let at = 0;
  for (const s of isolates) {
    if (s.start < at) continue;
    if (s.start > at) parts.push({ text: text.slice(at, s.start), start: at });
    parts.push({ text: text.slice(s.start, s.end), start: s.start, dir: s.dir ?? 'ltr' });
    at = s.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), start: at });
  return { base, parts };
}


/**
 * The direction of a line by the same rule as segmentLine's base, or null when it has no letter
 * outside the always-ltr tokens (a line of numbers or code only decides nothing).
 */
export function strongDirection(text: string, fixed: Span[] = []): Dir | null {
  const own = fixed.map(({ start, end }) => ({ start, end }));
  const masked = outside(text, [...own, ...specialSpans(text)]);
  return LETTER.test(masked) ? baseDirection(masked) : null;
}
