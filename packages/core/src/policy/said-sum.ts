/**
 * Sums as people and shops write them: `1,900.00`, `1.900,00`, `1 900`, `١٩٠٠ ر.س`, `SR 1,900`, and
 * the words around them on a pay button or beside the total of a page.
 *
 * The words are a closed list: a text is read only when every word, number and sign of it is known to
 * be harmless. There is no list of words that change a price ("each", "deposit", "not included"): any
 * word that is not known here makes the whole text unread.
 */

export interface Sum {
  readonly amount: number;
  /** Three letters, as in `SAR`. */
  readonly currency: string;
}

export const sameSum = (a: number, b: number): boolean => Math.round(a * 1000) === Math.round(b * 1000);

const ISO: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'));
/** How many digits its small money has: 2 for SAR, 3 for KWD, 0 for JPY. */
export const smallDigits = (currency: string): number => (ISO.has(currency) ? (new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2) : 2);

/** The value of a digit of any script: digits stand in rows of ten. */
function digit(char: string): string {
  let at = char.codePointAt(0) ?? 0;
  let value = 0;
  while (value < 9 && /\p{Nd}/u.test(String.fromCodePoint(at - 1))) {
    at -= 1;
    value += 1;
  }
  return String(value);
}

/** Every digit as 0 to 9, small letters, one way to write each Arabic letter, and nothing that cannot be seen. */
export function plainSum(text: string): string {
  return text
    .replaceAll('\u20c1', ' sar ')
    .normalize('NFKC')
    .replace(/[\p{Cf}\u0640]/gu, '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC')
    .replace(/(?![0-9])\p{Nd}/gu, digit)
    .replaceAll('\u066a', '%')
    .replaceAll('\u066b', '.')
    .replaceAll('\u066c', ',')
    .replaceAll('\u06cc', 'ي')
    .replaceAll('ى', 'ي')
    .replaceAll('\u0671', 'ا')
    .replaceAll('\u06a9', 'ك')
    .replaceAll('ة', 'ه')
    .toLowerCase();
}

/** One number as it is written, with its marks for thousands and small money; null when it is none. */
export function readNumber(said: string, small = 2): number | null {
  const plain = said.replace(/(?<=\d)[ \u2019'](?=\d{3})/g, ',');
  if (/^\d+$/.test(plain)) return Number(plain);
  const marks = plain.replace(/\d/g, '');
  if (!/^\d[\d.,]*\d$/.test(plain) || /[.,]{2}/.test(plain)) return null;
  const last = marks.at(-1) ?? '';
  const end = plain.slice(plain.lastIndexOf(last) + 1);
  // `1,900` is a thousand and more. Three digits are small money only where it has three.
  const once = marks.indexOf(last) === marks.length - 1;
  const cut = once && (end.length !== 3 || (small === 3 && last === '.'));
  const whole = cut ? plain.slice(0, -end.length - 1) : plain;
  if (cut && end.length > small) return null;
  const groups = whole.split(/[.,]/);
  if (new Set(whole.replace(/\d/g, '')).size > 1 || (cut && whole.includes(last))) return null;
  // Groups of three; of two before the last one, as in India.
  if (groups.length > 1 && ((groups[0] ?? '').length > 3 || groups.at(-1)?.length !== 3 || !groups.slice(1, -1).every((g) => g.length === (groups[1] ?? '').length && /^\d{2,3}$/.test(g)))) return null;
  return Number(`${groups.join('')}${cut ? `.${end}` : ''}`);
}

// ---------------------------------------------------------------- the words around a sum

/** What a mark or a word next to a number can mean, after `plainSum`. */
const MARKS: ReadonlyArray<readonly [RegExp, readonly string[]]> = [
  [/^(sar|srs?|s\.r\.?|ر\.س\.?|رس)$/, ['SAR']],
  // Four countries pay in riyals, and a page of one of them need not say which.
  [/^(riyals?|rials?|ريال|ريالات|ريالا)$/, ['SAR', 'QAR', 'OMR', 'YER']],
  [/^(us\$|usd)$/, ['USD']],
  [/^(\$|dollars?|دولار|دولارات)$/, ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN']],
  [/^(ca?\$|cad)$/, ['CAD']],
  [/^(au?\$|aud)$/, ['AUD']],
  [/^nz\$$/, ['NZD']],
  [/^sg?\$$/, ['SGD']],
  [/^hk\$$/, ['HKD']],
  [/^mx\$$/, ['MXN']],
  [/^r\$$/, ['BRL']],
  [/^(€|euros?|يورو)$/, ['EUR']],
  [/^£$/, ['GBP']],
  [/^pounds?$/, ['GBP', 'EGP']],
  [/^¥$/, ['JPY', 'CNY']],
  [/^₹$/, ['INR']],
  [/^₺$/, ['TRY']],
  [/^(aed|dhs?|د\.ا\.?)$/, ['AED']],
  [/^(dirhams?|درهم)$/, ['AED', 'MAD']],
  [/^(ر\.ق\.?)$/, ['QAR']],
  [/^(د\.ك\.?)$/, ['KWD']],
  [/^(د\.ب\.?)$/, ['BHD']],
  [/^(ر\.ع\.?)$/, ['OMR']],
  [/^ج\.م\.?$/, ['EGP']],
  [/^جنيه$/, ['EGP', 'GBP', 'SDG']],
];
/** Money that several countries call the same, with the country it is of: `Omani rials`, `الدولار الأمريكي`. */
const RIYAL = ['riyals?|rials?', 'ريال(?:ات|ا)?'] as const;
const DOLLAR = ['dollars?', 'دولار(?:ات|ا)?'] as const;
const POUND = ['pounds?', 'جنيه(?:ات|ا)?'] as const;
const DINAR = ['dinars?', 'دينار(?:ات|ا)?'] as const;
const DIRHAM = ['dirhams?', 'درهم|دراهم'] as const;
const COUNTRIES: ReadonlyArray<readonly [string, readonly [string, string], string, string]> = [
  ['sar', RIYAL, 'saudi', 'سعودي'],
  ['qar', RIYAL, 'qatari?', 'قطري'],
  ['omr', RIYAL, 'omani?', 'عماني'],
  ['yer', RIYAL, 'yemeni?', 'يمني'],
  ['irr', RIYAL, 'iranian', 'ايراني'],
  ['usd', DOLLAR, 'us|u\\.s\\.|american', 'امريكي|امريكيه'],
  ['cad', DOLLAR, 'canadian', 'كندي'],
  ['aud', DOLLAR, 'australian', 'استرالي'],
  ['nzd', DOLLAR, 'new zealand', 'نيوزيلندي'],
  ['sgd', DOLLAR, 'singapore', 'سنغافوري'],
  ['hkd', DOLLAR, 'hong kong', 'هونغ كونغ'],
  ['egp', POUND, 'egyptian', 'مصري'],
  ['gbp', POUND, 'british', 'استرليني'],
  ['sdg', POUND, 'sudanese', 'سوداني'],
  ['kwd', DINAR, 'kuwaiti?', 'كويتي'],
  ['bhd', DINAR, 'bahraini?', 'بحريني'],
  ['jod', DINAR, 'jordanian', 'اردني'],
  ['iqd', DINAR, 'iraqi', 'عراقي'],
  ['aed', DIRHAM, 'uae|emirati', 'اماراتي'],
  ['mad', DIRHAM, 'moroccan', 'مغربي'],
];
const WITH_COUNTRY: ReadonlyArray<readonly [string, RegExp]> = COUNTRIES.map(([code, [english, arabic], land, landArabic]) => [
  code,
  new RegExp(String.raw`(?<!\p{L})(?:${land})\s+(?:${english})(?!\p{L})|(?<!\p{L})(?:[بول]?ال|لل)?(?:${arabic})\s+(?:ال)?(?:${landArabic})(?:ه)?(?!\p{L})`, 'gu'),
]);
const withCountry = (plain: string): string => WITH_COUNTRY.reduce((text, [code, said]) => text.replace(said, ` ${code} `), plain);
const marked = (word: string): readonly string[] | null => MARKS.find(([mark]) => mark.test(word))?.[1] ?? (ISO.has(word.toUpperCase()) ? [word.toUpperCase()] : null);


const all = (lists: readonly string[]): ReadonlySet<string> => new Set(lists.flatMap((list) => list.split('|')).map((phrase) => plainSum(phrase).trim()));

/** Doing words of a button. An "and" may stand only before one of these: `Confirm and pay`. */
const ACTS = all([
  'pay|buy|purchase|order|checkout|check-out|check out|confirm|complete|place|submit|finish|finalize|finalise|proceed|continue|book|reserve|donate|send|authorize|authorise|review|agree|accept|get',
  'ادفع|الدفع|دفع|اشتر|اشتري|الشراء|شراء|اطلب|أكمل|إكمال|إتمام|أتم|تأكيد|أكد|إرسال|متابعة|المتابعة|استمرار|الاستمرار|احجز|الحجز|حجز|تبرع|التبرع|سدد|سداد|تنفيذ',
]);
/** What else a pay button says without a word about its price. */
const HARMLESS = all([
  ...ACTS,
  'my|your|this|the|it|i|yes|please|now|here|click|tap|press|just|only|online|instantly|secure|securely|safe|safely|for|of|is|with|by|via|using|total|amount|sum|price|payment|cart|basket|bag|booking|reservation|donation|bill|invoice',
  'proceed to|continue to|go to|pay fees|from wallet|from my wallet|from your wallet|click to|tap to|press to|here to|make payment|make a payment|obligation to pay|as guest|as a guest|top up|in total|in full',
  'card|credit card|debit card|credit or debit card|bank card|saved card|visa|mastercard|master card|mada|amex|american express|discover|diners club|jcb|unionpay|maestro|paypal|apple pay|google pay|g pay|samsung pay|amazon pay|shop pay|stc pay|mada pay|benefit pay|urpay|knet|sadad|stripe',
  'الطلب|طلب|طلبك|طلبي|المبلغ|مبلغ|الإجمالي|إجمالي|المجموع|مجموع|السعر|سعر|الآن|حالا|بقيمة|فقط|بأمان|آمن|الآمن|عبر|بواسطة|باستخدام|عملية|السلة|سلتي|الفاتورة|فاتورة|إلى الدفع|للدفع|إلى إتمام|من المحفظة|من محفظتي',
  'بطاقة|البطاقة|بطاقتك|بالبطاقة|مدى|فيزا|ماستركارد|ماستر كارد|أبل باي|ابل باي|جوجل باي|باي بال|سداد',
]);
/** Things that are bought: with a price beside them it may be the price of one, so only a button with no price may name them. */
const THINGS = all(['item|items|product|products|piece|pieces|pcs|article|articles|ticket|tickets|room|rooms|table|flight|flights|seat|seats|stay|trip|night|nights|guest|guests|person|people|adult|adults|child|children|passenger|passengers|traveller|travellers|traveler|travelers', 'منتج|منتجات|قطعة|قطع|تذكرة|تذاكر|غرفة|ليلة|ليال|ليالي|مقعد|مقاعد|رحلة|ضيف|ضيوف|مسافر|مسافرين|شخص|أشخاص|سلع|أصناف']);
/** Counted things that a price beside the brackets covers: `Place order (3 items) SAR 900`. */
const ITEMS = all(['item|items|product|products|piece|pieces|pcs|article|articles|منتج|منتجات|قطعة|قطع|سلع|أصناف']);
/** The words of a line that says what is to be paid in all, and the ones that make it such a line. */
const TOTALS = all([
  'your|the|this|is|of|for|in|order|grand|final|overall|payment|invoice|booking|reservation|purchase|checkout|trip|amount|price|cost|sum|charge|due|today|now|cart|basket|bag|fare|stay|bill',
  'الطلب|طلبك|الكلي|الكلية|النهائي|النهائية|المبلغ|مبلغ|السعر|سعر|القيمة|التكلفة|الفاتورة|فاتورة|الحجز|الدفع|الواجب|دفعه|هو|اليوم|الآن|السلة|سلتك|الإقامة|الرحلة|التذكرة',
]);
const IN_ALL = all([
  'total|amount|amount due|amount payable|amount to pay|balance due|to pay|to be paid|you pay|you will pay|payable',
  'الإجمالي|إجمالي|الإجمالية|المجموع|مجموع|المستحق|المستحقة|المطلوب|المطلوب دفعه|للدفع',
]);

// Phrases that say that something IS in the price. They hold only as a whole.
const WITHIN = all(['incl|including|inclusive of|includes|شامل|شاملة|شاملا|يشمل|تشمل|شامل ل']);
const INCLUDED = all(['included|incl|inclusive|مشمولة|مشمول|مشمولة في السعر']);
const ON_TOP = all([
  'vat|gst|tax|taxes|sales tax|value added tax|local taxes|service|service fee|service fees|service charge|shipping|shipping fee|shipping fees|delivery|delivery fee|delivery fees|handling|postage|fee|fees|booking fee|booking fees|customs|duties|import duties',
  'الضريبة|ضريبة|الضرائب|القيمة المضافة|ضريبة القيمة المضافة|التوصيل|توصيل|رسوم التوصيل|الشحن|شحن|رسوم الشحن|الرسوم|رسوم الخدمة|الخدمة',
]);
const SENT = all(['shipping|delivery|postage|returns|الشحن|شحن|التوصيل|توصيل|الإرجاع|إرجاع']);
const FREE = all(['free|مجاني|مجانا|مجانية']);
const JOINS = all(['and|&|و']);
const EVERY = all(['all|the|any|applicable|جميع|كل']);

/** Signs that say nothing: stops, brackets, lines, arrows and the pictures shops put on a button. */
const PLAIN_SIGN = /^[.,:;!()[\]|·•\-–—→›»>▶►➔➜➝⟶❯←‹«◀◄⟵❮\t\u{1f512}\u{1f510}\u{1f513}\u{1f4b3}\u{1f6d2}\u{1f6cd}✓✔✅®©\n]$/u;

const TOKEN = /(?<num>\d{1,3}(?:[ \u2019']\d{3})+(?!\d)(?:[.,]\d+)?|\d(?:[\d.,]*\d)?)|(?<word>(?:us|ca?|au?|nz|hk|sg?|r|mx)?\p{Sc}|\p{L}+(?:[.-]\p{L}+)*\.?)|(?<sign>[^\S\n]*\n\s*|[^\S\n\t]*\t[^\S\n]*|[^\s\p{L}\p{N}])|(?<odd>\p{N})/gu;
interface Token {
  readonly is: 'num' | 'word' | 'sign';
  readonly text: string;
}

/** The words with every known way to write a currency as one word; null when a number of it cannot be read. */
function tokensOf(text: string): Token[] | null {
  const plain = withCountry(plainSum(text))
    .replace(/\byou['’]ll\b/g, 'you will')
    .replace(/(?<![\p{L}\p{N}])و(?=ال|ادفع|شحن|توصيل|تاكيد)/gu, 'و ')
    // The last digits of a card.
    .replace(/(?:[•·●∙]{4,}|\*{4,})\s*\d{4}(?!\d|[.,]\d)/g, ' ')
    .replace(/(?<=\b(?:card|visa|mastercard|mada|amex|express|maestro|jcb|unionpay|discover)\s+)(?:(?:ending|ends)(?:\s+(?:in|with))?\s+|(?:[•·●∙]{2,}|\*{2,})\s*)\d{4}(?!\d|[.,]\d)/g, ' ');
  const out: Token[] = [];
  for (const { 0: whole, groups } of plain.matchAll(TOKEN)) {
    const { num, word, sign } = groups ?? {};
    if (num !== undefined) out.push({ is: 'num', text: num });
    else if (word !== undefined) out.push({ is: 'word', text: word.replace(/(?<!\..*)\.$/, '') });
    else if (sign !== undefined) out.push({ is: 'sign', text: /\n/.test(whole) ? '\n' : /\t/.test(whole) ? '\t' : whole });
    else return null;
  }
  return out;
}

/** A number as it is written, with what the marks beside it can mean. */
export interface Price {
  readonly number: string;
  readonly marks: readonly (readonly string[])[];
}

export interface Said {
  /** The prices of each line. */
  readonly lines: readonly (readonly Price[])[];
  /** Currencies that stand by themselves: `Total (SAR)`. */
  readonly marks: readonly (readonly string[])[];
  /** The prices that are said to be in the price: `including SAR 117 in taxes`. */
  readonly within: readonly Price[];
  /** It names something that is bought, or how many. */
  readonly things: boolean;
  /** It says that this is the whole of it. */
  readonly total: boolean;
}

const PHRASE_MAX = 4;
/** Not a number that can be read. */
const NOT_ONE = '?';

/** Steps through tokens; every reader gives the place after what it read, or null. */
class Reader {
  /** `apart`: numbers that stand side by side are told one by one, and not held for one that was cut up. */
  constructor(
    readonly tokens: readonly Token[],
    readonly apart = false,
  ) {}

  /** The prices that are said to be in the price. */
  readonly within: Price[] = [];

  /** The longest phrase of a list that stands here. */
  one(list: ReadonlySet<string>, at: number): number | null {
    for (let n = Math.min(PHRASE_MAX, this.tokens.length - at); n > 0; n -= 1) {
      const said = this.tokens.slice(at, at + n);
      if ((n === 1 || said.every(({ is }) => is === 'word')) && list.has(said.map(({ text }) => text).join(' '))) return at + n;
    }
    return null;
  }

  sign(text: string, at: number): number | null {
    return this.tokens[at]?.is === 'sign' && this.tokens[at].text === text ? at + 1 : null;
  }

  percent(at: number): number | null {
    return this.tokens[at]?.is === 'num' ? this.sign('%', at + 1) : null;
  }

  mark(at: number): readonly string[] | null {
    const token = this.tokens[at];
    return token?.is === 'word' ? marked(token.text) : null;
  }

  /** A number with up to two marks on each side: `USD $100.00`, `900 ر.س`. */
  price(from: number): { readonly price: Price; readonly to: number } | null {
    const marks: (readonly string[])[] = [];
    const past = (at: number, signs: RegExp): number => (this.tokens[at]?.is === 'sign' && signs.test(this.tokens[at].text) ? at + 1 : at);
    let at = from;
    for (let means = this.mark(at); means !== null && marks.length < 2; means = this.mark(at)) {
      marks.push(means);
      at = past(at + 1, /^[\n\t:]$/);
    }
    const number = this.tokens[at];
    if (number?.is !== 'num') return null;
    at += 1;
    for (let n = 0; n < 2; n += 1) {
      const next = past(at, /^[\n\t]$/);
      const means = this.mark(next);
      // A mark before the next number is its own.
      const after = this.tokens[next + 1];
      if (means === null || (after?.is === 'num' && (next !== at || (/^\d{1,3}$/.test(number.text) && /[.,]\d{2}$/.test(after.text))))) break;
      marks.push(means);
      at = next + 1;
    }
    return { price: { number: !this.apart && this.#goesOn(at) ? NOT_ONE : number.text, marks }, to: at };
  }

  /** Another number stands right after this one, so both may be one that the page cut up: `1` and `900.00`. */
  #goesOn(at: number): boolean {
    const before = this.tokens[at - 1];
    let next = at;
    while (this.tokens[next]?.is === 'sign' && /^[\n\t.,]$/.test(this.tokens[next]?.text ?? '')) next += 1;
    const after = this.tokens[next];
    if (before?.is !== 'num' || after?.is !== 'num') return false;
    // Lines under each other are one number only when it can be written so.
    return this.tokens.slice(at, next).some(({ text }) => text !== '\n') || (/^\d{1,3}([.,]\d{3})*$/.test(before.text) && /^\d{3}(?!\d)/.test(after.text));
  }

  /** What is added to a price, one or more: `VAT and all fees`. */
  #onTop(from: number): number | null {
    let to: number | null = null;
    let next: number | null = from;
    while (next !== null) {
      const every: number = this.one(EVERY, next) ?? next;
      const end = this.one(ON_TOP, this.percent(every) ?? every);
      if (end === null) break;
      to = end;
      next = this.one(JOINS, end);
    }
    return to;
  }

  /** `incl. 15% VAT`, `including SAR 117 in taxes`, `VAT included`, `free shipping`. */
  included(from: number): number | null {
    const within = this.one(WITHIN, from);
    if (within !== null) {
      const every = this.one(EVERY, within) ?? within;
      const [price, percent] = [this.price(every), this.percent(every)];
      const start = percent ?? price?.to ?? every;
      if (percent === null && price !== null) this.within.push(price.price);
      return this.#onTop(this.tokens[start]?.text === 'in' || this.tokens[start]?.text === 'of' ? start + 1 : start);
    }
    const free = this.one(FREE, from);
    if (free !== null) return this.one(SENT, free);
    const sent = this.one(SENT, from);
    const gratis = sent === null ? null : this.one(FREE, sent);
    if (gratis !== null) return gratis;
    const named = this.#onTop(from);
    return named === null ? null : this.one(INCLUDED, named);
  }

  /** `(3 items)`, `(3)`, and `3 items` where `loose`. */
  count(from: number, loose: boolean): number | null {
    const open = this.sign('(', from);
    const at = open ?? from;
    if (this.tokens[at]?.is !== 'num' || !/^\d{1,3}$/.test(this.tokens[at].text)) return null;
    const named = this.one(loose ? THINGS : ITEMS, at + 1);
    if (open === null) return loose ? named : null;
    return named !== null || loose ? this.sign(')', named ?? at + 1) : null;
  }
}

/**
 * Reads words, prices and signs one after the other. Null when anything is not known. `button`: a
 * pay button. `total`: a line that says what is to be paid in all. `row`: what stands beside it.
 */
export function readSaid(text: string, about: 'button' | 'total' | 'row'): Said | null {
  const tokens = tokensOf(text);
  if (tokens === null) return null;
  const read = new Reader(tokens);
  const lines: Price[][] = [[]];
  const marks: (readonly string[])[] = [];
  let [things, total] = [false, false];
  let at = 0;
  while (at < tokens.length) {
    const known = read.included(at) ?? read.count(at, about !== 'button') ?? (about === 'button' ? read.one(HARMLESS, at) : null);
    if (known !== null) {
      at = known;
      continue;
    }
    if (about === 'total') {
      const whole = read.one(IN_ALL, at);
      const to = whole ?? read.one(TOTALS, at);
      if (to !== null) {
        total ||= whole !== null;
        at = to;
        continue;
      }
    } else if (about === 'button') {
      const thing = read.count(at, true) ?? read.one(THINGS, at);
      const and = at > 0 && tokens[at - 1]?.is === 'word' && read.mark(at - 1) === null ? read.one(JOINS, at) : null;
      if (thing !== null) {
        things = true;
        at = thing;
        continue;
      }
      if (and !== null && (read.one(ACTS, and) ?? read.included(and)) !== null) {
        at = and;
        continue;
      }
    }
    const price = read.price(at);
    if (price !== null) {
      lines.at(-1)?.push(price.price);
      at = price.to;
      continue;
    }
    const alone = about === 'button' ? null : read.mark(at);
    if (alone !== null) marks.push(alone);
    else if (tokens[at]?.is !== 'sign' || !PLAIN_SIGN.test(tokens[at]?.text ?? '')) return null;
    if (tokens[at]?.text === '\n') lines.push([]);
    at += 1;
  }
  return { lines, marks, within: read.within, things, total };
}

/** Every price in a text, whatever its words are. */
export function pricesIn(text: string): Price[] {
  const tokens = tokensOf(text) ?? [];
  const read = new Reader(tokens, true);
  const out: Price[] = [];
  let at = 0;
  while (at < tokens.length) {
    const price = read.price(at);
    if (price !== null) out.push(price.price);
    at = price?.to ?? at + 1;
  }
  return out;
}

/** Codes that are words as well (`ALL ITEMS`, `Top 10`): alone they do not say in which money a page is. */
const WORDS_TOO = new Set(['ALL', 'TOP', 'TRY', 'CUP', 'MOP', 'PEN', 'SOS', 'GEL', 'ANG', 'BAM', 'BOB', 'COP', 'RON', 'LAK', 'AMD', 'NIO', 'PAB', 'DOP', 'HUF', 'MUR', 'SLE', 'ZAR', 'CHE', 'CHW', 'XXX']);

/** Every currency a text names, by a sign, a word or a code in capital letters, or beside a number. */
export function currenciesIn(text: string): (readonly string[])[] {
  const codes = [...text.matchAll(/(?<![\p{L}\p{N}])[A-Z]{3}(?![\p{L}\p{N}])/gu)].map(([code]) => code).filter((code) => ISO.has(code) && !WORDS_TOO.has(code));
  const signs = (tokensOf(text) ?? []).flatMap(({ is, text: word }) => (is === 'word' && !ISO.has(word.toUpperCase()) ? [marked(word)] : [])).filter((means) => means !== null);
  const beside = pricesIn(text).flatMap(({ marks }) => marks).filter((means) => means.some((code) => !WORDS_TOO.has(code)));
  const plain = plainSum(text);
  const lands = COUNTRIES.filter((_, i) => plain.search(WITH_COUNTRY[i]?.[1] ?? /$^/) >= 0).map(([code]) => [code.toUpperCase()]);
  return [...codes.map((code) => [code]), ...lands, ...signs, ...beside];
}

/** A text with its sums and numbers taken out, so that its words can be held against known ones. */
export interface Outline {
  /** Small letters, one space between the words, `§` for a sum, `#` for another number, `¤` for a currency alone, and `+ / x < >` as they stand. */
  readonly words: string;
  readonly sums: readonly Price[];
  readonly numbers: readonly number[];
}

const KEPT_SIGN = /^[+/×*=<>~≈%]$/;
/** Null when a number of the text cannot be read. */
export function outline(text: string): Outline | null {
  const tokens = tokensOf(text);
  if (tokens === null) return null;
  const read = new Reader(tokens, true);
  const words: string[] = [];
  const sums: Price[] = [];
  const numbers: number[] = [];
  for (let at = 0; at < tokens.length; ) {
    const { is, text: said } = tokens[at] ?? { is: 'sign', text: '' };
    const price = read.price(at);
    // `Top 10` is a place in a list, and `TOP 10` may be money.
    const word = price !== null && is === 'word' && WORDS_TOO.has(said.toUpperCase()) && !text.includes(said.toUpperCase());
    if (price !== null && !word && (price.price.marks.length > 0 || /[.,]\d{2}$/.test(price.price.number))) {
      words.push('§');
      sums.push(price.price);
      at = price.to;
      continue;
    }
    if (is === 'num') {
      words.push('#');
      numbers.push(readNumber(said) ?? NaN);
    } else if (is === 'word') words.push(!WORDS_TOO.has(said.toUpperCase()) && marked(said) !== null ? '¤' : said);
    else if (said === '&') words.push('and');
    else if (KEPT_SIGN.test(said)) words.push(said === '×' || said === '*' ? 'x' : said);
    at += 1;
  }
  return { words: words.join(' ').replaceAll('# %', '#%'), sums, numbers };
}

/** What a price is worth in a currency; null when it is in another one, or cannot be read. */
export const worth = ({ number, marks }: Price, currency: string): number | null => (marks.every((means) => means.includes(currency)) ? readNumber(number, smallDigits(currency)) : null);

/**
 * What a pay button says about a sum: this very sum, nothing about a price, or anything else, which
 * may be another sum, more than one payment or something on top. `bare`: the sum names no currency, so another sum of the page has to say it.
 */
export function labelSays(label: string, { amount, currency }: Sum): 'this' | 'bare' | 'nothing' | 'other' {
  const said = readSaid(label, 'button');
  if (said === null) return 'other';
  const prices = said.lines.flat();
  if (prices.length === 0) return 'nothing';
  const fits = !said.things && said.within.every((price) => (worth(price, currency) ?? Infinity) <= amount) && said.lines.every((line) => line.length <= 2) && prices.every((price) => sameSum(worth(price, currency) ?? -1, amount));
  if (!fits) return 'other';
  return prices.some(({ marks }) => marks.length > 0) ? 'this' : 'bare';
}
