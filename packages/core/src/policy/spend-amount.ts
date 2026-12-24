import { toolWords } from './connector-policy.js';

/** What a call that pays would cost, read from its input: the largest amount that any part of it names. */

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
const HOW_MANY = /^(quantity|qty|count|units|seats|nights|copies|licenses|licences|tickets|(number|num|no)of\w+|itemcount|periods|months|years|days|hours)$/;
const NO_PRICE = /(discount|saved|savings|refund|cashback|(^|_)(id|ref|reference|number|page|pages|points|weight|date|at)$|^(id|page|limit|offset)$|(items|count|quantity|qty|units|results)$)/;
const ON_TOP = /(fee|fees|tax|taxes|vat|shipping|delivery|gratuity|tip|surcharge)$/;
const EACH = /(price|cost|rate|subtotal|unitamount)/;
const ALL = /(amount|total|sum|charge|due|payable|bid|budget|payment|value|spend|pay)/;

/** `1250`, `"19.99"`, `"1,250.00"`, `"$500"`, `"500 USD"`. */
function numberOf(raw: unknown): { readonly n: number; readonly plain: boolean } | null {
  if (typeof raw === 'number') return { n: raw, plain: Number.isFinite(raw) && raw >= 0 };
  if (typeof raw !== 'string' || raw.length > 40 || !/\d/.test(raw)) return null;
  if (/^\s*\d+(\.\d+)?\s*$/.test(raw)) return { n: Number(raw), plain: true };
  if (/[a-z]{4}|\d[-/:]\d/i.test(raw)) return null;
  const digits = raw.replace(/[^\d.,-]/g, '').replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.');
  return { n: Number(digits), plain: false };
}

export function spendAmount(input: unknown): Spend | null {
  if (typeof input !== 'object' || input === null) return null;
  const currencies = new Set<string>();
  let unsure: string | undefined;

  /** What this part costs, or null when it names no amount. */
  const read = (value: unknown, depth: number): number | null => {
    if (typeof value !== 'object' || value === null) return null;
    if (depth > DEPTH_MAX) {
      unsure = 'The price is nested too deep to be read.';
      return null;
    }
    if (Array.isArray(value)) {
      const each = value.map((v) => read(v, depth + 1)).filter((n) => n !== null);
      return each.length === 0 ? null : each.reduce((a, b) => a + b, 0);
    }
    const said: number[] = [];
    const each: number[] = [];
    let many = 1;
    let onTop = 0;
    let parts = 0;
    for (const [name, raw] of Object.entries(value)) {
      const words = toolWords(name);
      const key = words.join('');
      if (/(currency|curr|ccy)/.test(key) || /^iso(4217|code)?$/.test(key)) {
        if (raw === null || raw === '') continue;
        const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
        if (CURRENCIES.has(code)) currencies.add(code);
        else unsure = 'Majarra cannot read which currency this is in.';
        continue;
      }
      if (typeof raw === 'object' && raw !== null) {
        const inner = Array.isArray(raw) && ALL.test(key) && raw.every((v) => typeof v === 'number') ? raw.reduce((a: number, b: number) => a + b, 0) : read(raw, depth + 1);
        // `amount: {value: 5}` is the amount; a list of lines is what it is made of.
        if (inner !== null) {
          if (ALL.test(key) && !Array.isArray(raw)) said.push(inner);
          else parts += inner;
        }
        continue;
      }
      const number = numberOf(raw);
      if (number === null) continue;
      if (HOW_MANY.test(key)) {
        if (number.plain && number.n > 1) many *= number.n;
        continue;
      }
      if (NO_PRICE.test(words.join('_')) || !(ON_TOP.test(key) || EACH.test(key) || ALL.test(key))) continue;
      if (!number.plain || !Number.isFinite(number.n)) unsure = 'Majarra cannot read the price as a plain number.';
      const minor = /(cents|minor|halalas|pence)/.test(key);
      const n = Number.isFinite(number.n) ? Math.abs(number.n) / (minor ? 100 : 1) : 0;
      for (const word of words) if (word.length === 3 && CURRENCIES.has(word.toUpperCase())) currencies.add(word.toUpperCase());
      if (/(total|grand)/.test(key) && !/subtotal/.test(key)) said.push(n);
      else if (ON_TOP.test(key)) onTop += n;
      else if (EACH.test(key)) each.push(n);
      else said.push(n);
    }
    const whole = Math.max(0, ...said);
    const lines = (each.length === 0 ? 0 : Math.max(...each) * many) + parts + onTop;
    if (said.length === 0 && each.length === 0 && parts === 0 && onTop === 0) return null;
    if (said.length > 0 && lines > whole + 0.005) unsure = 'The amounts of this purchase do not add up.';
    // An amount next to a number of things may be the price of one.
    if (said.length > 0 && each.length === 0 && many > 1 && !Object.keys(value).some((name) => /total/i.test(name))) {
      unsure = 'Majarra cannot tell whether the amount is for one or for all of them.';
      return Math.max(whole * many, lines);
    }
    return Math.max(whole, lines);
  };

  const amount = read(input, 0);
  if (amount === null) return null;
  if (currencies.size > 1) unsure = 'This names more than one currency.';
  return { amount, currency: [...currencies][0] ?? null, ...(unsure !== undefined && { unsure }) };
}
