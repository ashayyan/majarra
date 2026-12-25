import { currenciesIn, plainSum, pricesIn, readNumber, readSaid, sameSum, smallDigits, worth, type Price, type Sum } from './said-sum.js';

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

const NAMES_IN_ALL = /\btotals?\b|\b(amount|balance) (due|payable|to pay)\b|\b(to pay|you pay|to be paid|payable)\b|(?<!\p{L})(ال)?(اجمالي|اجماليه|مجموع)(?!\p{L})|المستحق|المطلوب|للدفع/u;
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

/** A line of the page that says something about money and is no total. `after`: it stands under the last total. */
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

/** Paid again: a sum of one time says nothing about the rest. */
const AGAIN_WORDS =
  /\b(per|each|every)\s+(week|month|quarter|year|annum)\b|\/\s*(wk|week|mo|mth|month|yr|year)\b|\b(weekly|monthly|quarterly|yearly|annually|recurring|billed|standing order)\b|\brenew(s|al|als|ed|ing)?\b|\bauto[\s-]?(renew\w*|pay\w*)\b|\bsubscription\b|\bfree trial\b|\buntil (you )?cancel|شهريا|شهري(?!\p{L})|شهريه|سنويا|سنوي(?!\p{L})|سنويه|اسبوعيا|(كل|لكل) (شهر|سنه|عام|اسبوع)|(يتجدد|تتجدد|يجدد|تجديد|تلقائيا|اشتراك)/u;
/** The same, where a sum stands beside it. */
const AGAIN_BY_SUM = /\b(a|an|per|each|every)\s+(day|week|month|quarter|year)\b|\/\s*day\b|\b(daily|annual)\b|يوميا|للشهر|للسنه|باليوم/u;
const NOT_AGAIN = /\b(no|not|non|never|without)[\s-]+(an? )?(auto[\s-]?renew\w*|subscriptions?|recurring|renew\w*)|\bnewsletters?\b|\be-?mails?\b|\bmagazine\b|\boffers\b|\bdeals\b|النشره|العروض/u;

const FEES = String.raw`(?:tax(?:es)?|vat|gst|fees?|shipping|delivery|postage|handling|surcharges?|dut(?:y|ies)|customs|tips?|gratuity|insurance|service charge)`;
const FEES_AR = '(?:ال)?(?:ضريبه|ضرائب|شحن|توصيل|رسوم|جمارك|قيمه المضافه|تامين|اكراميه)';
const ON_TOP = new RegExp(String.raw`\b${FEES}\b|\b(donation|extras?|add-?ons?)\b|(?<!\p{L})${FEES_AR}(?!\p{L})|تبرع`, 'u');
/** Something is not in the price, or comes on top of it. */
const ADDED = new RegExp(
  [
    String.raw`\b(?:(?:not|never|isn['’]?t|aren['’]?t|doesn['’]?t|don['’]?t|do not|does not) (?:yet )?incl\w*|without|exclud(?:es?|ed|ing)|excl|exclusive of|before|plus|additional|extra)\.?\s+(?:(?:any|all|sales|import|the|other|local|applicable|\d+(?:\.\d+)? ?%)\s+)*${FEES}\b`,
    String.raw`\b${FEES}\b[^\n]{0,40}\b(?:not (?:yet )?incl\w*|(?:isn|aren)['’]?t incl\w*|excluded|excl|extra|(?:is|are|be|gets?) added|added (?:at|on|later|to)|on top|calculated (?:at|on|later|in|after)|separately|to be (?:paid|added|calculated))\b`,
    String.raw`\b${FEES} (?:(?:may|will|also|can) )*apply\b`,
    String.raw`^\s*(\+|plus\b)`,
    String.raw`\bon top\b|\bprices? (?:exclude|excl)\b`,
    String.raw`(غير|ليس|ليست|لا) (شامل|شامله|يشمل|تشمل|مشمول|مشموله|تتضمن|يتضمن)`,
    String.raw`(بدون|دون|قبل) ${FEES_AR}|(?<!\p{L})(س|و)?(يضاف|تضاف)(?!\p{L})|(?<!\p{L})اضافيه?(?!\p{L})`,
  ].join('|'),
  'u',
);
const NOT_ADDED = /\b(no|zero|without( any)?) (extra|additional|hidden)\b/u;
const INCLUDES = /\bincl(udes?|uded|uding|usive)?\b|شامل|يشمل|تشمل|مشمول/u;

/** Only a part of it is paid now, and the rest another time. */
const PART =
  /\bdeposit\b|\bdown[\s-]?payment\b|\bthe rest\b|\bremainder\b|\bremaining (balance|amount|payment|sum)\b|\b(first|second|third|next|final|last|1st|2nd|3rd) (payment|instal?lment)\b|\b(payment|instal?lment) \d+ (of|\/) \d+\b|\binstal?lments?\b|\b(charged?|billed|due|paid|pay|payable|collected?)\b[^\n]{0,60}\b(later|tomorrow|next (week|month|year)|on arrival|on (delivery|collection)|at (the )?(property|hotel|check-?in|pick-?up|desk|venue))\b|\bdue (on|by|in) (?!total)\S*\s*\S*\d|عربون|الباقي|المتبقي|لاحقا|دفعه (اولي|مقدمه|ثانيه)|(?<!\p{L})ال?(قسط|اقساط)(?!\p{L})|عند (الوصول|الاستلام|التسليم)/u;
const NOT_PART = /\b(no|without|zero) (a )?deposit\b/u;
/** A way to pay that is only offered. */
const OFFERED = /^\W*((cash|card|pay|payment)( by card| in cash)?|cod) (on|upon) (delivery|collection|pick-?up)( \(?cod\)?)?\W*$|^\W*(الدفع|نقدا|الدفع نقدا) عند (الاستلام|التسليم)\W*$|^\W*(buy now,? )?pay later( with \w+)?\W*$/u;
const LENDER = /\b(tabby|tamara|klarna|afterpay|clearpay|affirm|spotii|postpay|cashew|paypal pay later)\b|تابي|تمارا/u;
const INSTEAD = /^\W*(or|split|pay in|او|قسم|قسمها)(?!\p{L})/u;

/** The price of one, or how many there are: with no total beside it, the whole may be more. */
const EACH = /\b(each|nightly|ea|pp|pppn|p\.p\.?)\b|\b(per|a) (night|person|guest|ticket|item|piece|seat|room|day|adult|unit|head|pax|passenger|traveller|traveler)\b|للشخص|لليله|للقطعه|للتذكره|للوحده|لكل|(?<!\p{L})الواحده?(?!\p{L})/u;
const ONES = String.raw`(?:nights?|tickets?|guests?|rooms?|adults?|persons?|people|passengers?|seats?|copies)`;
const SEVERAL = new RegExp(String.raw`\b(?:quantity|qty|${ONES})\b\W{0,5}(?:[2-9]|\d{2,})\b(?![.,]\d)|\b(?:[2-9]|\d{2,})\s?(?:[x×]|${ONES}\b)|[x×]\s?(?:[2-9]|\d{2,})\b|(?:الكميه|العدد|عدد)\P{N}{0,15}(?:[2-9]|\d{2,})(?!\d)|(?<!\d)(?:[2-9]|\d{2,}) (?:ليال|ليالي|تذاكر|ضيوف|غرف|اشخاص|قطع|مقاعد)`, 'u');

/** What is asked for, whatever else the line calls it: nothing on the page explains more of it. */
const CHARGE = /\b(charg(e|ed|es|ing)|pay(able|ments?|ing|s)?|paid|due|debit(ed)?|owed?|bill(ed)?|authori[sz]ed?|withdrawn?|taken from)\b|من بطاقتك|من حسابك|(سيتم|يتم) (خصم|سحب)|تدفع|يدفع|الدفع|المستحق/u;
/** Taken off, or what it cost before. */
const OFF = /\b(discounts?|coupon|voucher|promo(tion)?|saved?|savings?|save|off|gift card|rebate)\b|خصم|الخصم|توفير|وفرت|قسيمه/u;
const WAS = /^\W*(the )?(original|regular|list|old|usual|previous|former|retail|market)( price)?\W*$|^\W*(was|rrp|msrp|compare at)\W*$|^\W*السعر (الاصلي|السابق|القديم|قبل الخصم)\W*$/u;
/** Free from a sum on, or what the person has. */
const NO_PRICE = /\bfree (standard |express )?(shipping|delivery|returns)\b[^\n]{0,30}\b(over|above|from)\b|\b(orders|purchases) (over|above)\b|\b(wallet|available|account|gift card) balance\b|(مجاني|مجانا)[^\n]{0,30}(فوق|اكثر من)|رصيدك|رصيد (المحفظه|الحساب)/u;

const bySmallMoney = ({ number }: Price, currency: string): boolean => new RegExp(`[.,]\\d{${String(smallDigits(currency) || 2)}}$`).test(number);

/** A line in pieces that can be held on to, none longer than a line may be. */
function pieces(line: string): string[] {
  if (line.length <= LINE_MAX) return [line];
  const out: string[] = [];
  for (let at = 0; at < line.length; at += LINE_MAX - OVERLAP) out.push(line.slice(at, at + LINE_MAX));
  return out;
}

const SPEAKS = [AGAIN_WORDS, ADDED, PART, EACH, SEVERAL];
/** A line says something about money: a sum, a currency, or a word that makes a sum mean something else. */
function speaks(entry: string): boolean {
  const plain = plainSum(entry);
  return SPEAKS.some((words) => words.test(plain)) || currenciesIn(entry).length > 0 || pricesIn(entry).some((price) => price.marks.length > 0 || /[.,]\d{2,3}$/.test(price.number)) || (ON_TOP.test(plain) && /\d/.test(plain));
}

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
    for (let i = 0; i < all.length; i += 1) {
      if (used.has(i)) continue;
      const from = i;
      const entry = [all[i] ?? ''];
      // The sums under a label are its own.
      while (rowOf(entry[0] ?? '') === null && entry.length <= 3 && i + 1 < all.length && !used.has(i + 1) && ['sum', 'less', 'mark'].includes(rowOf((all[i + 1] ?? '').slice(0, LINE_MAX)) ?? '')) {
        i += 1;
        entry.push(all[i] ?? '');
      }
      for (const text of entry.join('\n').length <= LINE_MAX ? [entry.join('\n')] : entry.flatMap(pieces)) if (speaks(text)) others.set(`${String(after(from))}${text}`, { text, after: after(from) });
    }
  };
  add(lines, found.used, (at) => last >= 0 && at > last);
  add(linesOf(rest), new Set(), () => false);
  return others.size > OTHERS_MAX ? null : { totals: found.entries, others: [...others.values()] };
}

// ---------------------------------------------------------------- held against a purchase

/** How the page's total stands to a sum: at or under it, over it (with the highest), or not to be read. */
export type TotalSays =
  /** `named`: the page says in which currency. */
  | { readonly says: 'fits'; readonly named: boolean }
  /** `there`: the page names a total, but not one that can be held against the sum. */
  | { readonly says: 'unseen'; readonly there: boolean }
  /** `sure`: a line that says nothing but the total, with its currency. */
  | { readonly says: 'higher'; readonly total: number; readonly sure: boolean };

/** A total of one time says nothing about the rest. */
const AGAIN_IN_TOTAL = /\b(week|month|quarter|year|annum|weekly|monthly|quarterly|yearly|annual|annually|mo|yr)\b|شهر|اسبوع|سنوي|للسنه|كل سنه/u;

export function totalsFit(totals: readonly string[] | null | undefined, { amount, currency }: Sum): TotalSays {
  let seen = false;
  let named = true;
  let highest = { value: 0, sure: false };
  for (const entry of totals ?? []) {
    const said = readSaid(entry, 'total');
    const known = said?.total === true;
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
}

/** Why a page keeps a pay button closed. `where`: the total itself, or another sum of the page. */
export type PageSays =
  | { readonly says: 'fits' }
  | { readonly says: 'unseen' | 'unread' | 'currency' | 'again' | 'added' | 'part' | 'each' }
  | { readonly says: 'higher'; readonly total: number; readonly sure: boolean; readonly where: 'total' | 'page' };

/** When something comes: `2 to 4 days`, `before 2 pm`, `5 January`. */
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
const WHEN = new RegExp(String.raw`(?<![\p{Nd}.,])\p{Nd}{1,2}(?:\s*(?:-|–|to|الى|إلى)\s*\p{Nd}{1,2})?\s*(?:(?:(?:business|working)\s+)?(?:days?|hours?|hrs?|weeks?|min(?:ute)?s?)\b|[ap]m\b|أيام|ايام|يوم|ساعة|ساعات)|\b\p{Nd}{1,2}(?:st|nd|rd|th)?\s+${MONTH}\b|\b${MONTH}\s+\p{Nd}{1,2}\b|(?<!\p{Nd})\p{Nd}{1,2}:\p{Nd}{2}(?!\p{Nd})`, 'giu');

/** The sums of a line in a currency, each only when it surely is a price. Null: one of them cannot be read. */
function sumsOf(entry: string, currency: string, bare: boolean): { readonly value: number; readonly marked: boolean }[] | null {
  const out: { value: number; marked: boolean }[] = [];
  const all = pricesIn(entry).filter((price) => price.marks.length > 0 || bySmallMoney(price, currency));
  if (bare) all.push(...pricesIn(entry.replace(WHEN, ' ')).filter((price) => price.marks.length === 0 && !bySmallMoney(price, currency)));
  for (const price of all) {
    const marked = price.marks.length > 0;
    const value = worth(price, currency);
    if (value !== null) out.push({ value, marked });
    else if (marked && price.marks.every((means) => means.includes(currency)) && readNumber(price.number, smallDigits(currency)) === null) return null;
  }
  return out;
}

/** What the lines that are no total have against paying a sum. `seen`: the page also names a total that fits. */
function othersSay(others: readonly OtherLine[], sum: Sum, seen: boolean): PageSays | null {
  const { amount, currency } = sum;
  const read = others.map(({ text, after }) => {
    const plain = plainSum(text);
    const onTop = ON_TOP.test(plain);
    const less = (OFF.test(plain) || text.split('\n').some((line) => LESS.test(plainSum(line).trim()))) && !CHARGE.test(plain);
    return { plain, after, onTop, less, label: plain.split('\n').filter((line) => rowOf(line) === null).join(' ').replace(/[\d.,]+/g, ' '), sums: sumsOf(text, currency, onTop && !less) };
  });
  const off = read.flatMap(({ less, sums }) => (less ? (sums ?? []) : [])).reduce((all, { value }) => all + value, 0);
  const plus = read.filter(({ less, onTop, plain }) => !less && !onTop && !CHARGE.test(plain)).flatMap(({ sums }) => sums ?? []);
  let found: PageSays | null = null;
  for (const { plain, after, onTop, less, label, sums } of read) {
    if (sums === null) return { says: 'unseen' };
    const most = sums.reduce((all, one) => (one.value > all.value ? one : all), { value: 0, marked: false });
    // `or 4 payments of SAR 225.00 with Tabby` is another way to pay, that nobody chose.
    if (most.value <= amount && LENDER.test(plain) && INSTEAD.test(plain)) continue;
    if (sums.length === 0 && OFFERED.test(plain)) continue;
    const over = most.value > amount && !sameSum(most.value, amount);
    const known = less || NO_PRICE.test(plain) || WAS.test(label);
    // More than the total, with a discount beside it that makes up for it.
    const made = !onTop && !CHARGE.test(plain) && most.value - off <= amount + 0.005;
    if (over && !known && !made) return { says: 'higher', total: most.value, sure: most.marked && CHARGE.test(plain), where: 'page' };
    if (found !== null) continue;
    const says = (why: 'again' | 'added' | 'part' | 'each'): void => void (found ??= { says: why });
    if ((AGAIN_WORDS.test(plain) || (sums.length > 0 && AGAIN_BY_SUM.test(plain))) && !(sums.length === 0 && NOT_AGAIN.test(plain))) says('again');
    if (PART.test(plain) && !NOT_PART.test(plain)) says('part');
    // `Total before VAT: SAR 782.61` stands beside a total that has it.
    if (ADDED.test(plain) && !NOT_ADDED.test(plain) && !(seen && NOT_PAID.test(plain) && most.value > 0 && most.value < amount && !sameSum(most.value, amount))) says('added');
    // A fee under the total: it is in it only when the page has a sum that leaves room for it.
    if (seen && after && onTop && !less && most.value > 0 && !INCLUDES.test(plain) && !NO_PRICE.test(plain) && !plus.some(({ value }) => value > 0 && value + most.value <= amount + 0.005)) says('added');
    if (!seen && (EACH.test(plain) || SEVERAL.test(plain))) says('each');
  }
  return found;
}

/**
 * What a page has against a pay button for a sum. `priced`: the button names the sum itself, so the
 * page need not name a total, and only may not ask for more.
 */
export function pageSays({ totals, others = [], unread }: PageRead, sum: Sum, priced: boolean): PageSays {
  if (totals === null || totals === undefined) return { says: 'unseen' };
  const total = totalsFit(totals, sum);
  if (total.says === 'higher') return { ...total, where: 'total' };
  const more = othersSay([...others, ...totals.filter((entry) => PART.test(plainSum(entry)) || ADDED.test(plainSum(entry))).map((text) => ({ text, after: false }))], sum, total.says === 'fits');
  if (more?.says === 'higher') return more;
  if (unread === true) return { says: 'unread' };
  if (total.says === 'unseen' && (!priced || total.there)) return { says: 'unseen' };
  if (more !== null) return more;
  if (priced || (total.says === 'fits' && total.named)) return { says: 'fits' };
  // The total has no currency of its own: it is taken for the only one of the page.
  const money = others.flatMap(({ text }) => currenciesIn(text));
  return { says: money.length > 0 && money.every((means) => means.includes(sum.currency)) ? 'fits' : 'currency' };
}
