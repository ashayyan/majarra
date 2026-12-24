import { spendAmount } from './spend-amount.js';
import { isRecord } from './step-commands.js';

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
  if (site !== null && other !== null) return other === site || other.endsWith(`.${site}`);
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

const PAID_TO = /(merchant|seller|vendor|payee|recipient|beneficiary|supplier|creditor|destination|shop|store|^to$)/i;

/** Who the call says is paid: what stands under a field for that, else every site it names. */
function paidTo(input: unknown): string[] {
  const named: string[] = [];
  const sites: string[] = [];
  const walk = (value: unknown, under: boolean, depth: number): void => {
    if (depth > 6) return;
    if (typeof value === 'string') {
      if (under) named.push(value);
      else if (siteOf(value) !== null) sites.push(value);
    } else if (Array.isArray(value)) for (const v of value) walk(v, under, depth + 1);
    else if (isRecord(value)) for (const [key, v] of Object.entries(value)) walk(v, under || PAID_TO.test(key), depth + 1);
  };
  walk(input, false, 0);
  return named.length > 0 ? named : sites;
}

/** A payment tool of a connected app. One that names nobody pays the app itself. */
export function opensTool(approved: ApprovedPurchase, server: string, input: unknown, cap: string): boolean {
  const spend = spendAmount(input);
  if (spend === null || spend.unsure !== undefined || !sameSum(spend.amount, approved.amount) || (spend.currency ?? cap) !== approved.currency) return false;
  const to = paidTo(input);
  return (to.length > 0 ? to : [server.replace(/^majarra\//, '')]).every((said) => isSeller(approved.seller, said));
}
