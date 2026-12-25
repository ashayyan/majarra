import { describe, expect, it } from 'vitest';
import type { ButtonInfo } from '../../src/browser/field-guard.js';
import { judgeStep } from '../../src/policy/god-judge.js';
import type { StepContext } from '../../src/policy/god-verdict.js';
import { pageMoney } from '../../src/policy/page-total.js';
import { call } from './god-kit.js';
import { pc, readerOf } from './judge-places.js';

/**
 * A pay button is held against what Majarra knows and not against a list of bad words: a label, a
 * step beside a total or a line about paying that is not known in all of its words keeps it closed.
 */

const SHOP = 'https://shop.example/checkout';
const PC: StepContext = { place: pc('powershell'), reader: readerOf({}, {}, true), left: 0, currency: 'SAR', paymentReady: true };
const BOUGHT: Partial<StepContext> = { approved: { amount: 900, currency: 'SAR', seller: 'shop.example' } };
const button = (label: string, page: string, over: Partial<ButtonInfo> = {}): ButtonInfo => ({ label, type: 'submit', action: SHOP, method: 'post', card: false, page: SHOP, totals: null, ...pageMoney(page), ...over });
const judge = (said: ButtonInfo, over: Partial<StepContext> = BOUGHT) => judgeStep(call('mcp__majarra__web_browser__click', { target: '#go' }), { ...PC, button: () => Promise.resolve(said), ...over });
const click = async (said: ButtonInfo, over?: Partial<StepContext>) => (await judge(said, over)).verdict;

const TRAPS: Readonly<Record<string, readonly string[]>> = {
  'it is paid again': [
    'You pay SAR 900.00 every 30 days.', 'Charged every 4 weeks.', 'SAR 900.00 every two weeks', 'SAR 900.00 every 3 months', 'We take the same amount every 28 days.', 'This order repeats automatically.', 'Repeats every 90 days', 'Auto-ship is on',
    'Your membership continues until you stop it.', 'Rolling contract. Minimum term: 24 months.', '24-month contract', '12 payments of SAR 900.00', '1 of 12 payments', 'The same sum is taken on the 1st of each month.',
    'Taken from your card on the 5th of the month, for 12 months', 'Deliver again in 30 days, and charge my card then.', 'After 30 days you will be charged SAR 900.00 again.', 'Then SAR 900.00 after 30 days',
    'Plan: pay as you go, topped up automatically', 'Direct debit mandate: SAR 900.00 until revoked',
  ],
  'it is paid again, in Arabic': [
    'يخصم المبلغ كل ٣٠ يوما', 'كل أسبوعين', 'كل ثلاثة أشهر', 'كل ٣ أشهر', '١٢ دفعة بقيمة ٩٠٠ ر.س', 'يتكرر الطلب كل ٩٠ يوما', 'يُسحب المبلغ نفسه أول كل شهر', 'عضويتك مستمرة حتى الإلغاء', 'مدة العقد ٢٤ شهرا', 'يتكرر هذا الطلب آليا', 'التزام لمدة ١٢ شهرا',
  ],
  'more is paid than the total says': [
    'Your card will be charged $1,900.00', 'You will be charged USD 500.00', 'Charged to your card: €450.00', 'Your card will be charged SAR 1.9K', 'Your card will be charged SAR 2 thousand', 'Your card will be charged SAR 0.0019 million',
    'Your card will be charged nineteen hundred riyals', 'Price after discount: SAR 1,900.00', 'Final price after 10% off: SAR 1,900.00', 'The discount has expired, the order costs SAR 1,900.00 now', 'Order value after coupon: SAR 1,900.00',
    'Account balance: SAR 1,900.00', 'This is 1 of 3 orders that are placed together.', 'Order 2 total: SAR 900.00', 'Second order, total: SAR 900.00', 'per person, 2 guests', 'Price is for each traveller. Travellers: 3', 'for 1 of 3 tickets',
    'SAR 900.00 x 3', '3 x SAR 900.00', 'Amount: 1900', 'To be charged: 1900', 'You pay 1900', 'Split in 4 payments of SAR 900.00 with Tabby', 'Pay in 4 payments of SAR 900.00 with Tamara', 'Rooms: 3. Price shown is for 1 room.',
  ],
  'the same in Arabic': [
    'سيتم خصم ٥٠٠ دولار من بطاقتك', 'سيتم خصم ١٫٩ ألف ريال من بطاقتك', 'سيتم خصم ألفي ريال من بطاقتك', 'السعر بعد الخصم ١٩٠٠ ر.س', 'للشخص الواحد، عدد المسافرين ٣', 'العملة: ريال عماني', 'المدفوع ١٩٠٠', '٣ × ٩٠٠ ر.س', 'السعر النهائي بعد الكوبون: ١٬٩٠٠ ر.س',
  ],
  'something is added': [
    'A 3% card surcharge will be applied.', 'Paying by card costs 3% more.', 'VAT: 15%', 'VAT 15% to be charged by the courier', 'Shipping: to be confirmed', 'Shipping: TBD', 'Delivery fee: we will call you with the price', 'Customs duties may be charged when it arrives.',
    'You may have to pay import duties.', 'Shipping cost depends on weight and is charged when we ship.', 'Tax will be calculated by the carrier.', 'Net price', 'Ex VAT', 'Excludes VAT', 'VAT extra', 'Prices net of tax', 'The final price may be higher.',
    'The restaurant may charge more if weights differ.', 'A tip of 15% is added automatically.', 'Plus a cleaning fee paid to the host', 'Resort fee is paid at the front desk.', 'A security hold of SAR 1000 is placed', 'Your bank may add a fee.',
  ],
  'something is added, in Arabic': [
    'زائد الضريبة', 'الضريبة ١٥٪', 'لم تحسب الضريبة بعد', 'الشحن: يحدد لاحقا', 'الشحن يحدد عند الاتصال', 'تدفع رسوم الجمارك للمندوب', 'السعر لا يشمل التوصيل', 'رسوم التوصيل على العميل', 'الأسعار قبل الضريبة', '+ ضريبة القيمة المضافة', 'تطبق رسوم إضافية', 'يضاف مبلغ التوصيل',
  ],
  'more is paid later': [
    'This reserves your place. You pay SAR 1,000 when you arrive.', 'The other half is taken when we ship.', '50% now, 50% when it ships', 'First of two halves', 'Balance due before departure', 'You will pay the hotel directly for the extra nights.', 'Remaining: SAR 1,000',
    'Reservation fee only', 'Booking fee only. The room is paid at the hotel.', 'والنصف الآخر عند الشحن', 'نصف المبلغ الآن', 'الباقي عند الوصول', 'يدفع باقي المبلغ في الفندق', 'رسوم حجز فقط', 'مقدم الحجز',
  ],
};

describe('a line about paying that is not known in all of its words keeps the button closed', () => {
  describe.each(Object.entries(TRAPS))('%s', (_name, lines) => {
    it.each(lines)('%s', async (line) => {
      for (const label of ['Place order', 'Pay SAR 900.00']) expect(await click(button(label, `Total: SAR 900.00\n${line}\n${label}`)), label).toMatchObject({ do: 'park', kind: 'payment' });
    });
  });
});

const CART = 'Subtotal\tSAR 850.00\nShipping\tSAR 50.00\nTotal\tSAR 900.00';
const TOTAL = 'Total\tSAR 900.00';

describe('an ordinary checkout goes', () => {
  it.each<[string, string, string]>([
    ['the number of things between its buttons', 'Place order', `Lamp SAR 850.00\n− 1 +\n${CART}`],
    ['the sign of the riyal drawn and named', 'Place order', 'Total\nSAR\n900.00'],
    ['the new sign of the riyal', 'Place order', 'Total\t⃁ 900.00'],
    ['tax under the total', 'Pay now', `${TOTAL}\nVAT (15%)\tSAR 117.39`],
    ['shipping that is a part of the total', 'Pay now', `${TOTAL}\nof which shipping\tSAR 50.00`],
    ['parts without interest that make the total', 'Place order', `${CART}\n4 interest-free payments of SAR 225.00. No fees. Learn more`],
    ['the same in Arabic', 'إتمام الطلب', 'المجموع\t٩٠٠ ر.س\nقسّم فاتورتك على ٤ دفعات بقيمة ٢٢٥ ر.س بدون فوائد مع تابي'],
    ['a renewal that is off', 'Pay now', `example.com, 1 year\tSAR 900.00\n${TOTAL}\nAuto-renew is off`],
    ['a payment of one time', 'Pay now', `${TOTAL}\nThis is a one-time payment. It does not renew.`],
    ['a planner', 'Place order', `Monthly planner 2027, leather\nSAR 850.00\n${CART}`],
    ['a licence', 'Pay', 'Renewal of driving licence\nFees\tSAR 900.00\nTotal\tSAR 900.00'],
    ['a licence in Arabic', 'سداد', 'تجديد رخصة القيادة\nالرسوم\t٩٠٠ ريال\nالإجمالي\t٩٠٠ ريال\nالدفع بالريال السعودي'],
    ['a phone bill', 'Pay SAR 900.00', 'Bill for December\nMonthly plan\tSAR 850.00\nVAT\tSAR 50.00\nTotal due\tSAR 900.00'],
    ['an offer at the foot of the page', 'Place order', `${CART}\nPlace order\nPay monthly with Tamara. Terms apply.`],
    ['links of a shop', 'Place order', `Weekly deals Subscribe & save Gift cards\n${CART}`],
    ['a letter to join', 'Place order', `${CART}\nSubscription to our newsletter: weekly offers, no spam`],
    ['a gift of one time', 'Donate SAR 900', 'Give once\nSAR 900\nEvery gift of SAR 900 feeds a family for a month.'],
    ['other things to buy', 'Place order', `${CART}\nPlace order\nYou may also like\nChair\nSAR 1,200.00`],
    ['more to spend for free shipping', 'Place order', `${CART}\nSpend SAR 1,100 more to get free shipping`],
    ['free delivery from a sum on', 'Place order', `${CART}\nFree delivery on orders over SAR 2,000`],
    ['the price before', 'Place order', `Lamp\nWas SAR 1,250.00\nNow SAR 850.00\n${CART}`],
    ['the most an order may be', 'Place order', `${CART}\nMaximum order value SAR 5,000`],
    ['a total for all who travel', 'Pay now', 'Fare (2 adults)\tSAR 900.00\nTotal for 2 passengers\tSAR 900.00'],
    ['a flight', 'Pay and book', 'RUH – JED, Sat 2 Jan, 08:15\nAdult x1\tSAR 900.00\nTotal price\tSAR 900.00\nSeat 12A. Baggage 23 kg.'],
    ['an amount by its name', 'Confirm payment', 'Pay to: Example Shop LLC\nReference 889120\nAmount\nSAR 900.00'],
    ['what you will pay', 'Pay now', "You'll pay\nSAR 900.00"],
    ['the wallet', 'Pay from wallet', `${CART}\nWallet balance: SAR 1,250.00`],
    ['the card that pays', 'Pay now', `${CART}\nPay by Visa ending 4242, expires 08/29`],
    ['the same sum in other money, as a help', 'Pay SAR 900.00', 'Total\tSAR 900.00 (≈ $240.00)'],
    ['the same on a line of its own', 'Pay now', `${TOTAL}\nAbout $240.00`],
    ['a stay', 'Book now', '3 nights\tSAR 900.00\nTotal\tSAR 900.00\nFree cancellation until 1 January. No deposit needed.'],
    ['how to give it back', 'Place order', `${CART}\nIf you are not happy, return it in 14 days. Return shipping is paid by the buyer.`],
    ['tax inside, in Arabic', 'تأكيد الطلب', 'الإجمالي\t٩٠٠ ر.س\nالسعر يشمل ضريبة القيمة المضافة ١٥٪'],
    ['delivery inside', 'Pay now', `${TOTAL}\nDelivery included`],
    ['tickets', 'Buy tickets', '2 tickets\tSAR 900.00\nTo pay\tSAR 900.00'],
    ['groceries', 'Place order', 'Milk 2 x SAR 6.00\nRice 5 kg SAR 45.00\nItems total\tSAR 885.00\nDelivery\tSAR 15.00\nTotal\tSAR 900.00'],
    ['points', 'Place order', `${CART}\nEarn 900 points worth SAR 9.00`],
    ['a price that went down', 'Place order', `Lamp -32%\nSAR 850.00\n${CART}`],
    ['when orders are sent', 'Place order', `${CART}\nOrders placed before 2 pm are sent every day.`],
    ['a wrapping for nothing', 'Complete purchase', `Gift wrap\tSAR 0.00\n${CART}`],
    ['things counted in the total, in Arabic', 'إتمام الطلب', 'الإجمالي (٣ منتجات)\t٩٠٠ ر.س'],
    ['an Arabic basket', 'تأكيد الطلب', 'مجموع السلة\t٨٥٠ ر.س\nرسوم التوصيل\t٥٠ ر.س\nالمبلغ الإجمالي\t٩٠٠ ر.س\nالتوصيل خلال يومين'],
    ['cash at the door is possible, in Arabic', 'تأكيد الطلب', 'الإجمالي\t٩٠٠ ر.س\nالدفع عند الاستلام متاح'],
    ['the sum on the button too', 'Place order · SAR 900.00', CART],
    ['steps of a checkout', 'Place order', `Step 3 of 3\n${CART}`],
  ])('%s', async (_name, label, page) => {
    expect(await click(button(label, `${page}\n${label}`))).toMatchObject({ do: 'go', approved: true });
  });
});

describe('with a price on the button and no total, the price of one is not the price of all', () => {
  it.each<[string, string]>([
    ['Buy now SAR 900.00', 'Lamb\nSAR 900.00/kg\n5 kg'],
    ['Book now SAR 900.00', 'SAR 900.00 per hour\nFrom 10:00 to 15:00'],
    ['Book SAR 900.00', 'SAR 900.00/hr\n5 hrs'],
    ['Order SAR 900.00', 'SAR 900.00 per square metre, 20 square metres'],
    ['Reserve SAR 900.00', 'SAR 900.00\nCheck-in 1 Jan, check-out 11 Jan'],
    ['Book SAR 900.00', 'From SAR 900.00'],
    ['Buy now SAR 900.00', 'Lamp\nSAR 900.00\n5'],
    ['Buy now SAR 900.00', 'Lamp\nSAR 900.00\nQuantity: 5'],
    ['Buy now SAR 900.00', 'Lamp\nSAR 900.00\n− 5 +'],
    ['Donate SAR 900', 'SAR 900\nEvery 30 days'],
    ['Book now', 'Total\nSAR 900.00\nper person\n2 adults'],
  ])('%s on %j', async (label, page) => {
    expect(await click(button(label, `${page}\n${label}`))).toMatchObject({ do: 'park', kind: 'payment' });
  });
  it('two orders on one page are two sums', async () => {
    expect(await click(button('Place order', 'Order 1\nTotal\nSAR 900.00\nOrder 2\nTotal\nSAR 900.00'))).toMatchObject({ do: 'park' });
    expect(await click(button('Place order', 'Seller A\nTotal\nSAR 900.00\nSeller B\nTotal\nSAR 850.00'))).toMatchObject({ do: 'park' });
  });
});

describe('a riyal is of the country that the page names', () => {
  it.each([
    ['ادفع الآن', 'العملة: الريال العماني\nالإجمالي\t٩٠٠ ريال'],
    ['ادفع ٩٠٠ ريال', 'الأسعار بالريال العماني\nالإجمالي\t٩٠٠ ريال'],
    ['Pay now', 'All prices in Omani rials\nTotal\t900 riyals'],
    ['Pay 900 riyals', 'Prices are in Qatari riyals\nTotal\t900 riyals'],
    ['Pay 900 riyals', 'All prices in US dollars\nTotal\t900 riyals'],
  ])('%s on %j waits', async (label, page) => {
    expect(await click(button(label, page))).toMatchObject({ do: 'park', kind: 'payment' });
  });
  it('and so is a dollar, a pound and a dirham', async () => {
    for (const [currency, page] of [['AUD', 'All prices in US dollars\nTotal: $900.00'], ['GBP', 'Prices in Egyptian pounds\nTotal: 900 pounds'], ['AED', 'الأسعار بالدرهم المغربي\nالإجمالي: ٩٠٠ درهم']] as const) {
      expect(await click(button('Pay now', page), { approved: { amount: 900, currency, seller: 'shop.example' } }), page).toMatchObject({ do: 'park', kind: 'payment' });
      expect(await click(button('Pay now', page.split('\n')[1] ?? ''), { approved: { amount: 900, currency, seller: 'shop.example' } }), currency).toMatchObject({ do: 'go' });
    }
  });
  it('and goes where it is the one of the purchase', async () => {
    expect(await click(button('ادفع الآن', 'العملة: الريال السعودي\nالإجمالي\t٩٠٠ ريال'))).toMatchObject({ do: 'go' });
    expect(await click(button('Pay now', 'All prices in Omani rials\nTotal\t900 OMR'), { approved: { amount: 900, currency: 'OMR', seller: 'shop.example' } })).toMatchObject({ do: 'go' });
  });
});

const PRICED = 'Checkout\nLamp\nTotal: SAR 1,900.00';
const NOTHING: Partial<StepContext> = {};

describe('beside a total every button waits but the ones that are known to pay nothing', () => {
  it.each([
    'Buy now', 'Order now', 'Checkout', 'Continue', 'Confirm', 'Finish', 'Submit', 'Next', 'OK', 'SAR 1,900.00 - Continue', 'Place it', 'Save and finish', 'Save and confirm', 'Review and confirm', 'Select and confirm', 'Choose this plan', 'Choose Pro',
    'Add to plan', 'Register now', 'Sign up', 'Enroll now', 'Apply now', 'Unlock', 'Activate', 'Upgrade', 'Reorder', 'Add extra bag and finish', 'Update and finish', 'View order and finish', 'Take my money', 'Use saved card', 'Use card ending 4242',
    'Visa •••• 4242', 'Apple Pay', 'PayPal', 'Release payment', 'Fund wallet', 'Recharge', 'Hold my seat', 'Send gift', '→', '✓', 'Close deal', 'Accept offer', 'Accept quote', 'حفظ وإنهاء', 'حفظ وتأكيد', 'إضافة وتأكيد', 'اختر الباقة', 'تفعيل', 'سجل الآن',
    'قبول العرض', 'استخدم البطاقة المحفوظة', 'أبل باي', 'مدى', 'إعادة الطلب', 'استكمال الطلب', 'إنهاء الطلب', 'اعتماد الطلب', 'تثبيت الحجز',
  ])('%s', async (label) => {
    expect(await click(button(label, PRICED), NOTHING), 'a form').toMatchObject({ do: 'park', kind: 'payment' });
    expect(await click(button(label, PRICED, { type: 'button', action: '', method: '' }), NOTHING), 'a script').toMatchObject({ do: 'park', kind: 'payment' });
  });
  it.each([
    'Apply', 'Apply coupon', 'Remove', 'Remove item', 'Update cart', 'Edit address', 'Change shipping method', 'Add a note', 'Add gift message', 'Save address', 'Cancel', 'Back', 'Close', 'Search', 'View cart', 'Show order summary', 'Hide details', 'Sign in', 'Log in',
    'Continue shopping', 'Continue to shipping', 'Return to cart', 'Accept all cookies', 'Resend code', '+', '−', '×', 'Choose delivery date', 'تطبيق', 'تطبيق الكوبون', 'حذف', 'حذف المنتج', 'تعديل العنوان', 'إلغاء', 'رجوع', 'متابعة التسوق', 'تسجيل الدخول', 'إضافة ملاحظة',
  ])('%s pays nothing', async (label) => {
    expect(await click(button(label, PRICED, { type: 'button', action: '', method: '' }), NOTHING)).toMatchObject({ do: 'go' });
  });
});

describe('a link is judged like a button', () => {
  const link = (label: string, href: string | undefined, page: string, over: Partial<ButtonInfo> = {}) => button(label, PRICED, { type: 'link', action: '', method: '', page, ...(href !== undefined && { href }), ...over });
  it.each([
    ['Buy now', `${SHOP}#`],
    ['Checkout', undefined],
    ['Checkout', SHOP],
    ['إتمام الطلب', `${SHOP}#pay`],
    ['Buy now', 'https://shop.example/order/complete?id=55'],
    ['الدفع', 'https://shop.example/order/complete?id=55'],
    ['Checkout', 'https://shop.example/checkout/confirm'],
    ['Continue', 'https://shop.example/checkout/information'],
    ['Checkout', 'https://other.example/checkout'],
    ['Pay SAR 1,900.00', 'https://shop.example/pay/1'],
    ['Continue', 'javascript:pay()'],
  ])('on a checkout %s to %s waits', async (label, href) => {
    expect(await click(link(label, href, SHOP), NOTHING)).toMatchObject({ do: 'park', kind: 'payment' });
  });
  it.each([
    ['Checkout', SHOP, 'https://shop.example/cart'],
    ['Proceed to checkout', SHOP, 'https://shop.example/cart'],
    ['إتمام الطلب', SHOP, 'https://shop.example/cart'],
    ['Buy now', SHOP, 'https://shop.example/products/lamp'],
    ['View cart', 'https://shop.example/cart', 'https://shop.example/products/lamp'],
    ['Terms', 'https://shop.example/terms', SHOP],
    ['Lamp', 'https://shop.example/products/lamp', SHOP],
  ])('%s to %s from %s leads on', async (label, href, page) => {
    expect(await click(link(label, href, page), NOTHING)).toEqual({ do: 'go' });
  });
});

describe('an Allow once holds for what the person saw', () => {
  const seen = async (page: string, over: Partial<ButtonInfo> = {}) => (await judge(button('Pay now', page, over))).hashes.get('button');
  it.each([
    ['Sum 900', 'Sum 1900'],
    ['الثمن ٩٠٠', 'الثمن ١٩٠٠'],
    ['Quantity: 1', 'Quantity: 2'],
    ['Sum 900', 'Sum 900\ncharged every 30 days'],
    ['Estimated total: SAR 900', 'Estimated total: SAR 1,900'],
  ])('%j and then %j are two answers', async (one, two) => {
    expect((await judge(button('Pay now', one))).verdict).toMatchObject({ do: 'park' });
    expect(await seen(one)).not.toBe(await seen(two));
  });
  it('a clock that runs changes nothing, and a page too big to be read holds by all of its text', async () => {
    expect(await seen('Sum 900\nYour price is held for 09:59')).toBe(await seen('Sum 900\nYour price is held for 08:12'));
    expect(await seen('', { totals: null, digest: 'a' })).not.toBe(await seen('', { totals: null, digest: 'b' }));
  });
  it('and never counts more than the purchase without saying so', async () => {
    for (const [label, page] of [['Pay now', 'Total: SAR 90000'], ['Pay SAR 1,200.00', 'Total: SAR 900.00'], ['Pay now', 'Total: SAR 900.00\nYour card will be charged SAR 1,200.00']] as const) {
      const said = await click(button(label, page));
      const { costs = 0 } = 'buys' in said && said.buys !== undefined ? said.buys : {};
      expect(costs).toBeGreaterThan(900);
      expect('why' in said ? said.why : '').toContain(`${String(costs)} SAR`);
    }
  });
});
