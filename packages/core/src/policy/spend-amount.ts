import { toolWords } from './connector-policy.js';
import { plainSum, readNumber, smallDigits } from './said-sum.js';

/**
 * What a call that pays would cost, read from its input. It is never less than what may be paid:
 * a fee is added to every amount that does not say that it is the whole of it, and what cannot be
 * known (a price per month, a tax with only its rate) is marked as unsure.
 */

export interface Spend {
  /** In units of the currency. */
  readonly amount: number;
  /** Null when the call names none. */
  readonly currency: string | null;
  /** Why the amount cannot be trusted to be the whole price. */
  readonly unsure?: string;
}

const CURRENCIES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'));
const DEPTH_MAX = 6;
const HOW_MANY = /^(quantity|qty|count|units|seats|nights|copies|licenses|licences|tickets|(number|num|no)of\w+|itemcount|periods|months|years|days|hours|install?ments?|cycles)$/;
const NO_PRICE = /(discount|saved|savings|refund|cashback|(^|_)(id|ref|reference|number|page|pages|points|weight|date|at)$|^(id|page|limit|offset)$|(items|count|quantity|qty|units|results)$)/;
const SMALL_MONEY = /(?<!per)cents|minor|halalas?|pence|pennies|fils|subunits?|smallestunit/;

/** A word for something that is paid on top. */
const FEE = '(?:(?<!cof|tof)fees?|tax(?:es)?|vat|gst|shipping|delivery|gratuity|tips?|surcharges?|insurance|handling|dut(?:y|ies)|customs|levy|commissions?|postage|freight|courier|extras?|add-?ons?|donations?|deposits?)';
const ON_TOP = new RegExp(`${FEE}$`);
/** Words that are a fee only next to one for money: `service_charge`, and not `service`. */
const MONEY_WORD = /(amount|cost|price|charges?|value|total|sum|money)$/;
const SERVICE = /(service|processing|packaging|platform|convenience|protection|warranty|setup|cleaning|luggage|baggage)$/;
/** One field that holds several fees by their names. */
const FEES = /(fees|taxes|charges|surcharges|extras|add-?ons|duties|commissions)$/;
const TIP = /(gratuity|tips?)$/;
const FEE_RATE = new RegExp(`${FEE}(?:rate|percent(?:age)?|pct|bps)$`);
const WITH_FEES = new RegExp(`(?:incl(?:uding|usive(?:of)?)?|with|after)(?:all)?${FEE}$`);
const WITHOUT_FEES = new RegExp(`(?:excl(?:uding|usive(?:of)?)?|before|without|pre|ex)(?:all)?${FEE}(?:total|amount|price|cost|sum)?$`);

/** The whole of it by its name. A total of the order, the cart or the items may still get fees on top. */
const WHOLE = /^((grand|final|overall|full)?total(amount|price|cost|sum|value|charges?|money|payment)?(due|payable|topay|paid|charged)?|(amount|balance|sum|price)(due|payable|topay|total|charged|paid)|grand\w*total)$/;
/** One that is said to be what is paid in the end has the tip in it too. */
const IN_THE_END = /(due|payable|topay|charged|paid|grand|final|overall|full)/;
const EACH = /(price|cost|rate|unitamount)/;
const ALL = /(amount|total|sum|charge|due|payable|bid|budget|payment|value|spend|pay)/;
/** A name that can only hold money, so words with a number in it are a price that was not read. */
const ONLY_MONEY = /((?<!cof|tof)fees?|tax(es)?|vat|tips?|gratuity|surcharges?|amount|total|price|cost|sum|payable|charges)$/;

const AGAIN = /(interval|frequency|recurring|recurrence|recurs|billing(cycle|period)|autorenew(al)?|renewal|renews|repeats?|subscription|subscribe)$/;
const NOT_AGAIN = /^(|no|none|never|false|off|0|once|one[\s_-]?(time|off)|single)$/i;
const PER_TIME = /^(per|period|cycle|term|every)$/;
const A_TIME = /\b(day|daily|week|weekly|month|monthly|quarter|quarterly|year|yearly|annual|annually)s?\b/i;

const NOT_PLAIN = 'Majarra cannot read the price as a plain number.';
const PAID_AGAIN = 'This is paid again and again, so Majarra cannot tell the whole sum.';
const FEES_UNKNOWN = 'Something is added to this price, and Majarra cannot tell how much.';
const NO_SUM = 'The amounts of this purchase do not add up.';

type Kind = 'whole' | 'part' | 'without' | 'fee' | 'each' | 'said' | 'fee_rate' | 'skip' | null;

/** What a field says about the price, by its name without the words for small money and the currency. */
function kindOf(words: readonly string[], key: string): Kind {
  if (NO_PRICE.test(words.join('_'))) return 'skip';
  if (FEE_RATE.test(key)) return 'fee_rate';
  if (WITHOUT_FEES.test(key)) return 'without';
  if (WITH_FEES.test(key)) return 'whole';
  const bare = key.replace(MONEY_WORD, '');
  if (ON_TOP.test(key) || ON_TOP.test(bare) || (bare !== key && SERVICE.test(bare))) return 'fee';
  if (WHOLE.test(key)) return 'whole';
  if (/total/.test(key)) return 'part';
  if (EACH.test(key)) return 'each';
  return ALL.test(key) ? 'said' : null;
}

function nameOf(words: readonly string[]): string {
  const kept = words.length > 1 ? words.filter((w) => !(w.length === 3 && CURRENCIES.has(w.toUpperCase()))) : words;
  const key = kept.join('');
  const without = key.replace(new RegExp(`(?:in)?(?:${SMALL_MONEY.source})(?:units?)?$`), '');
  return without === '' ? key : without;
}

/** `1250`, `"19.99"`, `"1,250.00"`, `"$500"`, `"500 USD"`. `money`: the field holds nothing but money. */
function numberOf(raw: unknown, money: boolean): { readonly n: number; readonly plain: boolean } | null {
  if (typeof raw === 'number') return { n: Number.isFinite(raw) ? Math.abs(raw) : 0, plain: Number.isFinite(raw) && raw >= 0 };
  if (typeof raw !== 'string' || !/\p{N}/u.test(raw)) return null;
  if (/^\s*\d+(\.\d+)?\s*$/.test(raw)) return { n: Number(raw), plain: true };
  const said = plainSum(raw.slice(0, 200)).trim();
  if (/^\d{1,4}([-/:.])\d{1,2}(\1\d{1,4})/.test(said) || /^\d{1,2}:\d{2}/.test(said)) return null;
  if (!money && (raw.length > 40 || /[a-z]{4}|\d[-/:]\d/.test(said))) return null;
  const numbers = (said.match(/\d{1,3}(?:[ \u2019']\d{3})+(?!\d)(?:[.,]\d+)?|\d(?:[\d.,]*\d)?/g) ?? []).map((one) => readNumber(one) ?? Number(one.replace(/[.,](?=.*[.,])/g, '').replace(',', '.')));
  return { n: Math.max(0, ...numbers), plain: false };
}

interface Cost {
  /** Null when it names nothing but fees, or no amount at all. */
  readonly sum: number | null;
  /** Fees that belong to what stands around it. */
  readonly fees: number;
  readonly tips: number;
}
const NOTHING: Cost = { sum: null, fees: 0, tips: 0 };
const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;
const most = (all: readonly number[]): number => Math.max(0, ...all);
const together = (all: readonly number[]): number => all.reduce((a, b) => a + b, 0);

export function spendAmount(input: unknown): Spend | null {
  if (typeof input !== 'object' || input === null) return null;
  const currencies = new Set<string>();
  let unsure: string | undefined;
  let small = false;

  const amountOf = (raw: unknown, key: string, money: boolean): number | null => {
    const number = numberOf(raw, money);
    if (number === null) return null;
    if (!number.plain) unsure = NOT_PLAIN;
    if (!SMALL_MONEY.test(key)) return number.n;
    small = true;
    return number.n / 100;
  };

  /** All the fees in a field for fees: a number, a list, or one field for each. */
  const feesOf = (value: unknown, depth: number, listed = false): number => {
    if (Array.isArray(value)) return together(value.map((v) => feesOf(v, depth + 1, true)));
    if (typeof value !== 'object' || value === null) return amountOf(value, '', true) ?? 0;
    const { sum, fees } = read(value, depth);
    const named = (sum ?? 0) + fees;
    if (listed && named > 0) return named;
    const others = Object.entries(value).map(([name, raw]) => {
      const words = toolWords(name);
      return typeof raw === 'object' || HOW_MANY.test(words.join('')) || kindOf(words, nameOf(words)) !== null ? 0 : (amountOf(raw, words.join(''), false) ?? 0);
    });
    return named + together(others);
  };

  const read = (value: unknown, depth: number): Cost => {
    if (typeof value !== 'object' || value === null) return NOTHING;
    if (depth > DEPTH_MAX) {
      unsure = 'The price is nested too deep to be read.';
      return NOTHING;
    }
    if (Array.isArray(value)) {
      const each = value.map((v) => read(v, depth + 1));
      const sums = each.map(({ sum }) => sum).filter((n) => n !== null);
      return { sum: sums.length === 0 ? null : together(sums), fees: together(each.map((c) => c.fees)), tips: together(each.map((c) => c.tips)) };
    }
    const whole: { readonly n: number; readonly end: boolean }[] = [];
    const part: number[] = [];
    const said: number[] = [];
    const each: number[] = [];
    let many = 1;
    let fees = 0;
    let tips = 0;
    let lines: number | null = null;
    let total = false;
    let feesToCome = false;

    for (const [name, raw] of Object.entries(value)) {
      const words = toolWords(name);
      const full = words.join('');
      if (/(currency|ccy)/.test(full) || words.includes('curr') || /^iso(4217|code)?$/.test(full)) {
        if (raw === null || raw === '') continue;
        const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
        if (CURRENCIES.has(code)) currencies.add(code);
        else unsure = 'Majarra cannot read which currency this is in.';
        continue;
      }
      const again = raw !== null && raw !== undefined && !(typeof raw === 'object' && Object.keys(raw).length === 0) && !NOT_AGAIN.test(typeof raw === 'object' ? 'x' : String(raw).trim());
      if (again && (AGAIN.test(full) || (PER_TIME.test(full) && A_TIME.test(String(raw))))) unsure = PAID_AGAIN;
      const key = nameOf(words);
      const kind = kindOf(words, key);
      const add = (n: number): void => {
        if (kind === 'whole') whole.push({ n, end: IN_THE_END.test(key) || WITH_FEES.test(key) });
        else if (kind === 'part' || kind === 'without') part.push(n);
        else if (kind === 'fee') {
          fees += n;
          if (TIP.test(key.replace(MONEY_WORD, ''))) tips += n;
        } else if (kind === 'each') each.push(n);
        else said.push(n);
      };
      if (typeof raw === 'object' && raw !== null) {
        if (FEES.test(key)) {
          fees += feesOf(raw, depth + 1);
          continue;
        }
        const numbers = Array.isArray(raw) && raw.length > 0 && kind !== null && kind !== 'skip' && raw.every((v) => typeof v !== 'object') ? raw.map((v) => amountOf(v, full, false) ?? 0) : null;
        const inner: Cost = numbers === null ? read(raw, depth + 1) : { sum: together(numbers), fees: 0, tips: 0 };
        fees += inner.fees;
        tips += inner.tips;
        if (inner.sum === null) continue;
        // `amount: {value: 5}` is the amount; a list of lines is what it is made of.
        if (kind === 'fee' || (kind !== null && kind !== 'skip' && kind !== 'fee_rate' && (numbers !== null || !Array.isArray(raw)))) add(inner.sum);
        else lines = (lines ?? 0) + inner.sum;
        continue;
      }
      if (HOW_MANY.test(full)) {
        const number = numberOf(raw, false);
        if (number?.plain && number.n > 1) many *= number.n;
        continue;
      }
      if (kind === 'skip') continue;
      if (words.length === 0) {
        if (numberOf(raw, false) !== null) unsure = 'A part of this purchase has a name that Majarra cannot read.';
        continue;
      }
      if (kind === null) continue;
      const n = amountOf(raw, full, ONLY_MONEY.test(key));
      if (n === null) continue;
      if (/total/.test(full)) total = true;
      if (kind === 'fee_rate') {
        if (n > 0) feesToCome = true;
        continue;
      }
      if (kind === 'without') feesToCome = true;
      for (const word of words) if (word.length === 3 && words.length > 1 && CURRENCIES.has(word.toUpperCase())) currencies.add(word.toUpperCase());
      add(n);
    }

    if (whole.length + part.length + said.length + each.length === 0 && lines === null) return { sum: null, fees, tips };
    if (whole.length === 0 && feesToCome && fees === 0) unsure ??= FEES_UNKNOWN;
    // Several prices, and none of them is the whole: all of them may be paid.
    const prices = [...new Set(each.filter((n) => n > 0))];
    const things = together(prices) * many + (lines ?? 0);
    const itemised = each.length > 0 || lines !== null;
    const listed = Math.max(things, most(part));
    // An order total that its parts and its fees make up has the fees in it.
    const made = part.some((n, i) => {
      const others = Math.max(things, most(part.filter((_, at) => at !== i)));
      return others > 0 && near(n, listed) && near(n, others + fees);
    });
    const all = made ? listed : listed + fees;

    if (whole.length > 0) {
      const top = whole.reduce((a, b) => (b.n > a.n ? b : a));
      const paid = near(top.n, all) || top.end ? top.n : top.n + tips;
      if (all > top.n + 0.005) unsure = NO_SUM;
      return { sum: Math.max(paid, all, most(said)), fees: 0, tips: 0 };
    }
    if (prices.length > 1) unsure ??= 'This names several prices, and Majarra cannot tell which are paid.';
    if (said.length === 0) return { sum: all, fees: 0, tips: 0 };
    const amount = most(said);
    if ((itemised || part.length > 0) && near(amount, all)) return { sum: amount, fees: 0, tips: 0 };
    if (listed > amount + 0.005) unsure = NO_SUM;
    // An amount next to a number of things may be the price of one.
    const one = each.length === 0 && many > 1 && !total;
    if (one) unsure = 'Majarra cannot tell whether the amount is for one or for all of them.';
    return { sum: Math.max(amount * (one ? many : 1) + fees, all), fees: 0, tips: 0 };
  };

  const cost = read(input, 0);
  if (cost.sum === null && cost.fees === 0) return null;
  // Sums of small money are whole.
  const amount = Math.round(((cost.sum ?? 0) + (cost.sum === null ? cost.fees : 0)) * 1000) / 1000;
  const [currency = null] = currencies;
  if (currencies.size > 1) unsure = 'This names more than one currency.';
  if (small && currency !== null && smallDigits(currency) !== 2) unsure = NOT_PLAIN;
  return { amount, currency, ...(unsure !== undefined && { unsure }) };
}
