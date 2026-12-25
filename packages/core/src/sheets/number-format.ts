/** Shows a number the way Excel shows it under a format code. English month and day names. */

type Condition = { readonly op: string; readonly than: number };

type Piece =
  | { readonly t: 'literal'; readonly text: string }
  | { readonly t: 'digit'; readonly ch: '0' | '#' | '?' }
  | { readonly t: 'point' | 'comma' | 'percent' | 'general' | 'text' | 'half' }
  | { readonly t: 'exponent'; readonly plus: boolean }
  /** One run of date letters: `yyyy`, `m`, `ss`; `min` is an m that means minutes, `frac` is `.00` after seconds. */
  | { readonly t: 'date'; readonly text: string }
  | { readonly t: 'elapsed'; readonly unit: 'h' | 'm' | 's'; readonly width: number };

interface Section {
  readonly condition: Condition | null;
  readonly pieces: readonly Piece[];
  readonly kind: 'number' | 'date' | 'text' | 'general' | 'literal';
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** 31 December 9999, the last day Excel knows. */
const LAST_DAY = 2_958_465;
const OUT_OF_RANGE = '########';

const NEXT =
  /"([^"]*)"|\\(.)|_(.)|\*(.)|\[([^\]]*)\]|(General)|(AM\/PM|A\/P)|(y+|m+|d+|h+|s+)|(\.0+(?=[^0#?]|$))|([0#?])|(\.)|(,)|(%)|(E[+-])|(@)|([ $\-+/():!^&'~{}<>=]|[^\x20-\x7e])/iy;

/** The sections of a code, or null when it holds something this does not know. */
function readCode(code: string): Section[] | null {
  const sections: Section[] = [];
  let pieces: Piece[] = [];
  let condition: Condition | null = null;
  const close = (): boolean => {
    const has = (...kinds: Piece['t'][]) => pieces.some((p) => kinds.includes(p.t));
    const date = has('date', 'elapsed', 'half');
    if (date && has('digit', 'percent', 'exponent', 'text', 'general')) return false;
    // `# ?/?` is a fraction, which is not drawn here.
    if (has('digit') && pieces.some((p, i) => p.t === 'literal' && p.text === '/' && pieces[i - 1]?.t === 'digit')) return false;
    if (pieces.filter((p) => p.t === 'point').length > 1 && !date) return false;
    const kind = date ? 'date' : has('general') ? 'general' : has('digit') ? 'number' : has('text') ? 'text' : 'literal';
    sections.push({ condition, pieces: kind === 'date' ? minutes(pieces) : pieces, kind });
    pieces = [];
    condition = null;
    return true;
  };
  for (let i = 0; i < code.length; ) {
    if (code[i] === ';') {
      if (!close()) return null;
      i++;
      continue;
    }
    NEXT.lastIndex = i;
    const m = NEXT.exec(code);
    if (!m) return null;
    i += m[0].length;
    const [all, quoted, escaped, space, fill, bracket, general, half, letters, fraction, digit, point, comma, percent, exponent, text] = m;
    if (quoted !== undefined || escaped !== undefined) pieces.push({ t: 'literal', text: quoted ?? escaped ?? '' });
    else if (space !== undefined) pieces.push({ t: 'literal', text: ' ' });
    else if (fill !== undefined) continue;
    else if (bracket !== undefined) {
      const elapsed = /^(h+|m+|s+)$/i.exec(bracket);
      const than = /^(<=|>=|<>|<|>|=)\s*(-?\d+(?:\.\d+)?)$/.exec(bracket);
      if (elapsed) pieces.push({ t: 'elapsed', unit: bracket.slice(0, 1).toLowerCase() as 'h', width: bracket.length });
      else if (than) condition = { op: than[1] ?? '', than: Number(than[2]) };
      else if (bracket.startsWith('$')) {
        const symbol = bracket.slice(1).replace(/-[0-9A-Fa-f,]*$/, '');
        if (symbol) pieces.push({ t: 'literal', text: symbol });
      } else if (!/^(?:black|blue|cyan|green|magenta|red|white|yellow|color ?\d{1,2})$/i.test(bracket)) return null;
    } else if (general) pieces.push({ t: 'general' });
    else if (half) pieces.push({ t: 'half' });
    else if (letters) pieces.push({ t: 'date', text: letters.toLowerCase() });
    else if (fraction && lastTime(pieces)) pieces.push({ t: 'date', text: fraction });
    else if (fraction) for (const ch of fraction) pieces.push(ch === '.' ? { t: 'point' } : { t: 'digit', ch: '0' });
    else if (digit) pieces.push({ t: 'digit', ch: digit as '0' });
    else if (point) pieces.push({ t: 'point' });
    else if (comma) pieces.push({ t: 'comma' });
    else if (percent) pieces.push({ t: 'percent' });
    else if (exponent) pieces.push({ t: 'exponent', plus: exponent.endsWith('+') });
    else if (text) pieces.push({ t: 'text' });
    else pieces.push({ t: 'literal', text: all });
  }
  return close() && sections.length <= 4 ? sections : null;
}

const lastTime = (pieces: readonly Piece[]): boolean => {
  const last = pieces.at(-1);
  return (last?.t === 'date' && last.text.startsWith('s')) || (last?.t === 'elapsed' && last.unit === 's');
};

/** An `m` next to hours or seconds is minutes, written `M` from here on. */
function minutes(pieces: readonly Piece[]): Piece[] {
  const times = pieces.flatMap((p, i) => (p.t === 'date' || p.t === 'elapsed' ? [{ p, i }] : []));
  const letter = (p: Piece | undefined) => (p?.t === 'date' ? p.text[0] : p?.t === 'elapsed' ? p.unit : undefined);
  const out = [...pieces];
  for (const [k, { p, i }] of times.entries()) {
    if (p.t !== 'date' || p.text[0] !== 'm' || p.text.length > 2) continue;
    if (letter(times[k - 1]?.p) === 'h' || letter(times[k + 1]?.p) === 's') out[i] = { t: 'date', text: p.text.toUpperCase() };
  }
  return out;
}

const codes = new Map<string, Section[] | null>();

function sectionsOf(code: string): Section[] | null {
  let sections = codes.get(code);
  if (sections === undefined) {
    if (codes.size >= 1000) codes.clear();
    sections = readCode(code);
    codes.set(code, sections);
  }
  return sections;
}

/** Whether a code shows dates or times. */
export const isDateFormat = (code: string): boolean => sectionsOf(code)?.[0]?.kind === 'date';

const trimZeros = (text: string): string => (text.includes('.') ? text.replace(/\.?0+$/, '') : text);

/** The digits of a number of 0 or more, rounded half up at `places` from its first 15 digits, as Excel rounds. */
function digitsOf(value: number, places: number): { int: string; frac: string } {
  const [mantissa = '0', exponent = '0'] = value.toExponential(14).split('e');
  const digits = mantissa.replace('.', '');
  // The number is digits × 10^-scale.
  const scale = 14 - Number(exponent);
  let n = BigInt(digits);
  if (scale > places) {
    const cut = 10n ** BigInt(scale - places);
    n = (n + cut / 2n) / cut;
  } else n *= 10n ** BigInt(places - scale);
  const all = n.toString().padStart(places + 1, '0');
  return { int: all.slice(0, all.length - places), frac: all.slice(all.length - places) };
}

/** Up to 11 characters, as a cell with no format shows a number. */
export function formatGeneral(value: number): string {
  if (value === 0) return '0';
  const size = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (size >= 1e-4 && size < 1e11) {
    const whole = size < 1 ? 1 : Math.floor(Math.log10(size)) + 1;
    const { int, frac } = digitsOf(size, Math.max(0, Math.min(9, 10 - whole)));
    if (int.length <= 11) return sign + trimZeros(frac ? `${int}.${frac}` : int);
  }
  if (size < 1e-4) {
    const { int, frac } = digitsOf(size, 9);
    const short = trimZeros(`${int}.${frac}`);
    if (Math.abs(Number(short) - size) <= size * 1e-14) return sign + short;
  }
  const [mantissa = '', exponent = ''] = size.toExponential(5).split('e');
  return `${sign}${trimZeros(mantissa)}E${exponent.startsWith('-') ? '-' : '+'}${exponent.slice(1).padStart(2, '0')}`;
}

function holds(value: number, { op, than }: Condition): boolean {
  if (op === '<') return value < than;
  if (op === '<=') return value <= than;
  if (op === '>') return value > than;
  if (op === '>=') return value >= than;
  return op === '=' ? value === than : value !== than;
}

/** The section for a number, and whether its own text already says that the number is below zero. */
function sectionFor(value: number, sections: readonly Section[]): { section: Section; signed: boolean } | null {
  const numeric = sections.length === 4 ? sections.slice(0, 3) : sections.at(-1)?.kind === 'text' && sections.length > 1 ? sections.slice(0, -1) : sections;
  const [first, second, third] = numeric;
  if (!first) return null;
  if (numeric.some((s) => s.condition)) {
    const section = numeric.find((s) => s.condition && holds(value, s.condition)) ?? numeric.findLast((s) => !s.condition);
    const below = section?.condition;
    return section ? { section, signed: below !== null && below !== undefined && below.op.startsWith('<') && below.op !== '<>' && below.than <= 0 } : null;
  }
  if (value < 0 && second) return { section: second, signed: true };
  if (value === 0 && third) return { section: third, signed: true };
  return { section: first, signed: false };
}

/** Puts digits into their places from the right; the first place takes all that are left. */
function placeInt(pieces: readonly Piece[], digits: string, grouped: boolean): string {
  let left = digits === '0' ? '' : digits;
  let out = '';
  let placed = 0;
  const first = pieces.findIndex((p) => p.t === 'digit');
  const put = (ch: string) => {
    if (grouped && placed > 0 && placed % 3 === 0 && ch !== ' ') out = `,${out}`;
    out = ch + out;
    placed++;
  };
  for (let i = pieces.length - 1; i >= 0; i--) {
    const piece = pieces[i];
    if (piece?.t === 'literal') out = piece.text + out;
    else if (piece?.t === 'percent') out = `%${out}`;
    if (piece?.t !== 'digit') continue;
    if (left) {
      put(left.slice(-1));
      left = left.slice(0, -1);
    } else if (piece.ch !== '#') put(piece.ch === '0' ? '0' : ' ');
    while (i === first && left) {
      put(left.slice(-1));
      left = left.slice(0, -1);
    }
  }
  return out;
}

function placeFrac(pieces: readonly Piece[], digits: string): string {
  const kept = digits.replace(/0+$/, '').length;
  let out = '';
  let k = 0;
  for (const piece of pieces) {
    if (piece.t === 'literal') out += piece.text;
    else if (piece.t === 'percent') out += '%';
    else if (piece.t === 'digit') {
      if (k < kept || piece.ch === '0') out += digits[k] ?? '0';
      else if (piece.ch === '?') out += ' ';
      k++;
    }
  }
  return out;
}

function numberText(value: number, pieces: readonly Piece[]): string {
  const power = pieces.findIndex((p) => p.t === 'exponent');
  const main = power < 0 ? pieces : pieces.slice(0, power);
  const pointAt = main.findIndex((p) => p.t === 'point');
  const intPieces = pointAt < 0 ? main : main.slice(0, pointAt);
  const fracPieces = pointAt < 0 ? [] : main.slice(pointAt + 1);
  const lastDigit = main.findLastIndex((p) => p.t === 'digit');
  const firstDigit = main.findIndex((p) => p.t === 'digit');
  const lastInt = intPieces.findLastIndex((p) => p.t === 'digit');
  // A comma between digits groups thousands; one after the last digit divides by a thousand.
  const grouped = intPieces.some((p, i) => p.t === 'comma' && i > firstDigit && i < lastInt);
  const thousands = main.filter((p, i) => p.t === 'comma' && (i > lastDigit || (pointAt >= 0 && i > lastInt && i < pointAt))).length;
  const percents = pieces.filter((p) => p.t === 'percent').length;
  const places = fracPieces.filter((p) => p.t === 'digit').length;
  // Counted in powers of ten at once, so 0.07 × 100 stays 7.
  let size = Number(`${value.toPrecision(15)}e${String(percents * 2 - thousands * 3)}`);
  if (!Number.isFinite(size)) size = value * 10 ** (percents * 2 - thousands * 3);
  let tail = '';
  const exponent = pieces[power];
  if (exponent?.t === 'exponent') {
    const step = Math.max(1, intPieces.filter((p) => p.t === 'digit').length);
    let e = size === 0 ? 0 : Math.floor(Math.log10(size));
    if (size !== 0 && Number(size.toExponential(14).split('e')[1]) > e) e++;
    e = Math.floor(e / step) * step;
    let mantissa = size === 0 ? 0 : Number(`${size.toPrecision(15)}e${String(-e)}`.replace(/e([+-]?\d+)e([+-]?\d+)$/, (_, a: string, b: string) => `e${String(Number(a) + Number(b))}`));
    if (Number(digitsOf(mantissa, places).int) >= 10 ** step) {
      e += step;
      mantissa /= 10 ** step;
    }
    size = mantissa;
    const after = pieces.slice(power + 1);
    const width = after.filter((p) => p.t === 'digit' && p.ch === '0').length;
    const rest = after.flatMap((p) => (p.t === 'literal' ? [p.text] : p.t === 'percent' ? ['%'] : [])).join('');
    tail = `E${e < 0 ? '-' : exponent.plus ? '+' : ''}${String(Math.abs(e)).padStart(width, '0')}${rest}`;
  }
  const { int, frac } = digitsOf(size, places);
  return placeInt(intPieces, int, grouped) + (pointAt < 0 ? '' : `.${placeFrac(fracPieces, frac)}`) + tail;
}

interface Moment {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
}

/** Excel counts 29 February 1900, which never was, and a day 0. */
function dayOf(serial: number): Moment {
  const weekday = (serial + 6) % 7;
  if (serial === 60) return { year: 1900, month: 2, day: 29, weekday };
  if (serial === 0) return { year: 1900, month: 1, day: 0, weekday };
  const date = new Date(Date.UTC(1899, 11, serial < 60 ? 31 : 30) + serial * 86_400_000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday };
}

const two = (n: number): string => String(n).padStart(2, '0');

function dateText(value: number, pieces: readonly Piece[], date1904: boolean): string {
  const places = Math.max(0, ...pieces.map((p) => (p.t === 'date' && p.text.startsWith('.') ? p.text.length - 1 : 0)));
  const shown = pieces.some((p) => (p.t === 'date' && p.text.startsWith('s')) || (p.t === 'elapsed' && p.unit === 's'));
  // Seconds round to what is shown; hours and minutes are cut, not rounded.
  const unit = 10 ** places;
  const ticks = shown ? Math.round(value * 86_400 * unit) : Math.floor(value * 86_400 * unit + 1e-4);
  const seconds = Math.floor(ticks / unit);
  const days = Math.floor(seconds / 86_400) + (date1904 ? 1462 : 0);
  if (value < 0 || days > LAST_DAY) return OUT_OF_RANGE;
  const { year, month, day, weekday } = dayOf(days);
  const hour = Math.floor(seconds / 3600) % 24;
  const minute = Math.floor(seconds / 60) % 60;
  const half = pieces.some((p) => p.t === 'half');
  const elapsed = { h: Math.floor(seconds / 3600), m: Math.floor(seconds / 60), s: seconds };
  return pieces
    .map((p) => {
      if (p.t === 'literal') return p.text;
      if (p.t === 'point') return '.';
      if (p.t === 'comma') return ',';
      if (p.t === 'half') return hour < 12 ? 'AM' : 'PM';
      if (p.t === 'elapsed') return String(elapsed[p.unit]).padStart(p.width, '0');
      if (p.t !== 'date') return '';
      const long = p.text.length;
      const pad = (n: number) => (long > 1 ? two(n) : String(n));
      switch (p.text[0]) {
        case 'y':
          return long > 2 ? String(year).padStart(4, '0') : two(year % 100);
        case 'm': {
          const name = MONTHS[month - 1] ?? '';
          return long > 5 ? name : long === 5 ? name.slice(0, 1) : long === 4 ? name : long === 3 ? name.slice(0, 3) : pad(month);
        }
        case 'M':
          return pad(minute);
        case 'd':
          return long > 3 ? (DAYS[weekday] ?? '') : long === 3 ? (DAYS[weekday] ?? '').slice(0, 3) : pad(day);
        case 'h':
          return pad(half ? hour % 12 || 12 : hour);
        case 's':
          return pad(seconds % 60);
        default:
          return `.${String(ticks % unit).padStart(places, '0').slice(0, long - 1)}`;
      }
    })
    .join('');
}

/** A number as a cell with this format code shows it. A code this does not know shows the plain number. */
export function formatNumber(value: number, code: string, date1904 = false): string {
  if (!Number.isFinite(value)) return '#NUM!';
  const sections = code === 'General' ? null : sectionsOf(code);
  const chosen = sections && sectionFor(value, sections);
  if (!chosen) return sections ? '########' : formatGeneral(value);
  const { section, signed } = chosen;
  const sign = value < 0 && !signed ? '-' : '';
  const size = Math.abs(value);
  if (section.kind === 'date') return dateText(value, section.pieces, date1904);
  if (section.kind === 'number') return sign + numberText(size, section.pieces);
  if (section.kind === 'text') return formatGeneral(value);
  return sign + section.pieces.map((p) => (p.t === 'general' ? formatGeneral(size) : p.t === 'literal' ? p.text : p.t === 'percent' ? '%' : p.t === 'point' ? '.' : p.t === 'comma' ? ',' : '')).join('');
}

/** Text as a cell with this format code shows it: a fourth section, or one with `@`, wraps it. */
export function formatText(text: string, code: string): string {
  if (code === 'General' || code === '@') return text;
  const sections = sectionsOf(code);
  const last = sections?.at(-1);
  const section = sections?.length === 4 || last?.kind === 'text' ? last : undefined;
  return section ? section.pieces.map((p) => (p.t === 'text' ? text : p.t === 'literal' ? p.text : '')).join('') : text;
}
