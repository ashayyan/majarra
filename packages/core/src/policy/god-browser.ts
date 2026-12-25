import type { ButtonInfo } from '../browser/field-guard.js';
import { godScan, type ApprovalCall } from './approval-policy.js';
import { GO, park, says, type OpenPurchase, type StepContext, type StepJudgement } from './god-verdict.js';
import { stillSays, totalsFit } from './page-total.js';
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
 * Steps beside a total that do not pay, word by word to the end: a doing word, and what it is done to.
 * Every other button of a page with a total may be the last one, whatever it says.
 */
const STEP = new RegExp(
  `^(?:${[
    String.raw`(?:apply|remove|delete|update|edit|change|add|cancel|clear|enter|use|find|search|filter|sort|view|show|hide|see|calculate|estimate|check|copy|print|share|save|select|choose|open|close|undo|expand|collapse)(?: (?:a|an|the|my|your|this|that|these|all|another|new|different|more|less|other|to|from|for|by|in|on|as|it|coupons?|promo|promotion|discount|voucher|gift card|codes?|cart|basket|bag|wish ?list|favou?rites|items?|products?|quantity|qty|address(?:es)?|shipping|delivery|billing|pick ?up|methods?|options?|details|information|info|summary|order summary|order details|size|colou?r|notes?|message|gift message|map|phone|number|email|name|date|time|slot|store|country|city|language|currency|results|help|terms|policy|password))*`,
    'sign in|log in|login|sign out|log out|back|go back|previous|close|cancel|dismiss|not now|no thanks|undo|menu|open menu|close menu|help|learn more|read more|more info|more information|details|faqs?|contact us|contact support',
    '(?:continue|keep) (?:shopping|browsing|editing|to (?:shipping|delivery|address|information|details|cart|basket|login|sign in|contact))|return to (?:cart|basket|shop|store|shipping|information)|next step (?:shipping|delivery|address|information)',
    'accept (?:all )?cookies|accept all|reject all|cookie settings|manage cookies|(?:re)?send (?:me )?(?:a |the )?(?:new )?code',
    '[-+−×x]',
    ...[
      '(?:تطبيق|حذف|إزالة|تعديل|تغيير|تحديث|إضافة|حفظ|إلغاء|بحث|اختيار|اختر|عرض|إدخال|نسخ|مشاركة|تصفية)(?: (?:ال)?(?:كوبون|كود|رمز|خصم|قسيمة|منتج|منتجات|عنوان|شحن|توصيل|سلة|كمية|عنصر|تفاصيل|مقاس|لون|ملاحظة|رسالة|موعد|وقت|تاريخ|طريقة|خيارات|جديد|آخر|كل|إلى|المزيد))*',
      'رجوع|العودة|إغلاق|لا شكرا|تسجيل الدخول|تسجيل الخروج|القائمة|مساعدة|المزيد|متابعة التسوق|متابعة إلى (?:الشحن|التوصيل|العنوان|السلة)|العودة إلى (?:السلة|المتجر|التسوق)|إعادة إرسال الرمز|إرسال الرمز',
    ].map((words) => words.replace(/[\u0600-\u06ff]+/g, (word) => plainSum(word))),
  ].join('|')})$`,
  'u',
);
/** What a link says that only leads to the checkout: nothing is paid there before its own button is pressed. */
const LEADS_ON = new RegExp(
  `^(?:(?:(?:proceed|go|continue|on) to |secure |view |start )?(?:the |your |my |secure )*(?:check ?-?out|payment|cart|basket|bag)(?: now| securely)?|buy(?: it)?(?: now)?|(?:continue|order|book)(?: now)?|${['إتمام الطلب', 'إتمام الشراء', 'اتمام الدفع', 'المتابعة إلى الدفع', 'متابعة إلى الدفع', 'الدفع', 'اشتر الآن', 'اشتري الآن', 'اطلب الآن', 'السلة', 'عرض السلة', 'الذهاب إلى الدفع', 'الانتقال إلى الدفع'].map(plain).join('|')})(?: ?\\(\\d{1,3}(?: \\p{L}+)?\\))?[ →›»>←‹«]*$`,
  'u',
);
/** A cart or a checkout by its address, and nothing that is done there. */
const TO_CHECKOUT = /^\/(?:[\w-]+\/)*(?:cart|basket|bag|checkouts?)(?:\/(?:index|start|information|cart|onepage))?(?:\.\w{2,5})?\/?$/i;
const IS_CART = /\/(?:cart|basket|bag)(?:\.\w{2,5})?\/?$/i;
/** Where something is paid, or a purchase ended. */
const PAYING_PLACE = /(?:^|[/_.-])(?:check-?outs?|pay|payments?|billing|purchase|orders?|confirm(?:ation)?|complete|review|place|subscribe|donate|bookings?|reserv\w*)(?=[/_.-]|$)/i;
/** Pages that are only looked at. */
const TO_LOOK_AT = /^\/(?:[a-z]{2}(?:[-_][a-z]{2})?\/)?(?:$|(?:p|dp|products?|items?|collections?|categor(?:y|ies)|c|brands?|search|help|support|faqs?|terms|privacy|polic(?:y|ies)|pages|about|contact|blog|shop|stores?|cart|basket|bag)(?:[/.]|$))/i;
/** Where a form that takes money is sent to. */
const PAY_ADDRESS = /(^|[/_.-])(pay|payments?|checkout|charge|billing|purchase|orders?|subscribe|subscriptions?|donate|donations?|booking|bookings|reservations?|bids?)([/_.?-]|$)/i;
const POST_WORDS = /\b(send|post|publish|tweet|reply|submit|share|invite)\b/i;
const GONE_WORDS =
  /\b(delete|remove|destroy)[\s_-]+(this[\s_-]+|my[\s_-]+|your[\s_-]+)?(account|repository|repo|project|database|workspace|organi[sz]ation|site|domain|server)\b|\b(delete|erase)[\s_-]+(forever|permanently)\b|\bpermanently[\s_-]+delete\b/i;

const LOOK = 'If it is right, allow this purchase, or press the button yourself.';
const NOT_COUNTED = 'This button pays, and no purchase within the cap was counted for it.';
const NO_BUTTON = `This button pays, and Majarra cannot see how much. Look at it first. ${LOOK}`;

/** The same in an app of this PC, which has no address: nobody can tell who is paid, so no purchase opens a button there. */
function inWindow(found: Pressing, { amount, currency }: Sum): string {
  const more = found.says === 'higher' ? ` It names ${String(found.total)} ${currency}, more than the ${String(amount)} ${currency} of this purchase.` : '';
  return `This button in an app pays, and Majarra cannot tell who is paid there.${more} Look at the app. If it is right, allow this purchase, or press the button yourself.`;
}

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
      return `A part of this page is a frame, a picture or text drawn in another way, which Majarra cannot read. It may name another sum. Look at the page. ${LOOK}`;
    case 'again':
      return `This page says that it is paid again and again. Look at what it says. ${LOOK}`;
    case 'added':
      return `This page says that something is added to the price. Look at what it says. ${LOOK}`;
    case 'part':
      return `This page says that more is paid another time. Look at what it says. ${LOOK}`;
    case 'words':
      return `This page says something about paying that Majarra does not know. Look at what it says. ${LOOK}`;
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
function paying(button: ButtonInfo | undefined, ctx: StepContext, inApp = false): StepJudgement {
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
  const why = inApp ? inWindow(found, purchase) : [...(here ? [] : [otherSeller(purchase)]), ...(found.says === 'fits' ? [] : [whyNot(found, purchase)])].join(' ');
  const cost = costs(button, purchase, found);
  // Nothing more is counted than what the person was shown.
  const shown = cost === purchase.amount || why.includes(` ${String(cost)} ${purchase.currency}`) ? '' : ` Allowing it counts ${String(cost)} ${purchase.currency}.`;
  return waits(purchase, cost, `${here || found.says === 'fits' ? why : why.replace(` ${LOOK}`, '')}${shown}`);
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
  const money = [button.totals?.map(stillSays) ?? null, button.others?.map(({ text, after }) => [stillSays(text), after]) ?? null, button.unread === true, button.digest ?? null];
  // The address of a checkout can be new each time, so there only its site counts.
  return new Map([['button', JSON.stringify([button.label, page?.origin ?? null, ...(pays ? money : [page?.pathname ?? null])])]]);
}

/** The words, with letters that stand apart put together (`P a y`). */
const spelled = (words: string): string => plain(words).replace(/(?<!\p{L})\p{L}(?: \p{L}){2,}(?!\p{L})/gu, (word) => `${word.replaceAll(' ', '')} `);
/** It names a price, with its currency. */
const named = (words: string): boolean => pricesIn(words).some(({ marks }) => marks.length > 0);
/** The page names a total, or cannot be looked at and may have one. */
const hasTotal = ({ totals }: ButtonInfo): boolean => totals === null || (totals ?? []).some((entry) => pricesIn(entry).some(({ number }) => /[1-9]/.test(number)));

/** A button that may be the last one of a purchase by what stands around it, when its own words do not say so. */
function lastButton(button: ButtonInfo): boolean {
  if (button.type === 'choice') return false;
  if (named(button.label)) return true;
  if (!hasTotal(button)) return false;
  const lines = button.label.split('\n').map((line) => spelled(line).replace(/(?<=\p{L})[-‑](?=\p{L})/gu, ' ').replace(/[.:…]+$/, '').trim()).filter((line) => line !== '');
  return lines.length === 0 || !lines.every((line) => STEP.test(line));
}

/**
 * Where a plain link leads when nothing can be paid on the way: from a page that is no checkout to a
 * cart or a checkout of the same site, or to a page that is only looked at. The address is opened then
 * and the link itself never pressed, since a script of the page can hear the press and pay.
 */
export function leadsTo({ label, type, href, page }: ButtonInfo): string | null {
  if (type !== 'link' || href === undefined || page === undefined || !URL.canParse(href) || !URL.canParse(page)) return null;
  const [to, from] = [new URL(href), new URL(page)];
  if (!/^https?:$/.test(to.protocol) || to.username !== '' || to.password !== '' || to.origin !== from.origin || to.pathname === from.pathname || PAY_ADDRESS.test(to.search)) return null;
  const lines = label.split('\n').map(plain).filter((line) => line !== '');
  if (lines.length === 0) return null;
  const onward = TO_CHECKOUT.test(to.pathname) && (IS_CART.test(from.pathname) || !PAYING_PLACE.test(from.pathname)) && lines.every((line) => LEADS_ON.test(line));
  const aside = TO_LOOK_AT.test(to.pathname) && !PAYING_PLACE.test(to.pathname) && !lines.some((line) => PAY_WORDS.test(spelled(line)));
  return onward || aside ? to.href : null;
}

/** The answer for what these words say, or null when they say nothing that matters. */
function meaning(words: readonly string[], ctx: StepContext, button?: ButtonInfo, inApp = false): StepJudgement | null {
  if (words.some((w) => PAY_WORDS.test(spelled(w))) || (button === undefined ? words.some(named) : lastButton(button))) return paying(button, ctx, inApp);
  if (words.some((w) => GONE_WORDS.test(w))) return park('step', 'This button deletes something for good.');
  return words.some((w) => POST_WORDS.test(w)) ? says({ do: 'go', sent: true }) : null;
}

/** These words are of a button that pays. */
export const saysPay = (words: string): boolean => PAY_WORDS.test(spelled(words));

/** A control in an app of this PC that was read. */
export function pressedInApp(call: ApprovalCall, button: ButtonInfo, ctx: StepContext): StepJudgement {
  if (button.label.trim() === '') return park('step', NOT_READ);
  const judged = meaning([...godScan.strings(call.input).map(({ value }) => value), button.label], ctx, button, true) ?? GO;
  return { ...judged, hashes: asSeen(button, judged) };
}

/** A key that may press the button that pays in this window, which says so nowhere. */
export function mayPayInApp(button: ButtonInfo, ctx: StepContext, why: string): StepJudgement {
  const judged = paying(button, ctx, true);
  const { verdict } = judged;
  if (verdict.do !== 'park') return judged;
  const counts = verdict.buys === undefined ? '' : ` Allowing it counts ${String(verdict.buys.costs)} ${verdict.buys.purchase.currency}.`;
  const waits: StepJudgement = { ...judged, verdict: { ...verdict, why: `${why}${counts}` } };
  return { ...waits, hashes: asSeen(button, waits) };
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
  if (leadsTo(button) !== null) return GO;
  const submits = button.type === 'submit' || button.type === 'image';
  const pays = button.card || (submits && PAY_ADDRESS.test(button.action));
  const judged = meaning([...words, button.label, ...(pays ? ['pay'] : []), ...(submits && button.method !== 'get' ? ['submit'] : [])], ctx, button);
  if (judged !== null) return button.label.trim() === '' && judged.verdict.do === 'go' && !judged.verdict.pass && !judged.verdict.approved ? park('step', NOT_READ) : judged;
  return button.label.trim() === '' ? park('step', NOT_READ) : GO;
}
