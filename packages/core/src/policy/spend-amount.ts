import { toolWords } from './connector-policy.js';
import { currenciesIn, plainSum, pricesIn, readNumber, smallDigits } from './said-sum.js';
import { fieldSays, isDay, numberedTwin, unknownField } from './spend-fields.js';

/**
 * What a call that pays would cost, read from its input. It is never less than what may be paid:
 * a fee is added to every amount that does not say that it is the whole of it, and what cannot be
 * known (a price per month, a tax with only its rate) is marked as unsure.
 *
 * A number of things belongs to the price in its own record, multiplies all that is inside it, and is
 * multiplied by a price of one outside it. Every other number has to have a name that is known to
 * say nothing about how much is bought. Only a total of the order makes these questions go away.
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
/** How many of a thing, by the last word of its name. */
const HOW_MANY = /(^|_)(quantit(y|ies)|qtys?|counts?|units|seats|nights|copies|licen[cs]es|tickets|pieces|pcs|packs|boxes|items|products|rooms|bottles|bags|pairs|times|multiplier|periods|install?ments?|cycles)$|^(num|number|no|nr)_of_\w+$|^how_many(_\w+)?$/;
const HOW_LONG = /^(months|years|weeks|days|hours|minutes)$/;
/** People: a price may be for all of them. */
const WHO = /(^|_)(persons?|people|guests|pax|adults|children|kids|infants|passengers|travell?ers|attendees|participants|users|members)$/;
/** A name that beside a list says no more than how much the list holds. */
const TALLY = /^((total|number|num|no|nr)_(of_)?(items|products|units)|(items?|products?)_count|total_(quantity|qty|count))$/;
/** Money that is taken off. */
const OFF = /(^|_)(discount|discounts|coupon|promo|voucher|savings?|saved)(_(amount|value|total))?$/;
/** Of something that can be bought, not of what is: a limit, or what is in stock. */
const LIMIT = /(^|_)(min|max|minimum|maximum|limit|stock|available|remaining|left)(_|$)/;
const NO_PRICE = /(discount|saved|savings|refund|cashback|(^|_)(id|ref|reference|number|page|pages|points|weight|date|at)$|^(id|page|limit|offset)$)/;
/** Numbers that say nothing about how much is bought or paid. */
const NO_MATTER = /(^|_)(ids?|uuid|refs?|references?|numbers?|no|nr|codes?|zip|zipcode|postal|postcode|phone|mobile|tel|telephone|fax|dates?|time|datetime|timestamp|at|on|created|updated|expires|expiry|page|pages|limit|offset|cursor|points|weight|width|height|length|depth|size|sizes|lat|lng|lon|latitude|longitude|street|building|floor|apartment|flat|age|rating|score|version|ttl|timeout|retry|retries|priority|position|index|month|year|day|hour|minute|last4|last_4|digits|sku|barcode|ean|upc|gtin|isbn|token|key|nonce|account|iban|model|color|colour|image|images|photos?|pictures?|tags?|notes?|attempts?)$|^(shipping|delivery|return|returns|warranty|handling|lead|processing)_(days|weeks|hours|months|years|minutes|zone)$/;
/** Lists that are not of things to buy. */
const OTHER_LISTS = /(^|_)(tags|images|photos|pictures|urls|links|notes|comments|categories|features|labels|address|lines|methods|scopes|fields|expand|include|headers|keywords|attachments|codes|coupons|discounts)$/;
/** Records about somebody or some place: only a price or a count in them says something. */
const ABOUT = /(^|_)(address|customer|buyer|contact|user|profile|person|recipient|payee|merchant|seller|vendor|billing|card|device|location|metadata|meta|options|settings|schedule|headers)$/;
/** A price of one night, one kilo or one month, and the name of what must be counted then. */
const PER_ONE = /(?:^|_)per_(?!cent)([a-z]+)|(?:^|_)(hour|dai|night|week|month|quarter|year|annual)(?:ly)?(?=_|$)/;
const COUNTED_BY: Readonly<Record<string, RegExp>> = { dai: /days/, annual: /years/, person: WHO, guest: WHO, adult: WHO };
const OF_ONE = /(^|_)(unit|each|per|piece|single)(_|$)/;
const ONE_THING = /^(units?|items?|pieces?|products?|tickets?|seats?|cop(y|ies)|licen[cs]es?|packs?|box|each)$/;
/** Words that people wrote. A count in them is looked for, and nothing else. */
const FREE_WORDS = /(^|_)(name|title|description|note|notes|memo|comments?|message|reason|label|text|subject|sku|details|summary|address|url|email|image)$/;
const THINGS = /(^|_)((order|cart|line)?items?|products?|things|goods|articles|contents|cart|basket|order|purchase)$/;
const TIMES = /(?<!\d\s?)(?:^|[\s(,])[x\u00d7*]\s?(\d{1,3})(?=$|[\s).,;])|(?:^|\()\s*(\d{1,6})\s?[x\u00d7](?=\s*\p{L}|$)|\s(\d{1,6})\s?[x\u00d7]\)?$|(?:^|[^\p{L}])(?:quantity|qty|count|الكميه|كميه|عدد)[^\p{L}\p{N}]{0,3}(\d{1,6})/u;
const A_NUMBER_OF = /(?:^|\s)(\d{1,6})\s?(?:pcs?|pieces?|units?|items?|copies|tickets?|seats?|nights?|packs?|boxes|pairs?|قطع|قطعه|حبه|حبات|تذاكر|ليال|ليالي)(?=$|[^\p{L}])/u;
const COUNT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const MORE_WORDS: Readonly<Record<string, number>> = { a: 1, an: 1, single: 1, none: 0, pair: 2, couple: 2, double: 2, both: 2, triple: 3, dozen: 12, 'a dozen': 12, 'a pair': 2, 'a couple': 2, واحد: 1, واحده: 1, اثنان: 2, اثنين: 2, ثلاثه: 3, ثلاث: 3, اربعه: 4, اربع: 4, خمسه: 5, خمس: 5, سته: 6, ست: 6, سبعه: 7, ثمانيه: 8, تسعه: 9, عشره: 10 };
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

/** How something is paid, and not how much. */
const NOT_AN_AMOUNT = /(^|_)(payment|pay|charge|billing|checkout)_(method|token|intent|type|source|provider|gateway|status|session|link|channel|option|mode|profile|nonce|terms|details|data)(_(id|ids|token|type|types|data|nonce|secret))?$/;
/** Payments of one purchase that follow each other: what is paid first, and what is paid after it. */
const FIRST = /^((pay|payment|amount|charge|due)(due)?(now|today|upfront)|(first|initial|down|advance|upfront)(payment|instal?lment|amount)|due(now|today))$/;
const LATER = /^((pay|payment|amount|charge|due|balance)(due)?(later|on(arrival|delivery|completion))|(second|third|fourth|next|final|last|remaining|later)(payment|instal?lment|amount|balance|due)|(balance|remaining|remainder|rest)(due|payable|amount)?)$/;
/** Words of time beside a sum that is no price for one of them: it is paid each time. */
const EVERY_TIME = /(^|_)(monthly|weekly|daily|yearly|annual|annually|quarterly|biweekly|fortnightly|recurring|recurrence|subscriptions?|subscribe|rrule|cadence|autopay|renew)(_|$)/;
const SAYS_AGAIN = /\b(month|week|dai|year|quarter|annual|fortnight)ly\b|\bannual\b|\brecurr\w*|\bsubscri(be|ption)\b|\bauto[\s_-]?(renew\w*|pay)\b|\brenew(s|al|ed)?\b|\b(per|each|every)\s(\d+\s)?(day|week|month|quarter|year)s?\b|\/\s?(mo|month|week|yr|year)\b|\bfreq=|شهري|سنوي|اسبوعي|اشتراك|كل (شهر|سنه|اسبوع)/;
/** The same in words that people wrote, where `Weekly planner` is a thing to buy. */
const SURELY_AGAIN = /\brecurr\w*|\bsubscription\b|\bauto[\s_-]?(renew\w*|pay)\b|\brenews?\b|\b(per|each|every)\s(\d+\s)?(week|month|quarter|year)s?\b|\bfreq=|اشتراك|كل (شهر|سنه|اسبوع)/;
const DENIED = /\b(no|not|non|never|without|cancel\w*)\b/;
/** `12 months` in one of these says for how long it is paid. */
const TERM = /(^|_)(duration|term|period|length|commitment|contract|stay)(_|$)/;
/** Sums in hundreds or thousands. */
const IN_THOUSANDS = /(^|_)(hundreds?|thousands?|millions?)(_|$)/;
const A_THOUSAND = /^(in )?(hundreds?|thousands?|millions?|k|lakhs?|crores?|مئه|مئات|الف|الاف|مليون)$/;
const MONEY_NAME = /(^|_)(unit|units|money|denomination|coin|in)$/;
/** Two dates between which a price of one night is paid several times. */
const BEGINS = /(^|_)(check_?in|start|starts|from|arrival|arrive|pickup|pick_up|begin|begins)(_|$)/;
const ENDS = /(^|_)(check_?out|end|ends|to|until|till|departure|depart|dropoff|drop_off|return)(_|$)/;
/** Names of places, where three letters are an airport and no currency. */
const PLACE = /(^|_)(from|to|origin|destination|airport|city|country|region|state|language|lang|locale)(_|$)/;

const AGAIN = /(interval|frequency|recurring|recurrence|recurs|billing(cycle|period)|autorenew(al)?|renewal|renews|repeats?|subscription|subscribe)$/;
const NOT_AGAIN = /^(|no|none|never|false|off|0|once|one[\s_-]?(time|off)|single)$/i;
const PER_TIME = /^(per|period|cycle|term|every)$/;
const A_TIME = /\b(day|daily|week|weekly|month|monthly|quarter|quarterly|year|yearly|annual|annually)s?\b/i;

const NOT_PLAIN = 'Majarra cannot read the price as a plain number.';
const PAID_AGAIN = 'This is paid again and again, so Majarra cannot tell the whole sum.';
const FEES_UNKNOWN = 'Something is added to this price, and Majarra cannot tell how much.';
const NO_SUM = 'The amounts of this purchase do not add up.';
const MORE_LATER = 'This is a first payment, and Majarra cannot tell how much follows.';
const ONE_OR_ALL = 'Majarra cannot tell whether the amount is for one or for all of them.';
const FOR_ONE = 'This is the price of one night, kilo or month, and Majarra cannot tell how many are paid.';
const WHAT_NUMBER = 'This has a number that Majarra does not know, so it cannot tell the whole sum.';
const NO_PRICE_FOR_ALL = 'Something in this purchase has no price, so Majarra cannot tell the whole sum.';

type Kind = 'whole' | 'part' | 'without' | 'fee' | 'each' | 'said' | 'fee_rate' | 'skip' | null;

/** What a field says about the price, by its name without the words for small money and the currency. */
function kindOf(words: readonly string[], key: string): Kind {
  if (NO_PRICE.test(words.join('_')) || NOT_AN_AMOUNT.test(words.join('_'))) return 'skip';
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

/** A count as it is written: `3`, `"x3"`, `"three"`, `"2 pcs"`. Null: it says no number that can be read. */
function countOf(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return 1;
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.abs(raw) : null;
  if (Array.isArray(raw)) return raw.map(countOf).reduce<number | null>((a, b) => (a === null || b === null ? null : a + b), 0);
  if (typeof raw === 'object') {
    const inside = Object.values(raw).filter((v) => typeof v === 'number' || typeof v === 'object' || (typeof v === 'string' && /\p{N}/u.test(v)));
    return inside.length === 1 ? countOf(inside[0]) : null;
  }
  if (typeof raw !== 'string') return null;
  const said = plainSum(raw).trim();
  const word = COUNT_WORDS.indexOf(said);
  if (word >= 0) return word;
  if (Object.hasOwn(MORE_WORDS, said)) return MORE_WORDS[said] ?? null;
  // `5 dozen` is a number of something else than one.
  if (/\d.*(?:dozen|hundred|thousand|million|gross|score|\bk\b|دزين|مئ|مائ|الف|مليون)/u.test(said)) return null;
  const number = /^(?:[x\u00d7*]\s?)?(\d[\d.,]*)(?:\s?[x\u00d7]|\s?\p{L}+)?$/u.exec(said)?.[1];
  return number === undefined ? null : readNumber(number);
}

/** `items` can hold the things themselves, and `rooms` a list or a record of them. */
function holdsThings(name: string, raw: unknown): boolean {
  if (typeof raw === 'string') return /^((order|cart|line)_)?(items|products)$/.test(name) && !/\p{N}/u.test(raw) && countOf(raw) === null;
  if (typeof raw !== 'object' || raw === null) return false;
  return Array.isArray(raw) ? !/(quantit(y|ies)|qtys?|counts?)$/.test(name) : countOf(raw) === null;
}

/** The count that words name beside other things: `Lamp x3`, `qty: 2`. 1 when they name none. */
function countIn(words: string, things: boolean): number {
  const said = plainSum(words.slice(0, 2_000)).trim();
  const times = TIMES.exec(said);
  const found = times?.slice(1).find((n) => n !== undefined) ?? (things ? (A_NUMBER_OF.exec(said)?.[1] ?? /^(\d{1,4})\s\p{L}/u.exec(said)?.[1] ?? /\S\s?\((\d{1,3})\)$/.exec(said)?.[1]) : undefined);
  if (found !== undefined) return Number(found);
  const word = things ? (countOf(/^(?:a )?\p{L}+(?=\s)/u.exec(said)?.[0] ?? '') ?? 1) : 1;
  return Math.max(1, word);
}

/** The number of a day; null when it is none. */
function dayOf(raw: string): number | null {
  const named = /(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3})[a-z]*,? (\d{4})/i.exec(raw);
  const monthNamed = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(named?.[2]?.toLowerCase() ?? '?') / 3;
  if (named !== null && Number.isInteger(monthNamed) && monthNamed >= 0) return Date.UTC(Number(named[3]), monthNamed, Number(named[1])) / 86_400_000;
  const said = /^\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(raw) ?? null;
  const other = said === null ? /^\s*(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(raw) : null;
  const [year, month, day] = said ? [said[1], said[2], said[3]] : [other?.[3], other?.[2], other?.[1]];
  const at = Date.UTC(Number(year), Number(month) - 1, Number(day)) / 86_400_000;
  return Number.isFinite(at) ? at : null;
}

/** JSON that stands in a string is read as what it holds. */
export function unpacked(value: unknown, depth = 0): unknown {
  if (depth > 2 * DEPTH_MAX) return value;
  if (typeof value === 'string' && /^\s*["[{]/.test(value)) {
    try {
      const inner: unknown = JSON.parse(value);
      return typeof inner === 'number' ? value : unpacked(inner, depth + 1);
    } catch {
      return value;
    }
  }
  if (Array.isArray(value)) return value.map((v) => unpacked(v, depth + 1));
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unpacked(v, depth + 1)])) : value;
}

interface Cost {
  /** Null when it names nothing but fees, or no amount at all. */
  readonly sum: number | null;
  /** Fees that belong to what stands around it. */
  readonly fees: number;
  readonly tips: number;
  /** How many things it names with no price of their own: a price outside is for each of them. */
  readonly loose: number;
  /** The same for things that have a price here. */
  readonly priced: number;
  /** Every price in it says for how many it is, or stands in a list of things. */
  readonly whole: boolean;
  /** Why the sum may be wrong, unless a total around it says what is paid. */
  readonly doubt?: string;
}
const NOTHING: Cost = { sum: null, fees: 0, tips: 0, loose: 1, priced: 0, whole: true };
const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;
const most = (all: readonly number[]): number => Math.max(0, ...all);
const together = (all: readonly number[]): number => all.reduce((a, b) => a + b, 0);

/** Every sum that a call names, and whether one of them is what is paid in all. */
function sumsIn(value: unknown, depth = 0): { readonly sums: readonly number[]; readonly inAll: boolean } {
  if (typeof value !== 'object' || value === null || depth > DEPTH_MAX) return { sums: [], inAll: false };
  const found = Object.entries(value).map(([name, raw]) => {
    if (typeof raw === 'object') return sumsIn(raw, depth + 1);
    const key = nameOf(toolWords(name));
    const kind = Array.isArray(value) ? null : kindOf(toolWords(name), key);
    const n = kind === null || kind === 'skip' || kind === 'fee_rate' ? null : (numberOf(raw, ONLY_MONEY.test(key))?.n ?? null);
    return { sums: n === null ? [] : [n, n / 100], inAll: n !== null && (kind === 'whole' || kind === 'said' || kind === 'part') };
  });
  return { sums: found.flatMap(({ sums }) => sums), inAll: found.some(({ inAll }) => inAll) };
}

export function spendAmount(asked: unknown): Spend | null {
  const input = unpacked(asked);
  if (typeof input !== 'object' || input === null) return null;
  const { sums: named, inAll: paidInAll } = sumsIn(input);
  /** Money that is named in words, and may be the one of the call. */
  const inWords: (readonly string[])[] = [];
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
    const { sum, fees, doubt } = read(value, depth, listed);
    // A fee has a name and a price; what else it holds is a fee by its own name.
    if (doubt === ONE_OR_ALL) unsure = doubt;
    const named = (sum ?? 0) + fees;
    if (listed && named > 0) return named;
    const others = Object.entries(value).map(([name, raw]) => {
      const words = toolWords(name);
      return typeof raw === 'object' || HOW_MANY.test(words.join('_')) || kindOf(words, nameOf(words)) !== null ? 0 : (amountOf(raw, words.join(''), false) ?? 0);
    });
    return named + together(others);
  };

  const list = (value: readonly unknown[], depth: number): Cost => {
    const all = value.map((v): Cost => (typeof v === 'object' && v !== null ? read(v, depth + 1, true) : { ...NOTHING, loose: typeof v === 'string' ? countIn(v, true) : 1 }));
    const sums = all.map(({ sum }) => sum).filter((n) => n !== null);
    const bare = all.filter(({ sum }) => sum === null);
    // One that has no price next to ones that have: it is not known what it costs.
    const doubt = sums.length > 0 && bare.length > 0 ? NO_PRICE_FOR_ALL : all.find((c) => c.doubt !== undefined)?.doubt;
    return {
      sum: sums.length === 0 ? null : together(sums),
      fees: together(all.map((c) => c.fees)),
      tips: together(all.map((c) => c.tips)),
      loose: Math.max(1, together(bare.map((c) => c.loose))),
      priced: together(all.map((c) => c.priced)),
      whole: all.every((c) => c.whole),
      ...((doubt ?? (bare.length > 1 ? ONE_OR_ALL : undefined)) !== undefined && { doubt: doubt ?? ONE_OR_ALL }),
    };
  };

  /** What a short text says about how often it is paid, or in which money. */
  const saidIn = (name: string, raw: string): void => {
    if (raw.length > 200 || (NO_MATTER.test(name) && !FREE_WORDS.test(name))) return;
    const words = plainSum(raw).trim();
    if (!DENIED.test(words) && (FREE_WORDS.test(name) ? SURELY_AGAIN : SAYS_AGAIN).test(words)) unsure = PAID_AGAIN;
    if (FREE_WORDS.test(name) || PLACE.test(name)) return;
    if (A_THOUSAND.test(words)) unsure = NOT_PLAIN;
    if (raw.length <= 12 && !/\p{N}/u.test(raw)) for (const [code] of currenciesIn(raw.trim().length === 3 && MONEY_NAME.test(name) ? raw.toUpperCase() : raw)) if (code !== undefined) currencies.add(code);
  };

  const read = (value: unknown, depth: number, listed = false): Cost => {
    if (typeof value !== 'object' || value === null) return NOTHING;
    if (depth > DEPTH_MAX) {
      unsure = 'The price is nested too deep to be read.';
      return NOTHING;
    }
    if (Array.isArray(value)) return list(value, depth);
    const whole: { readonly n: number; readonly end: boolean }[] = [];
    const part: number[] = [];
    const said: number[] = [];
    const each: number[] = [];
    const first: number[] = [];
    const later: { readonly n: number; readonly whole: boolean }[] = [];
    let partly = false;
    let begins: number | null = null;
    let ends: number | null = null;
    /** Of the things in this record, by a count of its own; then of the ones with no price inside it. */
    let many = 1;
    let loose = 1;
    let priced = 0;
    let counted = false;
    let tally = true;
    let fees = 0;
    /** Paid for each of them, and the fees of what is inside. */
    let feesEach = 0;
    let tips = 0;
    let lines: number | null = null;
    let linesWhole = true;
    let total = false;
    let ofItems = false;
    let ofOne = false;
    let feesToCome = false;
    let off = 0;
    let doubt: string | undefined;
    /** What a price is for one of, and the names of the counts. */
    const perOne: string[] = [];
    const counts: string[] = [];
    const beside = Object.keys(value).map((name) => toolWords(name).join('_'));
    const twin = numberedTwin(Object.entries(value).flatMap(([name, raw]) => (numberOf(raw, true) !== null && !['skip', null].includes(kindOf(toolWords(name), nameOf(toolWords(name)))) ? [name] : [])));
    if (twin !== undefined) unsure = unknownField(twin);
    let days = 0;
    // The price at which something is bought, and not how much of it.
    const atPrice = beside.some((name) => /(?:^|_)(?:limit|stop|strike|ask|spot|entry|trigger)_price$/.test(name));

    for (const [name, raw] of Object.entries(value)) {
      const words = toolWords(name);
      const full = words.join('');
      const spelled = words.join('_');
      if (/(currency|ccy)/.test(full) || words.includes('curr') || /^iso(4217|code)?$/.test(full)) {
        if (raw === null || raw === '') continue;
        const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
        if (CURRENCIES.has(code)) currencies.add(code);
        else unsure = 'Majarra cannot read which currency this is in.';
        continue;
      }
      const again = raw !== null && raw !== undefined && !(typeof raw === 'object' && Object.keys(raw).length === 0) && !NOT_AGAIN.test(typeof raw === 'object' ? 'x' : String(raw).trim());
      if (again && (AGAIN.test(full) || (PER_TIME.test(full) && A_TIME.test(String(raw))))) unsure = PAID_AGAIN;
      if (again && EVERY_TIME.test(spelled) && !NO_MATTER.test(spelled) && !OTHER_LISTS.test(spelled) && !(PER_ONE.test(spelled) && EACH.test(full))) unsure = PAID_AGAIN;
      if (again && IN_THOUSANDS.test(spelled)) unsure = NOT_PLAIN;
      if (typeof raw === 'string') saidIn(spelled, raw);
      const key = nameOf(words);
      const numeric = typeof raw === 'number' || (typeof raw === 'string' && /^\s*\p{N}+([.,]\p{N}+)?\s*$/u.test(raw));
      const oneOfThem = numeric && (FIRST.test(key) || LATER.test(key));
      if (!oneOfThem && (HOW_MANY.test(spelled) || HOW_LONG.test(spelled) || WHO.test(spelled)) && !holdsThings(spelled, raw)) {
        const n = countOf(raw);
        counted = true;
        counts.push(spelled);
        if (n === null) doubt ??= ONE_OR_ALL;
        else if (n > 1) {
          if (LIMIT.test(spelled) || WHO.test(spelled) || Array.isArray(raw)) doubt ??= ONE_OR_ALL;
          many *= n;
          tally &&= TALLY.test(spelled);
        }
        continue;
      }
      const kind = kindOf(words, key);
      const sum = kind !== null && kind !== 'skip' && (typeof raw === 'object' ? raw !== null : numberOf(raw, ONLY_MONEY.test(key)) !== null && (kind !== 'fee' || !/\p{L}{4}.*\s/u.test(String(raw)) || pricesIn(String(raw)).length > 0));
      if (!sum && !oneOfThem && !(OFF.test(spelled) && numeric) && !(typeof raw === 'object' && FEES.test(key))) {
        const says = fieldSays(raw, { spelled, fee: kind === 'fee', paidInAll, sums: named, beside });
        if (says === 'unknown') unsure ??= unknownField(name);
        else if (says === 'count') doubt ??= ONE_OR_ALL;
        if (typeof raw === 'string' && FREE_WORDS.test(spelled)) inWords.push(...pricesIn(raw).flatMap(({ marks }) => marks));
      }
      if (sum && typeof raw !== 'object' && !oneOfThem && /(?:^|_)(?:every|repeat\w*|recur\w*|auto\w*|cron|until|standing|refill)(?:_|$)/.test(spelled)) unsure ??= unknownField(name);
      const add = (n: number): void => {
        if (FIRST.test(key)) {
          first.push(n);
          partly ||= !/(now|today)$/.test(key);
        } else if (LATER.test(key)) later.push({ n, whole: kind === 'whole' });
        else if (kind === 'whole') whole.push({ n, end: IN_THE_END.test(key) || WITH_FEES.test(key) });
        else if (kind === 'part' || kind === 'without') part.push(n);
        else if (kind === 'fee') {
          if (OF_ONE.test(spelled)) feesEach += n;
          else fees += n;
          if (TIP.test(key.replace(MONEY_WORD, ''))) tips += n;
        } else if (kind === 'each') {
          each.push(n);
          const per = PER_ONE.exec(spelled);
          if (per !== null && !ONE_THING.test(per[1] ?? '')) perOne.push(per[1] ?? per[2] ?? '');
          if (OF_ONE.test(spelled)) ofOne = true;
        } else said.push(n);
      };
      if (typeof raw === 'string' && /\d/.test(raw) && (dayOf(raw) !== null || isDay(raw))) {
        if (BEGINS.test(spelled)) begins ??= dayOf(raw);
        else if (ENDS.test(spelled)) ends ??= dayOf(raw);
        if (BEGINS.test(spelled) || ENDS.test(spelled)) days += dayOf(raw) === null ? 1 : 0;
      }
      if (typeof raw === 'object' && raw !== null) {
        if (FEES.test(key)) {
          fees += feesOf(raw, depth + 1);
          continue;
        }
        const numbers = Array.isArray(raw) && raw.length > 0 && kind !== null && kind !== 'skip' && raw.every((v) => typeof v !== 'object') ? raw.map((v) => amountOf(v, full, false) ?? 0) : null;
        const inner: Cost = numbers === null ? read(raw, depth + 1) : { ...NOTHING, sum: together(numbers) };
        const about = ABOUT.test(spelled) || kind === 'fee' || (Array.isArray(raw) && OTHER_LISTS.test(spelled));
        if (inner.sum === null) {
          fees += inner.fees;
          tips += inner.tips;
          if (Array.isArray(raw) && OTHER_LISTS.test(spelled)) continue;
          if (inner.doubt !== undefined && !(about && inner.loose === 1)) doubt ??= inner.doubt;
          loose *= inner.loose;
          continue;
        }
        fees += inner.fees;
        tips += inner.tips;
        if (inner.doubt !== undefined) doubt ??= inner.doubt;
        if (inner.loose > 1) doubt ??= NO_PRICE_FOR_ALL;
        // `amount: {value: 5}` is the amount; a list of lines is what it is made of.
        if (kind === 'fee' || (kind !== null && kind !== 'skip' && kind !== 'fee_rate' && (numbers !== null || !Array.isArray(raw)))) add(inner.sum);
        else {
          lines = (lines ?? 0) + inner.sum;
          priced += inner.priced;
          linesWhole &&= inner.whole;
        }
        continue;
      }
      if (typeof raw === 'string' && !numeric) {
        const n = countIn(raw, THINGS.test(spelled));
        // The start of a list that could not be unpacked.
        if (/^\s*[[{]/.test(raw) && /\p{N}/u.test(raw) && !FREE_WORDS.test(spelled)) doubt ??= NO_PRICE_FOR_ALL;
        if (n > 1) {
          loose *= n;
          doubt ??= ONE_OR_ALL;
        }
      }
      if (/^(number|num)$/.test(spelled) && numeric && Number(plainSum(String(raw))) > 1) doubt ??= WHAT_NUMBER;
      if (OFF.test(spelled) && numeric) off += Math.abs(Number(raw)) || 0;
      if (typeof raw === 'string' && TERM.test(spelled) && !NO_MATTER.test(spelled) && /(?<!\d)([2-9]|\d{2,})\s?(days?|nights?|weeks?|months?|years?)\b/i.test(raw)) doubt ??= FOR_ONE;
      if (/(^|_)(ids?|skus?|codes?|products?|items?)$/.test(spelled) && typeof raw === 'string' && /^\s*[\w-]+(\s*[,;|]\s*[\w-]+)+\s*$/.test(raw)) doubt ??= ONE_OR_ALL;
      if (kind === 'skip') continue;
      if (words.length === 0) {
        if (numberOf(raw, false) !== null) unsure = 'A part of this purchase has a name that Majarra cannot read.';
        continue;
      }
      if (kind === null && oneOfThem) {
        add(amountOf(raw, full, true) ?? 0);
        continue;
      }
      if (kind === null) {
        if (numeric && Number(plainSum(String(raw))) !== 0 && Number(plainSum(String(raw))) !== 1 && !NO_MATTER.test(spelled)) doubt ??= WHAT_NUMBER;
        else if (typeof raw === 'string' && !FREE_WORDS.test(spelled) && !NO_MATTER.test(spelled) && raw.length <= 200 && pricesIn(raw).some(({ marks }) => marks.length > 0)) doubt ??= WHAT_NUMBER;
        continue;
      }
      const n = amountOf(raw, full, ONLY_MONEY.test(key));
      if (n === null) continue;
      if (/total/.test(full)) total = true;
      if (/^(item|unit|product|ticket)s?total/.test(key)) ofItems = true;
      if (kind === 'fee_rate') {
        if (n > 0) feesToCome = true;
        continue;
      }
      if (kind === 'without') feesToCome = true;
      for (const word of words) if (word.length === 3 && words.length > 1 && CURRENCIES.has(word.toUpperCase())) currencies.add(word.toUpperCase());
      add(n);
    }

    // What is due after a first payment comes on top of it; alone it is what is due.
    const due = together(later.map(({ n }) => n));
    const besides = together([...said, ...each]);
    if (first.length === 0 && due > 0 && besides > 0 && !near(besides, due) && !whole.some(({ n }) => n + 0.005 >= besides + due)) unsure ??= WHAT_NUMBER;
    if (first.length > 0) said.push(together(first) + due);
    else {
      whole.push(...later.filter((one) => one.whole).map(({ n }) => ({ n, end: true })));
      said.push(...later.filter((one) => !one.whole).map(({ n }) => n));
    }
    if (partly && later.length === 0) doubt ??= MORE_LATER;
    const things = many * loose;
    fees += feesEach * things;
    // A price of a night needs the number of nights, and not of something else.
    const forOne = perOne.some((one) => !counts.some((name) => (COUNTED_BY[one] ?? new RegExp(`(^|_)${one}`)).test(name)));
    if (forOne) doubt = FOR_ONE;
    // A price beside the days of a stay may be for each night of it.
    if (atPrice && counts.length === 0) doubt ??= ONE_OR_ALL;
    if ((days > 1 || (begins !== null && ends !== null && ends - begins > 1)) && !counts.some((name) => HOW_LONG.test(name) || /nights$/.test(name))) doubt ??= FOR_ONE;
    if (whole.length + part.length + said.length + each.length === 0 && lines === null) return { ...NOTHING, fees, tips, loose: things, ...(doubt !== undefined && { doubt }) };
    if (whole.length === 0 && feesToCome && fees === 0) unsure ??= FEES_UNKNOWN;
    // Several prices, and none of them is the whole: all of them may be paid.
    const prices = [...new Set(each.filter((n) => n > 0))];
    // A count beside a list of things may say no more than how long the list is.
    const lists = lines !== null && prices.length === 0 && many > 1 && many === priced;
    const inside = lines === null ? 0 : lines * things;
    const itemised = each.length > 0 || lines !== null;
    const bought = together(prices) * things + inside;
    // The parts are all there when each price says for how many it is.
    const complete = linesWhole && (each.length === 0 || counted || loose > 1 || (listed && !ofOne));

    /** What it comes to, when the things in it cost this much. */
    const reckon = (cost: number): { readonly sum: number; readonly doubt?: string; readonly wrong?: true } => {
      const most_ = Math.max(cost, most(part));
      // An order total that its parts and its fees make up has the fees in it.
      const madeOf = (n: number, i: number): 'all' | 'some' | null => {
        const others = most(part.filter((_, at) => at !== i));
        if (!near(n, most_)) return null;
        if (others > 0 && near(n, others + fees)) return 'all';
        return cost > 0 && near(n, cost + fees) ? (complete || fees === 0 ? 'all' : 'some') : null;
      };
      const made = part.map(madeOf);
      const all = made.includes('all') ? most_ : most_ + fees;
      const parts = made.includes('some') && !made.includes('all') ? NO_SUM : undefined;

      if (whole.length > 0) {
        const top = whole.reduce((a, b) => (b.n > a.n ? b : a));
        // What was taken off is exactly what the total is short of.
        if (off > 0 && near(top.n, all - off) && most(said) <= top.n) return { sum: top.n };
        const paid = near(top.n, all) || top.end ? top.n : top.n + tips;
        return { sum: Math.max(paid, all, most(said)), ...(all > top.n + 0.005 && { wrong: true as const }) };
      }
      if (prices.length > 1) doubt ??= 'This names several prices, and Majarra cannot tell which are paid.';
      const settled = part.length > 0 && !ofItems && !parts && cost <= most(part) + 0.005;
      const open = parts ?? (settled && doubt !== FOR_ONE ? undefined : (doubt ?? (inside > 0 && loose > 1 ? ONE_OR_ALL : ofItems && things > 1 && !near(cost, most(part)) ? ONE_OR_ALL : undefined)));
      if (said.length === 0) return { sum: all, ...(open !== undefined && { doubt: open }) };
      const amount = most(said);
      if ((itemised || part.length > 0) && near(amount, all)) {
        const sure = complete || fees === 0 || part.length > 0;
        return sure ? { sum: amount, ...(open !== undefined && { doubt: open }) } : { sum: amount + fees, doubt: NO_SUM };
      }
      if (off > 0 && complete && near(amount, all - off)) return { sum: amount, ...(open !== undefined && { doubt: open }) };
      // An amount next to a number of things may be the price of one.
      const one = each.length === 0 && lines === null && things > 1 && !total;
      return { sum: Math.max(amount * (one ? things : 1) + fees, all), ...(one ? { doubt: ONE_OR_ALL } : open !== undefined && { doubt: open }), ...(most_ > amount + 0.005 && { wrong: true as const }) };
    };

    const full = reckon(bought);
    const plain = lists ? reckon(lines ?? 0) : null;
    // The total agrees with the list as it stands, so the count is only how long it is.
    const agrees = plain !== null && plain.wrong !== true && near(plain.sum, (lines ?? 0) + fees) && (whole.length > 0 || said.length > 0 || part.length > 0 || tally);
    const found = agrees ? plain : full;
    if (found.wrong === true) unsure = NO_SUM;
    const why = found.doubt ?? (plain !== null && !agrees ? ONE_OR_ALL : undefined);
    return { sum: found.sum, fees: 0, tips: 0, loose: 1, priced: prices.length > 0 || lines === null ? things : Math.max(1, priced * many), whole: complete || whole.length > 0, ...(why !== undefined && { doubt: why }) };
  };

  const cost = read(input, 0);
  if (cost.sum === null && cost.fees === 0) return null;
  // Sums of small money are whole.
  const amount = Math.round(((cost.sum ?? 0) + (cost.sum === null ? cost.fees : 0)) * 1000) / 1000;
  unsure ??= cost.doubt ?? (cost.sum === null && cost.loose > 1 ? ONE_OR_ALL : undefined);
  if (inWords.length > 0 && !inWords.every((means) => means.some((code) => currencies.has(code)))) for (const [code] of inWords) if (code !== undefined) currencies.add(code);
  const [currency = null] = currencies;
  if (currencies.size > 1) unsure = 'This names more than one currency.';
  if (small && currency !== null && smallDigits(currency) !== 2) unsure = NOT_PLAIN;
  return { amount, currency, ...(unsure !== undefined && { unsure }) };
}
