import type { ButtonInfo } from '../browser/field-guard.js';
import { pageSays, type PageSays } from './page-total.js';
import { labelSays, sameSum, type Sum } from './said-sum.js';
import { spendAmount, unpacked } from './spend-amount.js';
import { isRecord, norm } from './step-commands.js';

/**
 * The one purchase the person said yes to although God mode's cap would have kept it. It opens the
 * pay step of that purchase and no other: the page has to be the seller's, and a payment tool has
 * to name the same sum, currency and seller.
 */
export interface ApprovedPurchase extends Sum {
  /** The web address of the shop, or the name the bot gave it. The person saw it. */
  readonly seller: string;
}

const DOMAIN = /^(?:https?:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d+)?(?:[/?#]|$)/i;
const siteOf = (said: string): string | null => DOMAIN.exec(said.trim())?.[1]?.toLowerCase().replace(/^www\./, '') ?? null;
const nameOf = (said: string): string => said.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** `said` is the seller, or a part of its site. */
function isSeller(seller: string, said: string): boolean {
  const site = siteOf(seller);
  const other = siteOf(said);
  // A web address is only ever the same address, and not a name that is spelled like it.
  if (site !== null || other !== null) return site !== null && other !== null && (other === site || other.endsWith(`.${site}`));
  return nameOf(seller) !== '' && nameOf(seller) === nameOf(said);
}

/** Whether a page, by the address the browser gave and not the page itself, is the seller's. */
export function isSellersPage({ seller }: Pick<ApprovedPurchase, 'seller'>, page: string | undefined): boolean {
  const site = siteOf(seller);
  return page !== undefined && site !== null && /^https?:\/\//i.test(page) && isSeller(site, page);
}

/**
 * What pressing a pay button would pay, held against a purchase: no more than it (`fits`), words
 * that Majarra does not know all of (`other`), or what its page has against it.
 */
export type Pressing = PageSays | { readonly says: 'other' };

export function pressing(button: Pick<ButtonInfo, 'label' | 'totals' | 'others' | 'unread'>, sum: Sum): Pressing {
  const said = labelSays(button.label, sum);
  // A sum with no currency on it may be in other money, so the page has to say it as well.
  return said === 'other' ? { says: 'other' } : pageSays(button, sum, said === 'this');
}

/** What a field of a payment says, by its name. A name that is not here says nothing that can be trusted. */
const PAID_TO = /^((pay|paid|send|transfer)?to|(merchant|seller|vendor|payee|recipient|beneficiary|supplier|creditor|shop|store)(name|url|site|website|domain)?|website|site|domain|url|(checkout|payment|product|order)url)$/;
const TOTAL = /^((grand|final|overall)?total|total(amount|price|cost|due|payable)|(amount|balance)(due|payable|total))(cents|minor|halalas|pence)?$/;
const ON_TOP = /^((sales)?tax|taxes|vat|fees?|servicefee|shipping|delivery|gratuity|tip|surcharge)(amount|cost|fee)?(cents|minor|halalas|pence)?$/;
const PLAIN = /^((payment|purchase|order|charge|due)?amount|sum|value)(cents|minor|halalas|pence)?$/;
const EACH = /^((unit|item)?(price|cost|amount)|(sub|order|cart|item|line)total)(cents|minor|halalas|pence)?$/;
const IN_CENTS = /(cents|minor|halalas|pence)$/;
/** Taken off: `spendAmount` holds it against the total. */
const OFF = /^(discount|coupon|promo|voucher)(amount|value)?$/;
const CURRENCY = /^currency(code)?$/;
const HOW_MANY = /^(quantity|qty|seats|nights|tickets|copies|licen[cs]es)$/;
/** Free words: they go along, and never say who is paid. */
const WORDS = /^(description|notes?|memo|comments?|message|reason|reference|idempotencykey)$/;
/** How it is paid, and not by whom or how much. */
const BY = /^payment(method|type)$/;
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
        if (isRecord(v)) return known(v, thing, depth + 1);
        return isNumber(v) && (thing || sameSum(Number(v) / (IN_CENTS.test(key) ? 100 : 1), sum));
      }
      if (OFF.test(key)) return isNumber(v);
      if (ON_TOP.test(key) || EACH.test(key)) return isRecord(v) ? known(v, true, depth + 1) : isNumber(v);
      if (CURRENCY.test(key)) return typeof v === 'string' && /^\s*[a-z]{3}\s*$/i.test(v);
      if (HOW_MANY.test(key)) return isNumber(v);
      if (WORDS.test(key) || (thing && OF_A_THING.test(key))) return typeof v === 'string';
      if (BY.test(key)) return typeof v === 'string';
      if (YES.test(key)) return v === true;
      if (THINGS.test(key)) return (Array.isArray(v) ? v : [v]).every((one) => typeof one === 'string' || known(one, true, depth + 1));
      return PART.test(key) && known(v, false, depth + 1);
    });
  };
  return known(input, false, 0) ? named : null;
}

/** A name or an address of somebody who is paid, written one way. */
export const payeeOf = (said: string): string => siteOf(said) ?? nameOf(said);

/** Surely two sellers: two addresses with no part in common, or two names of which none is in the other. A name and an address can be of one. */
export function otherPayee(a: string, b: string): boolean {
  if (a.includes('.') !== b.includes('.')) return false;
  return a.includes('.') ? a !== b && !a.endsWith(`.${b}`) && !b.endsWith(`.${a}`) : !a.includes(b) && !b.includes(a);
}

/** Who a call says is paid, as far as its fields are named for it, each written one way. */
export function payeesOf(input: unknown): readonly string[] {
  const named = new Set<string>();
  const walk = (value: unknown, payee: boolean, depth: number): void => {
    if (depth > DEPTH_MAX) return;
    if (typeof value === 'string' && payee && value.trim() !== '') named.add(payeeOf(value));
    else if (Array.isArray(value)) for (const one of value) walk(one, payee, depth + 1);
    else if (isRecord(value)) for (const [name, one] of Object.entries(value)) walk(one, PAID_TO.test(norm(name)) || (payee && /^(name|url|website|domain|id)$/.test(norm(name))), depth + 1);
  };
  walk(unpacked(input), false, 0);
  named.delete('');
  return [...named].sort();
}

/** A payment tool of a connected app. One that names nobody pays the app itself. What it pays in all, fees too, is the approved sum. */
export function opensTool(approved: ApprovedPurchase, server: string, input: unknown, cap: string): boolean {
  const spend = spendAmount(input);
  if (spend === null || spend.unsure !== undefined || !sameSum(spend.amount, approved.amount) || (spend.currency ?? cap) !== approved.currency) return false;
  const to = paidTo(unpacked(input), approved.amount);
  return to !== null && (to.length > 0 ? to : [server.replace(/^majarra\//, '')]).every((said) => isSeller(approved.seller, said));
}
