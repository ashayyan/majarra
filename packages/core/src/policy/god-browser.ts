import type { ButtonInfo } from '../browser/field-guard.js';
import { godScan, type ApprovalCall } from './approval-policy.js';
import { GO, park, says, type StepContext, type StepJudgement } from './god-verdict.js';
import { totalsFit } from './page-total.js';
import { isSellersPage, pressing, type Pressing } from './pay-pass.js';
import { pricesIn, worth, type Sum } from './said-sum.js';
import { isRecord } from './step-commands.js';

/** What pressing something would do, by its words: in Majarra's browser and in the apps of this PC. */

const PAY_WORDS = new RegExp(
  [
    String.raw`\b(pay|pay[\s_-]?now|buy|buy[\s_-]?now|purchase|checkout|check[\s_-]?out|place[\s_-]?(your[\s_-]?)?(order|bid)|order[\s_-]?now|(complete|confirm|submit|finish)[\s_-]?(my[\s_-]?|your[\s_-]?)?(order|purchase|payment|booking|reservation|donation|bid)|subscribe|donate|donation|bid([\s_-]?now)?|book([\s_-]?(now|it|this|ticket|tickets|room|flight|table|appointment))|reserve([\s_-]?now)?|rent([\s_-]?now)?|(start|begin|activate|get|try)[\s_-]?(my[\s_-]?|your[\s_-]?|a[\s_-]?)?(free[\s_-]?)?(trial|subscription|membership|premium|pro)|(upgrade|change|renew|extend)([\s_-]?(now|to[\s_-]?\w+|my[\s_-]?plan|your[\s_-]?plan|plan|account|subscription|membership))|renew|top[\s_-]?up|add[\s_-]?(funds|credit|credits|money)|(send|transfer|withdraw)[\s_-]?(money|funds|payment)|deposit|leave[\s_-]?a[\s_-]?tip|pledge|back[\s_-]?this[\s_-]?project|become[\s_-]?a[\s_-]?(member|patron|sponsor)|sponsor)\b`,
    'ادفع|الدفع|اشتر|إتمام الطلب|تأكيد الطلب|إتمام الشراء|تبرع|احجز|تأكيد الحجز',
  ].join('|'),
  'i',
);
/** Where a form that takes money is sent to. */
const PAY_ADDRESS = /(^|[/_.-])(pay|payments?|checkout|charge|billing|purchase|orders?|subscribe|subscriptions?|donate|donations?|booking|bookings|reservations?|bids?)([/_.?-]|$)/i;
const POST_WORDS = /\b(send|post|publish|tweet|reply|submit|share|invite)\b/i;
const GONE_WORDS =
  /\b(delete|remove|destroy)[\s_-]+(this[\s_-]+|my[\s_-]+|your[\s_-]+)?(account|repository|repo|project|database|workspace|organi[sz]ation|site|domain|server)\b|\b(delete|erase)[\s_-]+(forever|permanently)\b|\bpermanently[\s_-]+delete\b/i;

const UNSEEN = 'Majarra could not see the total on this page, so it did not press the button. Look at the total in the browser. If it is right, allow this purchase, or press the button yourself.';
const NOT_COUNTED = 'This button pays, and no purchase within the cap was counted for it.';
const UNKNOWN_WORDS = 'This button pays, and Majarra cannot tell from its words that it pays only the sum of this purchase.';
const NO_BUTTON = 'This button pays, and Majarra cannot see how much. Look at it first. If it is right, allow this purchase, or press the button yourself.';

/**
 * A pay button: it opens for the counted or the approved purchase that covers all of what it pays.
 * One that waits names the purchase it is most likely for, so an Allow once makes that one and leaves
 * none open to be paid again. With no button read, nothing that pays goes.
 */
function paying(button: ButtonInfo | undefined, ctx: StepContext): StepJudgement {
  const { approved, passes = [] } = ctx;
  const waits = (purchase: Sum, costs: number, why: string): StepJudgement => says({ do: 'park', kind: 'payment', why, buys: { purchase, costs } });
  if (button === undefined) {
    const open = approved ?? passes.at(-1);
    return open === undefined ? park('payment', NOT_COUNTED) : waits(open, open.amount, NO_BUTTON);
  }
  const held: { readonly purchase: Sum; readonly found: Pressing }[] = passes.map((purchase) => ({ purchase, found: pressing(button, purchase) }));
  const paid = held.find(({ found }) => found.pays === 'fits');
  if (paid) return says({ do: 'go', pass: true, paid: paid.purchase });
  if (approved && isSellersPage(approved, button.page)) {
    const found = pressing(button, approved);
    if (found.pays === 'fits') return says({ do: 'go', approved: true });
    held.push({ purchase: approved, found });
  }
  const last = held.at(-1);
  if (last === undefined) return park('payment', NOT_COUNTED);
  const { purchase, found } = last;
  const { amount, currency } = purchase;
  if (found.pays === 'other') {
    const page = totalsFit(button.totals, purchase);
    // No less than any sum that the button or the page names.
    return waits(purchase, Math.max(amount, page.says === 'higher' ? page.total : 0, ...pricesIn(button.label).map((price) => worth(price, currency) ?? 0)), UNKNOWN_WORDS);
  }
  if (found.pays === 'higher') return waits(purchase, found.total, `The total on this page is ${String(found.total)} ${currency}, more than the ${String(amount)} ${currency} of this purchase.`);
  return waits(purchase, amount, UNSEEN);
}

/**
 * What an Allow once holds for besides the call, which names the button by a selector only: the words
 * of the button and where it stands, and the totals of the page when it pays.
 */
function asSeen(button: ButtonInfo, { verdict }: StepJudgement): StepJudgement['hashes'] {
  const page = button.page !== undefined && URL.canParse(button.page) ? new URL(button.page) : null;
  const pays = verdict.do === 'park' && verdict.kind === 'payment';
  // The address of a checkout can be new each time, so there only its site counts.
  return new Map([['button', JSON.stringify([button.label, page?.origin ?? null, pays ? (button.totals ?? null) : (page?.pathname ?? null)])]]);
}

/** The answer for what these words say, or null when they say nothing that matters. */
function meaning(words: readonly string[], ctx: StepContext, button?: ButtonInfo): StepJudgement | null {
  if (words.some((w) => PAY_WORDS.test(w))) return paying(button, ctx);
  if (words.some((w) => GONE_WORDS.test(w))) return park('step', 'This button deletes something for good.');
  return words.some((w) => POST_WORDS.test(w)) ? says({ do: 'go', sent: true }) : null;
}

/** What the call itself says about what is pressed. */
export const saidPress = (call: ApprovalCall, ctx: StepContext): StepJudgement => meaning(godScan.strings(call.input).map(({ value }) => value), ctx) ?? GO;

const NOT_READ = 'Majarra cannot read what this button says, so it cannot tell what it does.';

/** A click in the browser names its target by a selector, so the page is asked what stands there. */
export async function browser(call: ApprovalCall, ctx: StepContext): Promise<StepJudgement> {
  if (!/(click|press|submit|tap)$/i.test(call.tool)) return GO;
  const target = isRecord(call.input) ? call.input['target'] : undefined;
  const button: ButtonInfo | null = typeof target === 'string' && ctx.button ? await ctx.button(target).catch(() => null) : null;
  const words = godScan.strings(call.input).map(({ value }) => value);
  if (button === null) {
    const said = meaning(words, ctx);
    return said !== null && said.verdict.do === 'park' ? said : park('step', NOT_READ);
  }
  const judged = pressed(words, button, ctx);
  return { ...judged, hashes: asSeen(button, judged) };
}

/** The same for a button that was read. */
function pressed(words: readonly string[], button: ButtonInfo, ctx: StepContext): StepJudgement {
  const submits = button.type === 'submit' || button.type === 'image';
  const pays = button.card || (submits && PAY_ADDRESS.test(button.action));
  const judged = meaning([...words, button.label, ...(pays ? ['pay'] : []), ...(submits && button.method !== 'get' ? ['submit'] : [])], ctx, button);
  if (judged !== null) return button.label.trim() === '' && judged.verdict.do === 'go' && !judged.verdict.pass && !judged.verdict.approved ? park('step', NOT_READ) : judged;
  return button.label.trim() === '' ? park('step', NOT_READ) : GO;
}
