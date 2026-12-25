import { spendAmount } from './spend-amount.js';
import { isRecord, norm } from './step-commands.js';

/**
 * The one purchase the person said yes to although God mode's cap would have kept it. It opens the
 * pay step of that purchase and no other: the page has to be the seller's, and a payment tool has
 * to name the same sum, currency and seller.
 */
export interface ApprovedPurchase {
  readonly amount: number;
  /** Three letters, as in `SAR`. */
  readonly currency: string;
  /** The web address of the shop, or the name the bot gave it. The person saw it. */
  readonly seller: string;
}

const DOMAIN = /^(?:https?:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d+)?(?:[/?#]|$)/i;
const siteOf = (said: string): string | null => DOMAIN.exec(said.trim())?.[1]?.toLowerCase().replace(/^www\./, '') ?? null;
const nameOf = (said: string): string => said.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const sameSum = (a: number, b: number): boolean => Math.round(a * 100) === Math.round(b * 100);

/** `said` is the seller, or a part of its site. */
function isSeller(seller: string, said: string): boolean {
  const site = siteOf(seller);
  const other = siteOf(said);
  // A web address is only ever the same address, and not a name that is spelled like it.
  if (site !== null || other !== null) return site !== null && other !== null && (other === site || other.endsWith(`.${site}`));
  return nameOf(seller) !== '' && nameOf(seller) === nameOf(said);
}

const PRICE = /(\p{Sc}|\b[A-Z]{3})\s?(\d[\d.,]*)|(\d[\d.,]*)\s?(\p{Sc}|[A-Z]{3}\b)/gu;
const SIGNS: Readonly<Record<string, RegExp>> = { $: /^(USD|CAD|AUD|NZD|SGD|HKD|MXN)$/, '€': /^EUR$/, '£': /^GBP$/, '¥': /^(JPY|CNY)$/, '₹': /^INR$/ };

/** Every price in the words of the button is the approved one. */
function pricesFit(label: string, { amount, currency }: ApprovedPurchase): boolean {
  return [...label.matchAll(PRICE)].every(([, before, first, second, after]) => {
    const mark = before ?? after ?? '';
    const said = spendAmount({ amount: first ?? second });
    return said !== null && said.unsure === undefined && sameSum(said.amount, amount) && (SIGNS[mark]?.test(currency) ?? mark === currency);
  });
}

/** A pay button on the page `page`, an address the browser gave and not the page itself. */
export function opensButton(approved: ApprovedPurchase, page: string | undefined, label: string): boolean {
  const site = siteOf(approved.seller);
  if (page === undefined || site === null || !/^https?:\/\//i.test(page)) return false;
  return isSeller(site, page) && pricesFit(label, approved);
}

/** What a field of a payment says, by its name. A name that is not here says nothing that can be trusted. */
const PAID_TO = /^((pay|paid|send|transfer)?to|(merchant|seller|vendor|payee|recipient|beneficiary|supplier|creditor|shop|store)(name|url|site|website|domain)?|website|site|domain|url|(checkout|payment|product|order)url)$/;
const TOTAL = /^((grand|order|cart|item|line)?total|total(amount|price|cost|due))(cents|minor|halalas|pence)?$/;
const ON_TOP = /^((sales)?tax|taxes|vat|fees?|servicefee|shipping|delivery|gratuity|tip|surcharge)(amount|cost|fee)?(cents|minor|halalas|pence)?$/;
const PLAIN = /^((payment|purchase|order|charge|due)?amount|sum|value)(cents|minor|halalas|pence)?$/;
const EACH = /^((unit|item)?(price|cost|amount)|subtotal)(cents|minor|halalas|pence)?$/;
const IN_CENTS = /(cents|minor|halalas|pence)$/;
const CURRENCY = /^currency(code)?$/;
const HOW_MANY = /^(quantity|qty|seats|nights|tickets|copies|licen[cs]es)$/;
/** Free words: they go along, and never say who is paid. */
const WORDS = /^(description|notes?|memo|comments?|message|reason|reference|idempotencykey)$/;
const YES = /^confirm(ed)?$/;
const PART = /^(payment|purchase|order|transaction|checkout|cart|details)$/;
const THINGS = /^((line|order|cart)?items?|products?|lines)$/;
const OF_A_THING = /^(name|title|sku|size|color|colour|variant)$/;
const DEPTH_MAX = 6;

const blank = (value: unknown): boolean => value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
const isNumber = (value: unknown): boolean => typeof value === 'number' || (typeof value === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(value));

/**
 * Who the call says is paid, or null when a part of it could mean somebody else or more than `sum`:
 * only a field that is known to name the payee says so, and every other one has to be known to be
 * harmless.
 */
function paidTo(input: unknown, sum: number): string[] | null {
  const named: string[] = [];
  const seen = { onTop: false, plain: false, total: false };
  const known = (value: unknown, thing: boolean, depth: number): boolean => {
    if (!isRecord(value) || depth > DEPTH_MAX) return false;
    return Object.entries(value).every(([name, v]) => {
      if (blank(v)) return true;
      const key = norm(name);
      if (PAID_TO.test(key)) {
        const said = isRecord(v) && Object.keys(v).length === 1 ? Object.entries(v).find(([inner]) => /^(name|url|website|domain)$/.test(norm(inner)))?.[1] : v;
        return typeof said === 'string' && named.push(said) > 0;
      }
      if (TOTAL.test(key) || PLAIN.test(key)) {
        if (!thing) seen[TOTAL.test(key) ? 'total' : 'plain'] = true;
        if (isRecord(v)) return known(v, thing, depth + 1);
        return isNumber(v) && (thing || sameSum(Number(v) / (IN_CENTS.test(key) ? 100 : 1), sum));
      }
      if (ON_TOP.test(key)) seen.onTop = true;
      if (ON_TOP.test(key) || EACH.test(key)) return isRecord(v) ? known(v, true, depth + 1) : isNumber(v);
      if (CURRENCY.test(key)) return typeof v === 'string' && /^\s*[a-z]{3}\s*$/i.test(v);
      if (HOW_MANY.test(key)) return isNumber(v);
      if (WORDS.test(key) || (thing && OF_A_THING.test(key))) return typeof v === 'string';
      if (YES.test(key)) return v === true;
      if (THINGS.test(key)) return (Array.isArray(v) ? v : [v]).every((one) => typeof one === 'string' || known(one, true, depth + 1));
      return PART.test(key) && known(v, false, depth + 1);
    });
  };
  // An amount with something on top of it is more than the amount.
  return known(input, false, 0) && (!seen.onTop || !seen.plain || seen.total) ? named : null;
}

/** A payment tool of a connected app. One that names nobody pays the app itself. */
export function opensTool(approved: ApprovedPurchase, server: string, input: unknown, cap: string): boolean {
  const spend = spendAmount(input);
  if (spend === null || spend.unsure !== undefined || !sameSum(spend.amount, approved.amount) || (spend.currency ?? cap) !== approved.currency) return false;
  const to = paidTo(input, approved.amount);
  return to !== null && (to.length > 0 ? to : [server.replace(/^majarra\//, '')]).every((said) => isSeller(approved.seller, said));
}
