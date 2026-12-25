import { aboutMoney, isBill, isOffer, isShown, readLine, type Topic } from './page-line.js';
import { currenciesIn, plainSum, pricesIn, readSaid, sameSum, smallDigits, worth, type Price, type Said, type Sum } from './said-sum.js';

/**
 * What a checkout page says about paying. A pay button opens only when nothing that a person can see
 * on its page asks for more than the purchase; one with no price of its own ("Place order") also
 * needs a total that can be read. The page's words are data: they can keep a button closed, and open
 * it for no more than what was counted or approved.
 */

/** The most of a page that is looked at, and the most of it that is handed on. */
export const PAGE_TEXT_MAX = 200_000;
const LINE_MAX = 200;
const LINES_MAX = 40;
const OTHERS_MAX = 400;
const ENTRY_MAX = 400;
/** What belongs to a label stands within so many lines of it. */
const NEAR_MAX = 10;
/** Pieces of a long line share so much, so a sum or a phrase at a cut stands whole in one of them. */
const OVERLAP = 60;

const NAMES_IN_ALL = /\btotals?\b|^\W*amount\W*(?:[\d(]|$|\p{Sc}|(?:[a-z]{2,3}\b|ر))|\byou(?: will|['’]ll) pay\b|\b(amount|balance) (due|payable|to pay)\b|\b(to pay|you pay|to be paid|payable)\b|(?<!\p{L})(ال)?(اجمالي|اجماليه|مجموع)(?!\p{L})|المستحق|المطلوب|للدفع/u;
/** A total of the things alone, or of what is saved: it is not what is paid, and may be more. */
const NOT_PAID = /\bsub[\s-]?totals?\b|\b(items?|item\(s\)|products?|merchandise|goods) totals?\b|\btotal (savings?|saved|discounts?|items?|item costs?|products?|points|weight|quantity|shipping|delivery|tax|vat)\b|\btotal (price )?(before|excl|excluding|without)\b|(اجمالي|مجموع) (المنتجات|السلع|الاصناف|الخصم|الخصومات|التوفير)|المجموع الفرعي|غير شامل|قبل (الخصم|الضريبه)/u;
/** Labels of the other rows of a summary. */
const ROW = /^(sub[\s-]?total|items?|products?|shipping|delivery|postage|handling|(sales |estimated )?tax(es)?|vat|gst|fees?|service( fee)?|discounts?|coupon|promo( code)?|gift card|tip|insurance|الشحن|التوصيل|الضريبه|ضريبه القيمه المضافه|الخصم|خصم|الرسوم|المجموع الفرعي|رسوم (الشحن|التوصيل|الخدمه))( ?\(?\d{1,2}(\.\d+)?%\)?)?[ :]*$/u;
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

/** A line of the page with a number or a word about money that is no total. `after`: it stands under the last total. */
export interface OtherLine {
  readonly text: string;
  readonly after: boolean;
}

/** What is read of a page to judge its pay buttons. Null instead of it: there is more than can be looked at. */
export interface PageMoney {
  /** The lines that name a total, each with the sums that stand by it. */
  readonly totals: readonly string[];
  readonly others: readonly OtherLine[];
}

const linesOf = (text: string): string[] =>
  text
    .split(/[\n\r\u2028\u2029]+/)
    // A tab between two numbers keeps them apart; anywhere else it is a space.
    .map((line) => line.replace(/(?<=[\d.,\p{Nd}])\s*\t\s*(?=[\d.,\p{Nd}])/gu, '\t').replace(/[^\S\t]+|\t(?![\d.,\p{Nd}])|(?<![\d.,\p{Nd}])\t/gu, ' ').trim())
    .filter((line) => line !== '');

/** The totals, and the numbers of the lines they were made of. */
function findTotals(lines: readonly string[]): { readonly entries: string[]; readonly used: Set<number> } | null {
  const out = new Set<string>();
  const used = new Set<number>();
  for (const [i, line] of lines.entries()) {
    const plain = line.length > LINE_MAX ? '' : plainSum(line);
    if (!NAMES_IN_ALL.test(plain) || NOT_PAID.test(plain)) continue;
    const sums: number[] = [];
    let rows = 0;
    for (let n = i + 1; n <= i + NEAR_MAX && n < lines.length; n += 1) {
      const next = lines[n] ?? '';
      const row = next.length > LINE_MAX ? null : rowOf(next);
      if (row === null) break;
      if (row === 'sum' || row === 'mark') sums.push(n);
      if (row !== 'note' && row !== 'mark') rows += 1;
    }
    if (!/\d/.test(plain)) {
      // Labels on one side and sums on the other: every label needs its row, and the highest sum counts.
      let labels = 1;
      while (ROW.test(plainSum(lines[i - labels] ?? ''))) labels += 1;
      // A sum over its label, when the label has none of its own and the sum no other label. A number with no currency may be anything.
      const above = lines[i - 1] ?? '';
      if (rows === 0 && above.length <= LINE_MAX && rowOf(above) === 'sum' && !ROW.test(plainSum(lines[i - 2] ?? '')) && pricesIn(above).every(({ marks }) => marks.length > 0)) sums.push(i - 1);
      else if (rows < labels) continue;
    }
    const entry = [line, ...sums.map((n) => lines[n] ?? '')].join('\n');
    if (entry.length > ENTRY_MAX) return null;
    out.add(entry);
    for (const n of [i, ...sums]) used.add(n);
    if (out.size > LINES_MAX) return null;
  }
  return { entries: [...out], used };
}

/** The lines of a page that name a total. Short and bounded; null when there is more than can be looked at. */
export const totalLines = (text: string): string[] | null => (text.length > PAGE_TEXT_MAX ? null : (findTotals(linesOf(text))?.entries ?? null));

// ---------------------------------------------------------------- what else the page says

/** A line in pieces that can be held on to, none longer than a line may be. */
function pieces(line: string): string[] {
  if (line.length <= LINE_MAX) return [line];
  const out: string[] = [];
  for (let at = 0; at < line.length; at += LINE_MAX - OVERLAP) out.push(line.slice(at, at + LINE_MAX));
  return out;
}

/** What a page says about something that can be bought besides: its sums are not paid now. */
const onlyShown = (text: string): boolean => {
  const said = readLine(text);
  return said.unknown === null && said.fees.length === 0 && said.inside.length === 0;
};

/**
 * What a page says about money, short and bounded, from the text a person can see near the button.
 * `rest`: other text of the page that may be seen. A total there opens nothing, and can keep it closed.
 */
export function pageMoney(near: string, rest = ''): PageMoney | null {
  if (near.length + rest.length > PAGE_TEXT_MAX) return null;
  const lines = linesOf(near);
  const found = findTotals(lines);
  if (found === null) return null;
  const last = Math.max(-1, ...found.used);
  const others = new Map<string, OtherLine>();
  const add = (all: readonly string[], used: ReadonlySet<number>, after: (at: number) => boolean): void => {
    let shown = false;
    for (let i = 0; i < all.length; i += 1) {
      const line = all[i] ?? '';
      if (used.has(i)) shown = false;
      if (used.has(i)) continue;
      if (isShown(line)) shown = true;
      const from = i;
      const entry = [line];
      const row = (at: number): Row => (used.has(at) || at >= all.length ? null : rowOf((all[at] ?? '').slice(0, LINE_MAX)));
      const [own, next] = [row(i), row(i + 1)];
      // A currency and its number on two lines.
      if ((own === 'mark' && next === 'sum') || (own === 'sum' && next === 'mark')) entry.push(all[(i += 1)] ?? '');
      // The sums under a label are its own.
      while (own === null && !isOffer(line) && entry.length <= 3 && ['sum', 'less', 'mark'].includes(row(i + 1) ?? '')) entry.push(all[(i += 1)] ?? '');
      const whole = entry.join('\n');
      if (isOffer(line) || (shown && onlyShown(whole))) continue;
      for (const text of whole.length <= LINE_MAX ? [whole] : entry.flatMap(pieces)) if (aboutMoney(text)) others.set(`${String(after(from))}${text}`, { text, after: after(from) });
    }
  };
  add(lines, found.used, (at) => last >= 0 && at > last);
  add(linesOf(rest), new Set(), () => false);
  return others.size > OTHERS_MAX ? null : { totals: found.entries, others: [...others.values()] };
}

/** A clock that runs, `09:59` or `Ends in 30 seconds`, which says something else at every look. */
const TICKS = /(?<![\d:])\d{1,2}(?::\d{2}){1,2}(?!\d)|(?<![\d.,])\d{1,3}\s?(?:s|m|h|secs?|seconds?|mins?|minutes?|hrs?|hours?|ثانيه|ثواني|دقيقه|دقائق|ساعه|ساعات)(?!\p{L})/gu;
const COUNTS_DOWN = /\b(?:left|remaining|remains?|expires?|ends?|hold|held|holding|reserved|within|hurry|timer|session)\b|متبقي|باقي|تنتهي|ينتهي|محجوز|خلال/u;

/** The words of a page as an answer of the person holds for them: a clock that counts down does not change them. */
export const stillSays = (text: string): string =>
  text
    .split('\n')
    .map((line) => {
      const said = plainSum(line);
      return COUNTS_DOWN.test(said) || /^\W*\d{1,2}(?::\d{2}){1,2}\W*$/.test(said) ? said.replace(TICKS, '#') : said;
    })
    .join('\n');

// ---------------------------------------------------------------- held against a purchase

const bySmallMoney = ({ number }: Price, currency: string): boolean => new RegExp(`[.,]\\d{${String(smallDigits(currency) || 2)}}$`).test(number);

/** How the page's total stands to a sum: at or under it, over it (with the highest), or not to be read. */
export type TotalSays =
  /** `named`: the page says in which currency. */
  | { readonly says: 'fits'; readonly named: boolean }
  /** `there`: the page names a total, but not one that can be held against the sum. */
  | { readonly says: 'unseen'; readonly there: boolean }
  /** `sure`: a line that says nothing but the total, with its currency. */
  | { readonly says: 'higher'; readonly total: number; readonly sure: boolean };

/** A line that is all known and names a total. `Order 2 total: SAR 900.00` counts something besides its sum, so there is more than one. */
function wholeTotal(entry: string): Said | null {
  const said = readSaid(entry, 'total');
  if (said?.total !== true) return null;
  const prices = said.lines.flat();
  return prices.some(({ marks }) => marks.length > 0) && prices.some(({ number, marks }) => marks.length === 0 && /^\d{1,3}$/.test(number)) ? null : said;
}

/** A total of one time says nothing about the rest. */
const AGAIN_IN_TOTAL = /\b(week|month|quarter|year|annum|weekly|monthly|quarterly|yearly|annual|annually|mo|yr)\b|شهر|اسبوع|سنوي|للسنه|كل سنه/u;

export function totalsFit(totals: readonly string[] | null | undefined, { amount, currency }: Sum): TotalSays {
  let seen = false;
  let named = true;
  let highest = { value: 0, sure: false };
  for (const entry of totals ?? []) {
    const said = wholeTotal(entry);
    const known = said !== null;
    // A label with a word that is not known proves nothing, but its price can still be too high.
    const prices = known ? said.lines.flat() : pricesIn(entry);
    const marks = known ? said.marks : [];
    for (const price of prices) {
      const whole = { ...price, marks: [...price.marks, ...marks] };
      const value = worth(whole, currency);
      // In other money, or in a way that cannot be read.
      if (value === null && known) return { says: 'unseen', there: true };
      if (value === null) continue;
      // A bare number may count things: it is a price when it has small money, or is this very sum.
      const isPrice = whole.marks.length > 0 || bySmallMoney(price, currency) || sameSum(value, amount);
      if (isPrice && AGAIN_IN_TOTAL.test(plainSum(entry))) return { says: 'unseen', there: true };
      if ((isPrice || (known && value > amount)) && value > highest.value) highest = { value, sure: known && whole.marks.length > 0 };
      if (isPrice && known && value > 0) {
        seen = true;
        named &&= whole.marks.length > 0;
      }
    }
  }
  if (highest.value > amount && !sameSum(highest.value, amount)) return { says: 'higher', total: highest.value, sure: highest.sure };
  return seen ? { says: 'fits', named } : { says: 'unseen', there: false };
}

/** What the browser tells about a page: see `ButtonInfo`. */
export interface PageRead {
  readonly totals?: readonly string[] | null;
  readonly others?: readonly OtherLine[];
  readonly unread?: boolean;
  /** What the button says: it stands in the text of the page as well, and is read by itself. */
  readonly label?: string;
}

/** Why a page keeps a pay button closed. `where`: the total itself, or another sum of the page. */
export type PageSays =
  | { readonly says: 'fits' }
  /** A line of the page about money that is not known, by what it seems to be about. */
  | { readonly says: Topic }
  | { readonly says: 'unseen' | 'unread' | 'currency' }
  | { readonly says: 'higher'; readonly total: number; readonly sure: boolean; readonly where: 'total' | 'page' };

const CHARGE = /\bcharg(?:ed|es?|ing)\b|\byou (?:will )?pay\b|\bdebited\b|(?:سيتم|يتم) (?:خصم|سحب)|تدفع/u;
/** What tax there usually is, where the page does not say the rate. */
const RATES = [5, 10, 14, 15, 16, 18, 19, 20, 21, 25];
const nearly = (a: number, b: number): boolean => Math.abs(a - b) < 0.015;

interface Paid {
  readonly sum: Sum;
  /** The page names a total that fits. */
  readonly seen: boolean;
  /** The total or the button says in which money it is. */
  readonly named: boolean;
  /** What the button says of itself stands on the page as well. */
  readonly label: string;
}

/** What the lines that are no total have against paying a sum. */
function othersSay(lines: readonly OtherLine[], totals: readonly string[], { sum, seen, named, label }: Paid): PageSays | null {
  const { amount, currency } = sum;
  const mine = new Set(linesOf(label).map((line) => plainSum(line)));
  const bill = isBill(lines.map(({ text }) => text));
  const read = lines.filter(({ text }) => !linesOf(text).every((line) => mine.has(plainSum(line)))).map(({ text, after }) => ({ ...readLine(text, bill), after, text }));
  const value = (price: Price): number | null => worth(price, currency);
  const inMoney = (price: Price): boolean => price.marks.every((means) => means.includes(currency));
  const add = (all: readonly Price[]): number => all.reduce((sum_, price) => sum_ + (value(price) ?? 0), 0);
  const off = add(read.flatMap(({ less }) => less));
  const tooMuch = (paid: number): boolean => paid > amount && !sameSum(paid, amount);

  // A higher sum before everything else, so the person is told of it.
  for (const { text, unknown, asked, goods, fees, inside, each } of read) {
    const all = [...asked, ...goods, ...fees.map(({ price }) => price), ...inside.map(({ price }) => price), ...each.map(({ price }) => price)];
    // A number that is in this money and that nobody can read.
    if (all.some((price) => price.marks.length > 0 && inMoney(price) && value(price) === null)) return { says: 'unseen' };
    const paid = [...goods.map((price) => (value(price) ?? 0) - off), ...[...asked, ...fees.map(({ price }) => price), ...inside.map(({ price }) => price)].map((price) => value(price) ?? 0)];
    const most = Math.max(0, ...all.map((price) => value(price) ?? 0));
    if (paid.some(tooMuch)) return { says: 'higher', total: most, sure: unknown !== null && CHARGE.test(plainSum(text)) && asked.some((price) => price.marks.length > 0 && value(price) === most), where: 'page' };
  }

  const unknown = read.find((line) => line.unknown !== null)?.unknown;
  if (unknown !== null && unknown !== undefined) return { says: unknown };
  // `Total before VAT`, and it is all of the total: the tax comes on top.
  if (read.some(({ bare }) => bare.some((price) => !((value(price) ?? Infinity) + 0.005 < amount)))) return { says: 'added' };
  // A price in other money, that says nothing about this one.
  if (read.some(({ goods, fees, inside, each }) => [...goods, ...fees.map(({ price }) => price), ...[...inside, ...each].map(({ price }) => price)].some((price) => !inMoney(price)))) return { says: named ? 'words' : 'currency' };
  if (read.some(({ inside }) => inside.some(({ price, times }) => !((value(price) ?? 0) * times <= amount + 0.05)))) return { says: 'again' };

  // How many there are of everything, and what one of it costs.
  const counts = new Map<string, number>();
  for (const [unit, count] of read.flatMap((line) => line.counts)) counts.set(unit, Math.max(counts.get(unit) ?? 0, count));
  for (const { price, unit, times } of read.flatMap(({ each }) => each)) {
    const one = value(price) ?? 0;
    const many = times ?? counts.get(unit);
    if (!seen || (many === undefined ? sameSum(one, amount) : !(one * many <= amount + 0.005))) return { says: 'each' };
  }
  if (!seen) {
    const dates = new Set(read.flatMap((line) => line.dates));
    if (dates.size > 1 || [...counts.values()].some((count) => !(count <= 1) && !(count >= 1_000))) return { says: 'each' };
    return read.some(({ fees }) => fees.length > 0) ? { says: 'added' } : null;
  }
  // Two orders on one page, each with a total of its own.
  const orders = new Set(read.flatMap(({ text }) => /^\W*(?:order|cart|basket|الطلب|طلب|السله)\W*(\d{1,2})\W*$/u.exec(plainSum(text))?.[1] ?? []));
  const byName = new Map<string, number>();
  for (const text of totals) {
    const paid = Math.max(0, ...(wholeTotal(text)?.lines.flat() ?? []).map((price) => value(price) ?? 0));
    const name = plainSum(text).replace(/[^\p{L}]+/gu, ' ').trim();
    if (paid > 0 && !sameSum(byName.get(name) ?? paid, paid)) return { says: 'each' };
    if (paid > 0) byName.set(name, paid);
  }
  if (orders.size > 1) return { says: 'each' };
  // `Total for 1 room`, and three rooms.
  for (const [unit, count] of totals.flatMap((text) => readLine(text).counts)) if (count < (counts.get(unit) ?? 0)) return { says: 'each' };

  // What stands under the total has to be in it: the parts make it up, or it is the tax of this very sum.
  const under = read.filter(({ after }) => after);
  const [feesUnder, goodsUnder] = [under.flatMap(({ fees }) => fees), under.flatMap(({ goods }) => goods)];
  if (feesUnder.length > 0 || goodsUnder.length > 0) {
    const goods = read.flatMap((line) => line.goods);
    const made = [...goods.map((price) => value(price) ?? 0), add(goodsUnder), add(goods)];
    const more = [add(feesUnder.map(({ price }) => price)), add(read.flatMap(({ fees }) => fees).map(({ price }) => price))];
    const whole = made.some((part) => more.some((on) => nearly(part + on, amountOf(totals, sum)) || nearly(part + on - off, amountOf(totals, sum))));
    const taxed = goodsUnder.length === 0 && feesUnder.every(({ price, rate, tax }) => value(price) === 0 || (tax && (rate === null ? RATES : [rate]).some((percent) => nearly((amountOf(totals, sum) * percent) / (100 + percent), value(price) ?? 0))));
    if (!whole && !taxed) return { says: feesUnder.length > 0 ? 'added' : 'words' };
  }
  return null;
}

/** The highest total of a page. */
const amountOf = (totals: readonly string[], { currency }: Sum): number =>
  Math.max(0, ...totals.flatMap((text) => wholeTotal(text)?.lines.flat() ?? []).map((price) => worth(price, currency) ?? 0));

/** `(≈ $240.00)` beside a sum: what it is in other money. */
const ROUGHLY = /[^\S\n]*\(?\s*(?:≈|~|\babout\b|\bapprox(?:imately|\.)?)\s*((?:[^\s\d()]{1,4}\s?)?\d[\d.,]*(?:\s?[^\s\d()]{1,4})?)\s*\)?/giu;
const withoutTwin = (text: string, currency: string): string =>
  text.replace(ROUGHLY, (whole, said: string) => (pricesIn(said).length === 1 && pricesIn(said).every(({ marks }) => marks.length > 0 && marks.every((means) => !means.includes(currency))) ? '' : whole));

/** `Currency: USD`, `All prices in Omani rials`. */
const IN_MONEY = /\bcurrency\b|\bprices\b|العمله|الاسعار/u;
const inOther = (text: string, currency: string): boolean => {
  const named = IN_MONEY.test(plainSum(text)) ? currenciesIn(text) : [];
  return named.length > 0 && named.every((means) => !means.includes(currency));
};

/** A riyal or a dollar of another country on a page that never says which one it means. */
function otherCountry(texts: readonly string[], currency: string): boolean {
  const named = texts.flatMap((text) => currenciesIn(text));
  if (named.some((means) => means.length === 1 && means[0] === currency)) return false;
  const kin = new Set(named.filter((means) => means.length > 1 && means.includes(currency)).flat());
  return named.some((means) => means.length === 1 && kin.has(means[0] ?? ''));
}

/**
 * What a page has against a pay button for a sum. `priced`: the button names the sum itself, so the
 * page need not name a total, and only may not ask for more.
 */
export function pageSays({ totals: read, others: lines = [], unread, label = '' }: PageRead, sum: Sum, priced: boolean): PageSays {
  if (read === null || read === undefined) return { says: 'unseen' };
  const totals = read.map((text) => withoutTwin(text, sum.currency));
  const others = lines.map(({ text, after }) => ({ text: withoutTwin(text, sum.currency), after })).filter(({ text }) => text.trim() !== '');
  const total = totalsFit(totals, sum);
  if (total.says === 'higher') return { ...total, where: 'total' };
  // A line that names a total and more than that is held against the known ones like any other.
  const unsure = totals.filter((entry) => wholeTotal(entry) === null).map((text) => ({ text, after: false }));
  const more = othersSay([...others, ...unsure], totals, { sum, seen: total.says === 'fits', named: total.says === 'fits' ? total.named : priced, label });
  if (more?.says === 'higher') return more;
  if (unread === true) return { says: 'unread' };
  if (total.says === 'unseen' && (!priced || total.there)) return { says: 'unseen' };
  if (more !== null) return more;
  if (otherCountry([label, ...totals, ...others.map(({ text }) => text)], sum.currency)) return { says: 'currency' };
  if (priced || (total.says === 'fits' && total.named)) return { says: others.some(({ text }) => inOther(text, sum.currency)) ? 'words' : 'fits' };
  // The total has no currency of its own: it is taken for the only one of the page.
  const money = others.flatMap(({ text }) => currenciesIn(text));
  return { says: money.length > 0 && money.every((means) => means.includes(sum.currency)) ? 'fits' : 'currency' };
}
