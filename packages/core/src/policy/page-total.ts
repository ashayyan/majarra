import { plainSum, pricesIn, readSaid, sameSum, smallDigits, worth, type Sum } from './said-sum.js';

/**
 * What a checkout page says is to be paid in all. A pay button with no price of its own ("Place
 * order") opens only when this can be read and is not more than the purchase. The page's words are
 * data: they can keep a button closed, and open it for no more than what was counted or approved.
 */

/** The most of a page that is looked at, and the most of it that is handed on. */
export const PAGE_TEXT_MAX = 200_000;
const LINE_MAX = 200;
const LINES_MAX = 40;
const ENTRY_MAX = 400;
/** What belongs to a label stands within so many lines of it. */
const NEAR_MAX = 10;

const NAMES_IN_ALL = /\btotals?\b|\b(amount|balance) (due|payable|to pay)\b|\b(to pay|you pay|to be paid|payable)\b|(?<!\p{L})(ال)?(اجمالي|اجماليه|مجموع)(?!\p{L})|المستحق|المطلوب|للدفع/u;
/** A total of the things alone, or of what is saved: it is not what is paid, and may be more. */
const NOT_PAID = /\bsub[\s-]?totals?\b|\b(items?|products?|merchandise|goods) totals?\b|\btotal (savings?|saved|discounts?|items?|products?|points|weight|quantity)\b|\btotal (price )?(before|excl|excluding|without)\b|(اجمالي|مجموع) (المنتجات|السلع|الاصناف|الخصم|الخصومات|التوفير)|المجموع الفرعي|غير شامل|قبل (الخصم|الضريبه)/u;
/** Labels of the other rows of a summary. */
const ROW = /^(sub[\s-]?total|items?|products?|shipping|delivery|postage|handling|(sales |estimated )?tax(es)?|vat|gst|fees?|service( fee)?|discounts?|coupon|promo( code)?|gift card|tip|insurance|الشحن|التوصيل|الضريبه|ضريبه القيمه المضافه|الخصم|خصم|الرسوم|المجموع الفرعي|رسوم (الشحن|التوصيل|الخدمه))( ?\(?\d{1,2}(\.\d+)?%\)?)?[ :]*$/u;
/** Paid again: a total of one time says nothing about the rest. */
const AGAIN = /\b(week|month|quarter|year|annum|weekly|monthly|quarterly|yearly|annual|annually|mo|yr)\b|شهر|اسبوع|سنوي|للسنه|كل سنه/u;
const NOTHING = /^(free|مجاني|مجانا|-|–|—)$/;
const LESS = /^[-−–]\s*(?=\S)|(?<=\d)[-−]$/;

type Row = 'sum' | 'less' | 'nothing' | 'mark' | 'note' | null;
/** What a line under a label is; null when it is something else, so the row has ended. */
function rowOf(line: string): Row {
  const plain = plainSum(line).trim();
  if (NOTHING.test(plain)) return 'nothing';
  const said = readSaid(plain.replace(LESS, ''), 'row');
  if (said === null) return null;
  if (said.lines.flat().length > 0) return LESS.test(plain) ? 'less' : 'sum';
  return said.marks.length > 0 ? 'mark' : 'note';
}

/**
 * The lines of a page that name a total, each with the sums that stand by it, for `totalsFit`.
 * Short and bounded. Null when there is more than can be looked at.
 */
export function totalLines(text: string): string[] | null {
  if (text.length > PAGE_TEXT_MAX) return null;
  const lines = text
    .split(/[\n\r\u2028\u2029]+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '');
  const out = new Set<string>();
  for (const [i, line] of lines.entries()) {
    const plain = line.length > LINE_MAX ? '' : plainSum(line);
    if (!NAMES_IN_ALL.test(plain) || NOT_PAID.test(plain)) continue;
    const sums: string[] = [];
    let rows = 0;
    for (const next of lines.slice(i + 1, i + 1 + NEAR_MAX)) {
      const row = next.length > LINE_MAX ? null : rowOf(next);
      if (row === null) break;
      if (row === 'sum' || row === 'mark') sums.push(next);
      if (row !== 'note' && row !== 'mark') rows += 1;
    }
    if (!/\d/.test(plain)) {
      // Labels on one side and sums on the other: every label needs its row, and the highest sum counts.
      let labels = 1;
      while (ROW.test(plainSum(lines[i - labels] ?? ''))) labels += 1;
      if (rows < labels) continue;
      // Sums over their labels: the one above may be the total.
      const above = lines[i - 1];
      if (above !== undefined && above.length <= LINE_MAX && rowOf(above) === 'sum') sums.push(above);
    }
    const entry = [line, ...sums].join('\n');
    if (entry.length > ENTRY_MAX) return null;
    out.add(entry);
    if (out.size > LINES_MAX) return null;
  }
  return [...out];
}

/** How the page's total stands to a sum: at or under it, over it (with the highest), or not to be read. */
export type TotalSays = { readonly says: 'fits' | 'unseen' } | { readonly says: 'higher'; readonly total: number };
const UNSEEN: TotalSays = { says: 'unseen' };

export function totalsFit(totals: readonly string[] | null | undefined, { amount, currency }: Sum): TotalSays {
  let seen = false;
  let highest = 0;
  for (const entry of totals ?? []) {
    const [label = '', ...sums] = entry.split('\n');
    const said = readSaid(label, 'total');
    const known = said?.total === true;
    // A label with a word that is not known proves nothing, but its price can still be too high.
    const beside = readSaid(sums.join('\n'), 'row');
    const prices = [...(known ? said.lines.flat() : pricesIn(label)), ...(beside?.lines.flat() ?? [])];
    const marks = [...(known ? said.marks : []), ...(beside?.marks ?? [])];
    for (const price of prices) {
      const whole = { ...price, marks: [...price.marks, ...marks] };
      const value = worth(whole, currency);
      // In other money, or in a way that cannot be read.
      if (value === null && known) return UNSEEN;
      if (value === null) continue;
      // A bare number may count things: it is a price when it has small money, or is this very sum.
      const isPrice = whole.marks.length > 0 || new RegExp(`[.,]\\d{${String(smallDigits(currency) || 2)}}$`).test(price.number) || sameSum(value, amount);
      if (isPrice && AGAIN.test(plainSum(label))) return UNSEEN;
      if (isPrice || (known && value > amount)) highest = Math.max(highest, value);
      if (isPrice && known && value > 0) seen = true;
    }
  }
  if (highest > amount && !sameSum(highest, amount)) return { says: 'higher', total: highest };
  return seen ? { says: 'fits' } : UNSEEN;
}
