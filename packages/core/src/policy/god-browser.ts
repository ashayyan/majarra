import type { ButtonInfo } from '../browser/field-guard.js';
import { godScan, type ApprovalCall } from './approval-policy.js';
import { GO, park, says, type OpenPurchase, type StepContext, type StepJudgement } from './god-verdict.js';
import { totalsFit } from './page-total.js';
import { isSellersPage, pressing, type Pressing } from './pay-pass.js';
import { plainSum, pricesIn, worth, type Sum } from './said-sum.js';
import { isRecord } from './step-commands.js';

/** What pressing something would do, by its words: in Majarra's browser and in the apps of this PC. */

/** Words are compared as `plainSum` writes them: small letters, one way for each Arabic letter, and nothing that cannot be seen. */
const plain = (words: string): string => plainSum(words).replace(/\s+/g, ' ').trim();
/** Whole Arabic words, with what is written on to them. */
const arabic = (...words: readonly string[]): string => String.raw`(?<!\p{L})[وبلف]?(?:ال)?(?:${words.map(plain).join('|')})(?!\p{L})`;

const PAY_WORDS = new RegExp(
  [
    String.raw`\b(pay|pay[\s_-]?now|buy|buy[\s_-]?now|purchase|checkout|check[\s_-]?out|place[\s_-]?(your[\s_-]?|my[\s_-]?|an[\s_-]?)?(order|bid|bet)|order[\s_-]?(now|for|with|and[\s_-]?pay)|(complete|confirm|submit|finish|finali[sz]e|send|authori[sz]e|approve|make|settle)[\s_-]?(a[\s_-]?|my[\s_-]?|your[\s_-]?|the[\s_-]?)?(order|purchase|payment|booking|reservation|donation|bid|bill|invoice)|subscribe|donate|donation|bid([\s_-]?now)?|book([\s_-]?(now|it|this|ticket|tickets|room|flight|table|appointment)|$)|accept and book|reserve([\s_-]?now)?|rent([\s_-]?now)?|(start|begin|activate|get|try)[\s_-]?(my[\s_-]?|your[\s_-]?|a[\s_-]?)?(free[\s_-]?)?(trial|subscription|membership|premium|pro)|go premium|(upgrade|change|renew|extend)([\s_-]?(now|to[\s_-]?\w+|my[\s_-]?plan|your[\s_-]?plan|plan|account|subscription|membership))|renew|top[\s_-]?up|add[\s_-]?(funds|credit|credits|money)|(send|transfer|withdraw)[\s_-]?(money|funds|payment)|charge (my|the|your) card|get tickets|deposit|invest|leave[\s_-]?a[\s_-]?tip|pledge|back[\s_-]?this[\s_-]?project|become[\s_-]?a[\s_-]?(member|patron|sponsor)|sponsor|lay[\s_-]?(by|away)|(1|one)-click)\b`,
    arabic('ادفع', 'دفع', 'سدد', 'سداد', 'تسديد', 'اشتر', 'اشتري', 'شراء', 'اطلب', 'تبرع', 'احجز', 'حجز', 'اشترك', 'اشتراك', 'جدد', 'تجديد', 'حول', 'تحويل', 'اشحن رصيدك'),
    String.raw`${arabic('إتمام', 'أتم', 'إكمال', 'أكمل', 'تأكيد', 'أكد', 'إرسال', 'تنفيذ')} (?:ال)?(?:${['طلب', 'طلبك', 'شراء', 'دفع', 'حجز', 'حجزك'].map(plain).join('|')})(?!\p{L})`,
    // The same in the languages of other shops.
    String.raw`(?<!\p{L})(?:(?:zahlungspflichtig )?(?:bestellen|bezahlen|zahlen|kaufen|buchen|spenden)|acheter|commander|payer|reserver|comprar|pagar|reservar|acquista|paga|ordina|prenota|finalizar (?:la )?(?:compra|pedido)|satın al|satin al|ode|odeme yap|siparis ver|betaal|betalen|bestel|kopen|afrekenen|kup|zaplac|kopa|betala|оплатить|купить|заказать|خرید|پرداخت)(?!\p{L})`,
    '付款|支付|购买|購買|下单|下單|結帳|结账|購入|注文|支払|결제|구매|주문',
  ].map((words) => (/[\u4e00-\uac00]/.test(words) ? words.normalize('NFKC') : words)).join('|'),
  'iu',
);
/**
 * What the last button of a purchase can say as well. Alone these words do not pay, so they count
 * only where the page has a total to be paid.
 */
const LAST_WORDS = new RegExp(
  [
    String.raw`\b(pay|order|confirm|complete|place|submit|finish|finali[sz]e|proceed|continue|next|book|reserve|send|authori[sz]e|approve|agree|accept|yes|ok|done|go|join|start|get|claim|charge|give|support|settle|swipe|review and)\b`,
    arabic('تأكيد', 'أكد', 'إتمام', 'أتم', 'إكمال', 'أكمل', 'إرسال', 'أرسل', 'متابعة', 'تابع', 'استمرار', 'استمر', 'موافق', 'أوافق', 'وافق', 'نعم', 'تنفيذ', 'التالي', 'ابدأ', 'للدفع'),
  ].join('|'),
  'iu',
);
/** Buttons beside a total that change what is bought or lead a step on, and do not pay: the whole of what they say. */
const NO_LAST = new RegExp(
  String.raw`^(?:(?:apply|remove|delete|update|edit|change|add|save|cancel|back|close|search|find|filter|sort|select|choose|view|show|hide|see|calculate|estimate|check|sign in|log in|login|sign up|register|create account|clear|undo|copy|print|share|learn|help|resend|send (?:me )?(?:a |the )?code|go back|continue (?:shopping|browsing|editing|to (?:shipping|delivery|address|information|details|review|cart|basket|login|sign in|contact))|next step: \w+|accept (?:all )?cookies|accept all)(?: (?!and pay)[^\n]{0,60})?|[-+−×x<>‹›«»←→]|(?:تطبيق|حذف|تعديل|تحديث|إضافة|حفظ|إلغاء|رجوع|إغلاق|بحث|اختيار|اختر|عرض|تسجيل الدخول|متابعة التسوق|متابعة إلى (?:الشحن|التوصيل|العنوان))(?: [^\n]{0,60})?)$`.replace(/[\u0600-\u06ff]+/g, (word) => plainSum(word)),
  'iu',
);
/** What a link says that only leads to the checkout: nothing is paid there before its own button is pressed. */
const LEADS_ON = new RegExp(
  `^(?:(?:(?:proceed|go|continue|on) to |secure |view |start )?(?:the |your |my |secure )*(?:check ?-?out|payment|cart|basket|bag)(?: now| securely)?|buy(?: it)?(?: now)?|(?:continue|order|book)(?: now)?|${['إتمام الطلب', 'إتمام الشراء', 'اتمام الدفع', 'المتابعة إلى الدفع', 'متابعة إلى الدفع', 'الدفع', 'اشتر الآن', 'اشتري الآن', 'اطلب الآن', 'السلة', 'عرض السلة', 'الذهاب إلى الدفع', 'الانتقال إلى الدفع'].map(plain).join('|')})(?: ?\\(\\d{1,3}(?: \\p{L}+)?\\))?[ →›»>←‹«]*$`,
  'u',
);
/** Where a form that takes money is sent to. */
const PAY_ADDRESS = /(^|[/_.-])(pay|payments?|checkout|charge|billing|purchase|orders?|subscribe|subscriptions?|donate|donations?|booking|bookings|reservations?|bids?)([/_.?-]|$)/i;
const POST_WORDS = /\b(send|post|publish|tweet|reply|submit|share|invite)\b/i;
const GONE_WORDS =
  /\b(delete|remove|destroy)[\s_-]+(this[\s_-]+|my[\s_-]+|your[\s_-]+)?(account|repository|repo|project|database|workspace|organi[sz]ation|site|domain|server)\b|\b(delete|erase)[\s_-]+(forever|permanently)\b|\bpermanently[\s_-]+delete\b/i;

const LOOK = 'If it is right, allow this purchase, or press the button yourself.';
const NOT_COUNTED = 'This button pays, and no purchase within the cap was counted for it.';
const NO_BUTTON = `This button pays, and Majarra cannot see how much. Look at it first. ${LOOK}`;

/** Why the page or the button keeps a purchase waiting, and what the person can do. */
function whyNot(found: Exclude<Pressing, { readonly says: 'fits' }>, { amount, currency }: Sum): string {
  switch (found.says) {
    case 'other':
      return 'This button pays, and Majarra cannot tell from its words that it pays only the sum of this purchase.';
    case 'higher':
      return found.where === 'total'
        ? `The total on this page is ${String(found.total)} ${currency}, more than the ${String(amount)} ${currency} of this purchase.`
        : `This page also names ${String(found.total)} ${currency}, more than the ${String(amount)} ${currency} of this purchase. Look at what is paid. ${LOOK}`;
    case 'unseen':
      return `Majarra could not see the total on this page, so it did not press the button. Look at the total in the browser. ${LOOK}`;
    case 'currency':
      return `The total on this page does not say its currency, so Majarra did not press the button. Look at it in the browser. ${LOOK}`;
    case 'unread':
      return `A part of this page is a frame or a picture that Majarra cannot read, and it may name another sum. Look at the page. ${LOOK}`;
    case 'again':
      return `This page says that it is paid again and again. Look at what it says. ${LOOK}`;
    case 'added':
      return `This page says that something is added to the price. Look at what it says. ${LOOK}`;
    case 'part':
      return `This page says that more is paid another time. Look at what it says. ${LOOK}`;
    case 'each':
      return `This page names a price for one, and no total for all of it. Look at how many there are. ${LOOK}`;
  }
}

/** The purchase is not held against the page of its seller. */
function otherSeller({ seller }: OpenPurchase): string {
  if (seller === undefined) return `The bot did not name the seller, so look at who is paid on this page. ${LOOK}`;
  return `This page is not a page of ${seller.slice(0, 80)}, so look at who is paid. ${LOOK}`;
}

/**
 * A pay button: it opens for the counted or the approved purchase that covers all of what it pays,
 * on a page of its seller. One that waits names the purchase it is most likely for, so an Allow once
 * makes that one and leaves none open to be paid again. With no button read, nothing that pays goes.
 */
function paying(button: ButtonInfo | undefined, ctx: StepContext): StepJudgement {
  const { approved, passes = [] } = ctx;
  const waits = (purchase: Sum, costs: number, why: string): StepJudgement => says({ do: 'park', kind: 'payment', why, buys: { purchase, costs } });
  if (button === undefined) {
    const open = approved ?? passes.at(-1);
    return open === undefined ? park('payment', NOT_COUNTED) : waits(open, open.amount, NO_BUTTON);
  }
  const open: readonly OpenPurchase[] = [...passes, ...(approved ? [approved] : [])];
  const held = open.map((purchase) => ({ purchase, here: purchase.seller !== undefined && isSellersPage({ seller: purchase.seller }, button.page), found: pressing(button, purchase) }));
  const paid = held.find(({ here, found }) => here && found.says === 'fits');
  if (paid) return says(paid.purchase === approved ? { do: 'go', approved: true } : { do: 'go', pass: true, paid: paid.purchase });
  // The purchase of this very shop before one of another, and the one with this sum before the rest.
  const last = held.findLast(({ here }) => here) ?? held.findLast(({ found }) => found.says === 'fits') ?? held.at(-1);
  if (last === undefined) return park('payment', NOT_COUNTED);
  const { purchase, here, found } = last;
  const why = [...(here ? [] : [otherSeller(purchase)]), ...(found.says === 'fits' ? [] : [whyNot(found, purchase)])].join(' ');
  return waits(purchase, costs(button, purchase, found), here || found.says === 'fits' ? why : why.replace(` ${LOOK}`, ''));
}

/** What an Allow once counts: a sum that the page or the button surely asks for, and else the sum of the purchase. Never a guess. */
function costs({ label, totals }: ButtonInfo, purchase: Sum, found: Pressing): number {
  const page = found.says === 'higher' ? found : totalsFit(totals, purchase);
  const named = pricesIn(label).map((price) => (price.marks.length > 0 ? (worth(price, purchase.currency) ?? 0) : 0));
  return Math.max(purchase.amount, page.says === 'higher' && page.sure ? page.total : 0, ...named);
}

/**
 * What an Allow once holds for besides the call, which names the button by a selector only: the words
 * of the button and where it stands, and every sum of the page when it pays.
 */
function asSeen(button: ButtonInfo, { verdict }: StepJudgement): StepJudgement['hashes'] {
  const page = button.page !== undefined && URL.canParse(button.page) ? new URL(button.page) : null;
  const pays = verdict.do === 'park' && verdict.kind === 'payment';
  // The address of a checkout can be new each time, so there only its site counts.
  return new Map([['button', JSON.stringify([button.label, page?.origin ?? null, ...(pays ? [button.totals ?? null, button.others ?? null, button.unread === true] : [page?.pathname ?? null])])]]);
}

/** The words, with letters that stand apart put together (`P a y`). */
const spelled = (words: string): string => plain(words).replace(/(?<!\p{L})\p{L}(?: \p{L}){2,}(?!\p{L})/gu, (word) => `${word.replaceAll(' ', '')} `);
/** It names a price, with its currency. */
const named = (words: string): boolean => pricesIn(words).some(({ marks }) => marks.length > 0);
/** Letters of two scripts in one word are made to look like another word. */
const MIXED = /\p{Script=Latin}[\p{Script=Cyrillic}\p{Script=Greek}]|[\p{Script=Cyrillic}\p{Script=Greek}]\p{Script=Latin}/u;

/** A button that may be the last one of a purchase by what stands around it, when its own words do not say so. */
function lastButton({ label, type, method, totals, card }: ButtonInfo): boolean {
  if (type === 'link' || type === 'choice') return false;
  if (named(label)) return true;
  const lines = label.split('\n').map(spelled).filter((line) => line !== '');
  if (lines.length > 0 && lines.every((line) => NO_LAST.test(line.trim()))) return false;
  // A page that could not be looked at may have a total.
  const total = totals === null || (totals ?? []).some((entry) => pricesIn(entry).some(({ number }) => /[1-9]/.test(number)));
  return total && (card || (type === 'submit' && method !== 'get') || type === 'image' || MIXED.test(label) || lines.some((line) => LAST_WORDS.test(line)));
}

/** A plain link to another page of the same site that leads to the checkout. The button that pays is judged there. */
function leadsOn({ label, type, href, page }: ButtonInfo): boolean {
  if (type !== 'link' || href === undefined || page === undefined || !URL.canParse(href) || !URL.canParse(page)) return false;
  const [to, from] = [new URL(href), new URL(page)];
  const lines = label.split('\n').map(plain).filter((line) => line !== '');
  return to.origin === from.origin && /^https?:$/.test(to.protocol) && lines.length > 0 && lines.every((line) => LEADS_ON.test(line));
}

/** The answer for what these words say, or null when they say nothing that matters. */
function meaning(words: readonly string[], ctx: StepContext, button?: ButtonInfo): StepJudgement | null {
  if (words.some((w) => PAY_WORDS.test(spelled(w))) || (button === undefined ? words.some(named) : lastButton(button))) return paying(button, ctx);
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
  if (leadsOn(button)) return GO;
  const submits = button.type === 'submit' || button.type === 'image';
  const pays = button.card || (submits && PAY_ADDRESS.test(button.action));
  const judged = meaning([...words, button.label, ...(pays ? ['pay'] : []), ...(submits && button.method !== 'get' ? ['submit'] : [])], ctx, button);
  if (judged !== null) return button.label.trim() === '' && judged.verdict.do === 'go' && !judged.verdict.pass && !judged.verdict.approved ? park('step', NOT_READ) : judged;
  return button.label.trim() === '' ? park('step', NOT_READ) : GO;
}
