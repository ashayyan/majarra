import type { CellIn, SheetCell, SheetOp } from './api';

/** What the words typed in a cell stand for, and the look they ask for. */
export interface Typed {
  v: CellIn;
  look?: Pick<SheetOp & { op: 'format' }, 'format' | 'currency'>;
}

const NUMBER = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:e[-+]?\d+)?$/i;
const MONEY: Readonly<Record<string, string>> = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** A number keeps this many digits; a longer one, like a card number, stays the text it is. */
const DIGITS_MAX = 15;

function readNumber(text: string): number | null {
  if (!/\d/.test(text) || !NUMBER.test(text)) return null;
  const digits = text.replace(/e.*$/i, '').replace(/\D/g, '');
  // 007 and a card number are names, not amounts.
  if (/^[-+]?0\d/.test(text) || digits.length > DIGITS_MAX) return null;
  const n = Number(text.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** Whether 1/5/2026 is the first of May here, as this PC writes its dates. */
const dayFirst = (): boolean => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'numeric' }).formatToParts(new Date(2026, 0, 25)).find((p) => p.type !== 'literal')?.type === 'day';

/** A spreadsheet counts days from the last one of 1899. */
function serial(y: number, m: number, d: number, time: string | undefined): number | null {
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d || y < 1900) return null;
  const [h = 0, min = 0, s = 0] = (time ?? '').split(':').map(Number);
  if (h > 23 || min > 59 || s > 59) return null;
  return at.getTime() / 86_400_000 + 25_569 + (h * 3600 + min * 60 + s) / 86_400;
}

function readDate(text: string): number | null {
  const [, day = '', time] = /^(.*?)(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?$/.exec(text) ?? [];
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(day);
  if (iso) return serial(Number(iso[1]), Number(iso[2]), Number(iso[3]), time);
  const slashed = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(day);
  if (slashed) {
    const [a, b, y] = [Number(slashed[1]), Number(slashed[2]), Number(slashed[3])];
    return dayFirst() ? serial(y, b, a, time) : serial(y, a, b, time);
  }
  const named = /^(\d{1,2})[ -]([a-z]{3,9})\.?,?[ -](\d{4})$/i.exec(day);
  const first = /^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/i.exec(day);
  const [d, month, y] = named ? [named[1], named[2], named[3]] : first ? [first[2], first[1], first[3]] : [];
  if (month === undefined) return null;
  const m = MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1;
  return m > 0 ? serial(Number(y), m, Number(d), time) : null;
}

/**
 * Reads what a person typed, as Excel does: a formula after =, a number, a date, a percentage, an
 * amount of money, TRUE or FALSE; anything else, and everything after an apostrophe, is text. A CSV
 * (`plain`) keeps the words as they are.
 */
export function readTyped(text: string, { plain = false, was = null }: { plain?: boolean; was?: SheetCell | null | undefined } = {}): Typed {
  if (text === '') return { v: null };
  const said = text.trim();
  if (said.startsWith('=') && said.length > 1) return { v: { f: said.slice(1) } };
  if (plain) return { v: text };
  if (text.startsWith("'")) return { v: text.slice(1) };
  if (/^(?:true|false)$/i.test(said)) return { v: said.toLowerCase() === 'true' };
  const percent = said.endsWith('%') ? readNumber(said.slice(0, -1).trim()) : null;
  if (percent !== null) return { v: hundredth(percent), look: { format: 'percent' } };
  const money = /^([-+]?)([$€£¥]) ?(\d.*|\.\d+)$/.exec(said) ?? /^([-+]?)()(\d.*?) ?([€£¥])$/.exec(said);
  const amount = money ? readNumber(`${money[1] ?? ''}${money[3] ?? ''}`) : null;
  if (money && amount !== null) return { v: amount, look: { format: 'money', currency: MONEY[money[2] || money[4] || '$'] ?? 'USD' } };
  const number = readNumber(said);
  // In a cell that shows a percentage, 15 is 15%.
  if (number !== null) return { v: isPercent(was) ? hundredth(number) : number };
  const date = readDate(said);
  return date === null ? { v: text } : { v: date, look: { format: 'date' } };
}

const hundredth = (n: number): number => Number((n / 100).toPrecision(DIGITS_MAX));
const isPercent = (cell: SheetCell | null | undefined): boolean => cell?.k === 'n' && cell.t.endsWith('%');

/** What stands in the edit field of a cell. Reading it back with readTyped gives the same cell. */
export function editText(cell: SheetCell | null | undefined, plain = false): string {
  if (!cell) return '';
  if (cell.f !== undefined) return `=${cell.f}`;
  const text = cell.v ?? cell.t;
  if (plain) return text;
  if (isPercent(cell) && cell.v !== undefined) return `${String(Number((Number(cell.v) * 100).toPrecision(DIGITS_MAX)))}%`;
  // Text that reads as something else says that it is text.
  return cell.k === 's' && (text.startsWith("'") || typeof readTyped(text).v !== 'string') && text !== '' ? `'${text}` : text;
}

/** What a cell shows while main still works on what was typed in it. */
export function shownAtOnce(text: string, { v }: Typed, was: SheetCell | null | undefined): SheetCell | null {
  if (v === null) return null;
  const bold = was?.b ? { b: true as const } : {};
  if (typeof v === 'object') return { t: text.trim(), k: 's', f: v.f, ...bold };
  if (typeof v === 'boolean') return { t: v ? 'TRUE' : 'FALSE', k: 'b', ...bold };
  return { t: typeof v === 'string' ? v : text.trim(), k: typeof v === 'number' ? 'n' : 's', ...bold };
}
