import { type Arg } from './command-parse.js';
import { is, type Act } from './command-table.js';

/** Payments that a command or a piece of code makes on a payment service (God mode): they wait for the person. */

export const PAYS = 'This can move money at a payment service.';
/** Services where whatever is sent, and not only asked for, can charge, pay out or send back money. */
const PAY_HOST =
  /^https?:\/\/(?:[^/@\s]*@)?(?:[\w-]+\.)*(?:paypal\.com\/v\d|connect\.squareup\.com|(?:wise|transferwise)\.com|adyen(?:payments)?\.com|razorpay\.com|mollie\.com|paddle\.com|lemonsqueezy\.com|coinbase\.com|braintree(?:-api|gateway)\.com|paystack\.co|flutterwave\.com|revolut\.com|gocardless\.com|checkout\.com|authorize\.net|mercadopago\.com|payoneer\.com|dwolla\.com|tap\.company|myfatoorah\.com)(?:[/:]|$)/i;
/** Stripe names each of them, and most of its other addresses only keep notes. */
const STRIPE_PAYS = /^(?:https?:\/\/(?:[^/@\s]*@)?api\.stripe\.com)?\/?v\d\/(?:charges|payment_intents|payouts|transfers|refunds|topups|invoices|invoiceitems|subscriptions|subscription_schedules|orders|issuing|treasury|application_fees|credit_notes)(?:[/?]|$)/i;
/** Places made for tries, where no money moves. */
const TRIES = /^https?:\/\/[^/]*(?:sandbox|\btest\b|-test\b|staging)/i;
const TEST_KEY = /\b[rs]k_test_\w/;
const LIVE_KEY = /\b[rs]k_live_/;

/** The last step of a purchase at any shop, by its address. What is sent to a service of this computer is a try. */
const SHOP_PAYS = /^https?:\/\/[^/?#]+\/(?:[^?#]*\/)?(?:check-?out|pay|payments?|purchases?|buy|donate|donations?|place-?_?order|orders?\/(?:[\w-]+\/)?(?:confirm|complete|place|submit|pay)|top-?up|subscribe|subscriptions?|bookings?|reservations?)(?:[/.?#]|$)/i;
const HERE = /^https?:\/\/(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|[\w.-]+\.(?:local|localhost|test|internal))(?:[:/]|$)/i;
/** A command for a cloud that buys: a name, a plan, or capacity for a time. */
const CLOUD_BUYS = /^(?:buy|purchase|purchase-\S+|register-domain|renew-domain|transfer-domain(?!-)|addons:(?:create|upgrade)|accept-\S*quote)$/i;
const CLOUD_BUYS_TWO = /(?:^|\s)(?:registrations?\s+(?:register|transfer|renew)|domains?\s+(?:buy|purchase|register|renew|transfer-in)|domains?:(?:buy|purchase|register))(?=\s|$)/i;
export const BUYS = 'This buys something, and Majarra cannot tell how much it costs.';

/** `vercel domains buy`, `gcloud domains registrations register`. */
export function cloudBuys(args: readonly Arg[]): Act[] {
  const words = args.filter((a) => !a.text.startsWith('-')).map((a) => a.text);
  return words.slice(0, 4).some((word) => CLOUD_BUYS.test(word)) || CLOUD_BUYS_TWO.test(words.slice(0, 5).join(' ')) ? [is('data', BUYS)] : [];
}

/** What is sent to these addresses; `all` holds every word, where a key can say that it is a try. */
export function paysAt(urls: readonly Arg[], all: readonly Arg[]): Act[] {
  const text = all.map((a) => a.text).join('\n');
  if (TEST_KEY.test(text) && !LIVE_KEY.test(text)) return [];
  const addresses = urls.map(({ text: url }) => (/^\w+:\/\//.test(url) ? url : `https://${url}`));
  if (addresses.some((address) => !TRIES.test(address) && (PAY_HOST.test(address) || STRIPE_PAYS.test(address)))) return [is('data', PAYS)];
  if (addresses.some((address) => !TRIES.test(address) && !HERE.test(address) && SHOP_PAYS.test(address))) return [is('data', 'This sends something to a page that takes payments, and Majarra cannot tell how much is paid.')];
  return [];
}

/** `stripe charges create`, `stripe post /v1/charges`. */
export function stripePays(args: readonly Arg[]): Act[] {
  const words = args.filter((a) => !a.text.startsWith('-')).map((a) => a.text);
  const text = args.map((a) => a.text).join('\n');
  const names = /^(charges|payment_intents|payouts|transfers|refunds|topups|invoices|invoiceitems|subscriptions|orders|issuing|treasury|credit_notes)$/;
  const does = /^(create|confirm|capture|pay|finalize_invoice|send_invoice|update|cancel|resume)$/;
  const pays = (names.test(words[0] ?? '') && words.slice(1).some((word) => does.test(word))) || (/^(post|delete)$/.test(words[0] ?? '') && words.slice(1).some((word) => STRIPE_PAYS.test(word)));
  return pays && !(TEST_KEY.test(text) && !LIVE_KEY.test(text)) ? [is('data', PAYS)] : [];
}

const SDK_PAYS = /\b(?:stripe|client|paypal|razorpay|square)\w*\s*\.\s*(?:charges|paymentIntents|payouts|transfers|refunds|topups|Charge|PaymentIntent|Payout|Transfer|Refund|Topup|payment_intents|payments)\s*\.\s*(?:create|confirm|capture)\w*\s*\(/;
const SENDS = /\.(?:post|put|patch)\s*\(|\bmethod\s*[:=]\s*["'`](?:post|put|patch)|\brequest\s*\(\s*["'`](?:post|put|patch)|urlopen\s*\([^)]*data\s*=|\bRequest\s*\([^)]*data\s*=/i;
/** A program that answers others: what it can do for them is not what starting it does. */
const SERVES = /\blisten\s*\(|\bFlask\s*\(|\bFastAPI\s*\(|\bBlueprint\s*\(|\bAPIRouter\s*\(|\bdjango\b|\b(?:app|router|server|fastify)\s*\.\s*(?:get|post|put|patch|delete|use|route)\s*\(|\bexport\s+(?:default|async|function|const)\b/;

/** Code that is started for this step and pays by itself. */
export function codePays(code: string): Act[] {
  if (SERVES.test(code) || (TEST_KEY.test(code) && !LIVE_KEY.test(code))) return [];
  if (SDK_PAYS.test(code)) return [is('data', PAYS)];
  const urls = (code.match(/https?:\/\/[^\s"'`)]+/g) ?? []).map((text) => ({ text, known: true, glob: false }));
  return SENDS.test(code) ? paysAt(urls, []) : [];
}
