/**
 * Sums as people and shops write them: `1,900.00`, `1.900,00`, `1 900`, `١٩٠٠ ر.س`, `SR 1,900`. The
 * words on a pay button are read here, and a price there that cannot be read never counts as fitting.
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

// ---------------------------------------------------------------- the words of a button

/** What a mark or a word next to a number can mean, after `plainSum`. */
const MARKS: ReadonlyArray<readonly [RegExp, readonly string[]]> = [
  [/^(sar|srs?|s\.r\.?|riyals?|ر\.س\.?|رس|ريال|ريالات|ريالا|ريال سعودي|saudi riyals?)$/, ['SAR']],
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
  [/^(£|pounds?)$/, ['GBP']],
  [/^¥$/, ['JPY', 'CNY']],
  [/^₹$/, ['INR']],
  [/^₺$/, ['TRY']],
  [/^(aed|dhs?|dirhams?|د\.ا\.?|درهم)$/, ['AED']],
  [/^(ر\.ق\.?)$/, ['QAR']],
  [/^(د\.ك\.?)$/, ['KWD']],
  [/^(د\.ب\.?)$/, ['BHD']],
  [/^(ر\.ع\.?)$/, ['OMR']],
  [/^(ج\.م\.?|جنيه)$/, ['EGP']],
];
const marked = (word: string): readonly string[] | null => MARKS.find(([mark]) => mark.test(word))?.[1] ?? (ISO.has(word.toUpperCase()) ? [word.toUpperCase()] : null);
const isMark = (word: string): boolean => /\p{Sc}/u.test(word) || MARKS.some(([mark]) => mark.test(word));

const words = (list: string): ReadonlySet<string> => new Set(list.split(/\s+/));
/** A price that is not the whole of it, is paid more than once, or is only a guess. */
const NOT_ALL = words(`plus excl excluding exclusive excludes without before extra additional starting starts min minimum least approx approximately about around estimated est roughly up
  x per each apiece every monthly weekly yearly annual annually daily hourly quarterly month months week weeks year years mo yr recurring recurs renews renew renewal auto-renew subscribe subscription subscriptions membership
  instalment instalments installment installments payments payment-plan plan split later deposit down then first remaining balance trial
  زائد بدون باستثناء ابتداء يبدا تبدا تقريبا حوالي لكل كل شهر شهري شهريا للشهر اسبوع اسبوعي اسبوعيا سنه سنوي سنويا للسنه يوميا قسط اقساط تقسيط دفعات اشتراك اشترك عربون لاحقا مرات`);
/** Numbers in words, or cut short. */
const NUMBER_WORDS = words('k m bn hundred thousand million billion lakh crore الف الاف الفين الفان مليون مليار مايه مائه ميه مييه مئه مايتين مئتين ميات');
/** Paid on top, unless the words say that it is in the price. */
const ON_TOP = words('shipping delivery tax taxes vat gst fee fees tip gratuity surcharge handling insurance customs duties postage service الشحن شحن التوصيل توصيل الضريبه ضريبه رسوم الرسوم بقشيش اكراميه');
const WITHIN = words('incl including inclusive includes included free شامل شامله يشمل تشمل شاملا مجاني مجانا مجانيه');
const QUALIFIED = words('omani qatari yemeni iranian canadian australian عماني قطري يمني ايراني كندي استرالي');
/** What may stand next to a number that has no currency beside it. */
const NEUTRAL = words(`pay buy purchase order checkout confirm complete place total amount sum price for of is and now today securely secure safely with by using via to only online donate book reserve send submit
  ادفع الدفع دفع اشتر اشتري شراء المبلغ مبلغ الاجمالي اجمالي المجموع مجموع السعر الان بقيمه تاكيد الطلب فقط بامان عبر`);
const COUNTED = words('item items product products piece pieces pcs article articles night nights ticket tickets guest guests adult adults child children person people seat seats room rooms bag bags منتج منتجات قطعه قطع ليله ليال تذكره تذاكر');

const TOKEN = /(?<num>\d{1,3}(?:[ \u2019']\d{3})+(?!\d)(?:[.,]\d+)?|\d(?:[\d.,]*\d)?)|(?<word>(?:us|ca?|au?|nz|hk|sg?|r|mx)?\p{Sc}|\p{L}+(?:[.-]\p{L}+)*\.?)|(?<sign>[^\s\p{L}\p{N}])|(?<odd>\p{N})/gu;
interface Token {
  readonly text: string;
  readonly num?: true;
  readonly sign?: true;
  /** It touches the one before it. */
  readonly stuck: boolean;
}
/** Signs that change what a price means; the rest (dots, brackets, arrows, pictures) says nothing. */
const CHANGES = /^[+*×/~≈≤≥±=^÷]$/;

/** The words of the button with every known way to write a currency as one word; null when a number of it cannot be read. */
function tokensOf(label: string): Token[] | null {
  const text = plainSum(label).replace(/ريال سعودي/g, 'sar').replace(/saudi\s+riyals?/g, 'sar').replace(/(?:[•·●∙]{2,}|\*{3,})\s*\d{4}(?!\d)/g, ' ').replace(/\b(?:ending|ends)(?:\s+(?:in|with))?\s+\d{4}(?![\d.,])/g, ' ');
  const out: Token[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const { num, word, sign, odd } = m.groups ?? {};
    if (odd !== undefined) return null;
    const before = out.at(-1);
    out.push({ text: word?.replace(/(?<!\..*)\.$/, '') ?? m[0], ...(num !== undefined && { num: true as const }), ...(sign !== undefined && { sign: true as const }), stuck: before !== undefined && m.index > 0 && !/\s/.test(text[m.index - 1] ?? ' ') });
  }
  return out;
}

/** Nothing of these words can mean another sum, more than one payment, or something on top. */
export function sumsFit(label: string, { amount, currency }: Sum): boolean {
  const tokens = tokensOf(label);
  if (tokens === null) return false;
  const has = (list: ReadonlySet<string>): boolean => tokens.some(({ text }) => list.has(text));
  if (has(NOT_ALL) || has(NUMBER_WORDS) || has(QUALIFIED)) return false;
  if (tokens.some(({ text, sign }) => sign === true && CHANGES.test(text))) return false;
  if (!tokens.some((t) => t.num) && !tokens.some(({ text }) => isMark(text))) return true;
  if (has(ON_TOP) && !has(WITHIN)) return false;

  /** The word next to a token, past signs that say nothing. */
  const beside = (from: number, step: 1 | -1): Token | undefined => {
    let at = from + step;
    while (tokens[at]?.sign) at += step;
    return tokens[at];
  };
  const read = new Set<Token>();
  const fits = tokens.every((token, i) => {
    if (!token.num) return true;
    const [before, after] = [beside(i, -1), beside(i, 1)];
    const next = tokens[i + 1];
    if (next?.text === '%') return has(WITHIN) && !(before !== undefined && marked(before.text) !== null && isMark(before.text));
    const marks = [before, after].flatMap((t) => {
      const means = t === undefined || t.num ? null : marked(t.text);
      return t === undefined || means === null ? [] : [{ t, means }];
    });
    if (marks.length === 0 && after !== undefined && COUNTED.has(after.text) && /^\d{1,3}$/.test(token.text)) return true;
    // A letter that stands in a number: 19OO, 900SARx.
    if ([tokens[i - 1], next].some((t, side) => t !== undefined && !t.sign && !t.num && (side === 0 ? token.stuck : t.stuck) && marked(t.text) === null)) return false;
    for (const { t, means } of marks) {
      if (!means.includes(currency)) return false;
      read.add(t);
    }
    if (marks.length === 0 && ![before, after].every((t) => t === undefined || t.num || NEUTRAL.has(t.text))) return false;
    if (before?.text === 'from' || before?.text === 'من' || (marks.some(({ t }) => t === before) && /^(from|من)$/.test(beside(tokens.indexOf(before as Token), -1)?.text ?? ''))) return false;
    const said = readNumber(token.text, smallDigits(currency));
    return said !== null && sameSum(said, amount);
  });
  // A currency with no number that was read: the sum is written some other way.
  return fits && tokens.every((t) => t.num || !isMark(t.text) || read.has(t));
}
