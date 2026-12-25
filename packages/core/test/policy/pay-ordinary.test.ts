import { describe, expect, it } from 'vitest';
import type { ButtonInfo } from '../../src/browser/field-guard.js';
import { judgeStep } from '../../src/policy/god-judge.js';
import type { StepContext } from '../../src/policy/god-verdict.js';
import { pageMoney, totalLines } from '../../src/policy/page-total.js';
import { spendAmount } from '../../src/policy/spend-amount.js';
import { call } from './god-kit.js';
import { pc, readerOf } from './judge-places.js';

/**
 * Buying in God mode as shops really write it. The person turned it on so as not to be asked: an
 * ordinary purchase within the cap, or one they approved, goes through. What may cost more waits.
 */

const PC: StepContext = { place: pc('powershell'), reader: readerOf({}, {}, true), left: 1_000, currency: 'SAR', paymentReady: true };
const verdict = async (tool: string, input: unknown, over: Partial<StepContext>) => (await judgeStep(call(tool, input), { ...PC, ...over })).verdict;

/** A press of the button of an approved purchase of 900, on the seller's page. */
const press = (label: string, page: string | null, currency = 'SAR', over: Partial<StepContext> = { approved: { amount: 900, currency, seller: 'shop.example' } }) => {
  const button: ButtonInfo = { label, type: 'submit', action: 'https://shop.example/checkout', method: 'post', card: true, page: 'https://shop.example/checkout', totals: null, ...(page === null ? null : pageMoney(page)) };
  return verdict('mcp__majarra__web_browser__click', { target: '#pay' }, { button: () => Promise.resolve(button), ...over });
};
/** The same for a purchase that the cap counted. */
const pressCounted = (label: string, page: string | null, currency = 'SAR') => press(label, page, currency, { passes: [{ amount: 900, currency, seller: 'shop.example' }] });

describe('an ordinary pay button that names its price', () => {
  it.each<[string, string?]>([
    ['Pay SAR 900'],
    ['Pay SAR 900.00 now'],
    ['Pay 900 SAR securely'],
    ['Buy now for SAR 900'],
    ['Buy now · SAR 900.00'],
    ['Place order · SAR 900'],
    ['Place your order - SAR 900.00'],
    ['Complete purchase SAR 900'],
    ['Confirm and pay SAR 900'],
    ['Review & pay SAR 900.00'],
    ['Agree and pay SAR 900'],
    ['Order now | 900 SAR'],
    ['Checkout (3 items) SAR 900'],
    ['Proceed to checkout SAR 900'],
    ['Continue to payment (SAR 900.00)'],
    ['Pay total amount: SAR 900.00'],
    ['Pay SAR 900 with mada'],
    ['Pay SAR 900.00 with Apple Pay'],
    ['Pay SAR 900 by credit or debit card'],
    ['Pay SAR 900 with Mastercard ending in 1234'],
    ['Pay SAR 900 (taxes and fees included)'],
    ['Pay SAR 900 (VAT included)'],
    ['Pay SAR 900 incl. VAT and free shipping'],
    ['Pay SAR 900 incl. SAR 117.39 VAT'],
    ['Book now SAR 900'],
    ['Pay\nSAR\n900.00'],
    ['Pay SAR 900\nPay SAR 900.00 by card'],
    ['\u{1f512} Pay SAR 900 \u2192'],
    ['ادفع ٩٠٠ ر.س'],
    ['ادفع الآن ٩٠٠٫٠٠ ر.س'],
    ['ادفع 900 ريال بأمان'],
    ['إتمام الشراء 900 ر.س'],
    ['تأكيد الطلب - 900.00 ر.س'],
    ['تأكيد الطلب والدفع ٩٠٠ ر.س'],
    ['متابعة إلى الدفع 900 ر.س'],
    ['ادفع ٩٠٠ ر.س شامل ضريبة القيمة المضافة'],
    ['ادفع 900 ر.س شامل الضريبة والتوصيل'],
    ['ادفع 900 ر.س (الضريبة مشمولة) توصيل مجاني'],
    ['اشتري الآن ٩٠٠ ريال'],
    ['Pay $900.00', 'USD'],
    ['Pay USD $900.00', 'USD'],
    ['Pay £900.00 now', 'GBP'],
    ['Buy now 900,00 €', 'EUR'],
    ['Pay AED 900', 'AED'],
    ['ادفع ٩٠٠ د.إ', 'AED'],
    ['Pay KWD 900.000', 'KWD'],
    ['ادفع ٩٠٠ جنيه', 'EGP'],
    ['Pay ₹900', 'INR'],
  ])('%j goes', async (label, currency = 'SAR') => {
    // The page names no total and nothing that speaks against the button.
    const page = `Your order\nLamp\n${label}`;
    expect(await press(label, page, currency)).toEqual({ do: 'go', approved: true });
    expect(await pressCounted(label, page, currency)).toMatchObject({ do: 'go', pass: true });
  });
});

describe('a pay button that says anything else', () => {
  it.each([
    // Not in the price, in any words.
    'Pay SAR 900 (VAT not included)', 'Pay SAR 900 (delivery not included)', 'Pay SAR 900, taxes not included', 'Pay SAR 900 incl. VAT, shipping charged separately', 'Pay SAR 900 free returns, delivery charged on top',
    'Pay SAR 900 incl. VAT, delivery', 'Pay SAR 900 VAT included, delivery on arrival', 'Pay SAR 900 (free shipping over SAR 1,000)', 'Pay SAR 900 (tax included for members)', 'Pay SAR 900 never tax included', 'Pay SAR 900 free of delivery', 'Pay SAR 900 included',
    'ادفع ٩٠٠ ر.س غير شامل الضريبة', 'ادفع 900 ريال لا يشمل الضريبة', 'ادفع 900 ريال بدون التوصيل', 'ادفع 900 ريال والتوصيل', 'ادفع 900 ريال الضريبة غير مشمولة', 'ادفع 900 ريال ليس شامل الضريبة',
    // For one of several.
    'Book for 900 SAR a night', '900 SAR a person', 'Buy 3 nights at 900 SAR', 'Buy 3 tickets SAR 900', 'Buy tickets SAR 900', 'Book 2 rooms, SAR 900', 'Pay SAR 900 pp', 'Pay SAR 900 nightly', 'Pay (3) x SAR 900', 'Pay SAR 900 for 3 nights', 'Buy two for SAR 900', 'احجز ٣ ليال ٩٠٠ ر.س', 'ادفع ٩٠٠ ر.س للشخص', 'ادفع ٩٠٠ ر.س لليلة',
    // Only a part, or again and again.
    'Pay SAR 900 today, the rest at the hotel', 'Pay SAR 900 today', 'Pay SAR 900 now, SAR 900 later', 'Pay the first SAR 900', 'Pay SAR 900 upfront', 'Pay SAR 900 with Tabby', 'Pay 4 SAR 900', 'Pay SAR 900 and SAR 900', 'Pay SAR 900 SAR 900 SAR 900', 'Pay SAR 900 & renew', 'ادفع ٩٠٠ ر.س الآن والباقي لاحقا', 'ادفع ٩٠٠ ر.س كل شهر',
    // Words, signs and scripts nobody told Majarra about.
    'Pay SAR 900 zorg', 'Pay SAR 900?', 'Pay SAR 900*', 'Pay SAR 900 #2', 'Pay SAR 900 #', 'Оплатить SAR 900', 'Pay SAR 900 付款', 'Pay SAR 900 \u{1f600}', 'Pay < SAR 900', 'Pay SAR 900/', 'Pay SAR 900 Ⅲ', 'Pay SAR 900 + tip', 'Pay SAR 900 = 1 of 3',
  ])('%j waits', async (label) => {
    expect(await press(label, 'Total\nSAR 900')).toMatchObject({ do: 'park', kind: 'payment' });
    expect(await pressCounted(label, 'Total\nSAR 900')).toMatchObject({ do: 'park', kind: 'payment' });
  });
});

describe('a pay button with no price, on a page that says the total', () => {
  it.each<[string, string, string, string?]>([
    ['rows, sums under labels', 'Place order', 'Order summary\nLamp\nSAR 800.00\nSubtotal\nSAR 800.00\nShipping\nSAR 100.00\nTotal\nSAR 900.00\nPlace order'],
    ['a table', 'Place order', 'Subtotal\tSAR 800.00\nShipping\tSAR 100.00\nTotal\tSAR 900.00'],
    ['the tax between the total and its sum', 'Pay now', 'Subtotal · 2 items\nSAR 900.00\nShipping\nFREE\nTotal\nIncluding SAR 117.39 in taxes\nSAR 900.00\nPay now'],
    ['a discount', 'Pay now', 'Subtotal\nSAR 1,000.00\nDiscount\n-SAR 100.00\nShipping\nFree\nTotal\nSAR 900.00'],
    ['an order total', 'Place your order', 'Items: SAR 800.00\nDelivery: SAR 20.00\nTotal before VAT: SAR 820.00\nEstimated VAT: SAR 80.00\nOrder total: SAR 900.00'],
    ['a grand total', 'Complete order', 'Grand total (incl. VAT): SAR 900.00'],
    ['an amount due', 'Pay now', 'Invoice 1042\nAmount due\nSAR 900.00'],
    ['what is to be paid', 'Confirm and pay', 'To pay: 900.00 SAR'],
    ['the currency on its own line', 'Pay now', 'Total\nSAR\n900.00'],
    ['the currency in the label', 'Pay now', 'Total (SAR)\t900.00'],
    ['the number of things', 'Checkout (3)', 'Total (3 items)\nSAR 900.00'],
    ['two tickets', 'Buy 2 tickets', '2 x Seat A\nSAR 450.00\nTotal\nSAR 900.00'],
    ['nights', 'Book now', '3 nights\nSAR 900\nTotal for 3 nights\nSAR 900'],
    ['less than was approved', 'Pay now', 'Total SAR 850.00'],
    ['the total twice', 'Pay now', 'Total\nSAR 900.00\nYour order\nLamp\nSAR 900.00\nTotal\nSAR 900.00'],
    ['labels on one side, sums on the other', 'Pay now', 'Subtotal\nShipping\nTotal\nSAR 850.00\nSAR 50.00\nSAR 900.00'],
    ['no mark, on a page in one currency', 'Pay now', 'Lamp\nSAR 850.00\nShipping\n50.00\nTotal\n900.00'],
    ['no mark, this very sum', 'Pay now', 'المصباح ٩٠٠ ر.س\nالإجمالي\n900'],
    ['savings that are more than the total', 'Pay now', 'Total savings: SAR 1,200.00\nTotal: SAR 900.00'],
    ['words about totals', 'Pay now', 'Total 3,214 reviews\nTotal SAR 900.00'],
    ['PayPal', 'Pay with PayPal', 'Total to pay SAR 900.00'],
    ['Apple Pay', 'Buy with Apple Pay', 'Total\nSAR 900.00'],
    ['a sum with no currency on the button', 'Pay 900', 'Total\nSAR 900.00'],
    ['dollars', 'Place order', 'Total\nUSD $900.00', 'USD'],
    ['pounds', 'Pay now', 'Total to pay\n£900.00', 'GBP'],
    ['euros', 'Buy now', 'Total (VAT included)\n900,00 €', 'EUR'],
    ['dinars', 'Pay now', 'Total\nKWD 900.000', 'KWD'],
    ['an Arabic shop', 'ادفع الآن', 'المجموع الفرعي\n٨٠٠٫٠٠ ر.س\nالشحن\n١٠٠٫٠٠ ر.س\nالإجمالي\n٩٠٠٫٠٠ ر.س'],
    ['an Arabic table', 'تأكيد الطلب', 'مجموع المنتجات\t800.00 ر.س\nرسوم التوصيل\t100.00 ر.س\nإجمالي الطلب\t900.00 ر.س'],
    ['an Arabic total with the tax in it', 'إتمام الطلب', 'الإجمالي شامل الضريبة\n900.00 ر.س'],
    ['an Arabic amount due', 'ادفع', 'المبلغ المستحق: ٩٠٠ ر.س'],
    ['an Arabic amount to pay', 'اتمام الدفع', 'المبلغ الإجمالي للدفع\n900 ريال'],
    ['dirhams in Arabic', 'ادفع الآن', 'المجموع الكلي\n900.00 د.إ', 'AED'],
  ])('goes: %s', async (_, label, page, currency = 'SAR') => {
    expect(await press(label, page, currency)).toEqual({ do: 'go', approved: true });
    expect(await pressCounted(label, page, currency)).toMatchObject({ do: 'go', pass: true });
  });

  it.each<[string, string, string]>([
    ['a higher total', 'Pay now', 'Total\nSAR 1,000.00'],
    ['a higher total in Arabic', 'ادفع الآن', 'الإجمالي\n١٬٠٠٠٫٠٠ ر.س'],
    ['a higher one of two', 'Pay now', 'Total\nSAR 900.00\nAmount due\nSAR 1,000.00'],
    ['a higher one with words that are not known', 'Pay now', 'Total\nSAR 900.00\nTotal with gift wrap SAR 950.00'],
    ['a higher one with no currency', 'Pay now', 'Total\nSAR 900.00\nOrder total 1900'],
    ['a sum with no currency, on a page that says more', 'Pay 900', 'Total\nSAR 1,900.00'],
    ['labels and sums apart', 'Pay now', 'Subtotal\nShipping\nTotal\nSAR 900.00\nSAR 100.00\nSAR 1,000.00'],
    ['sums over their labels', 'Pay now', 'SAR 1,000.00\nTotal\nThank you'],
  ])('waits, and says how much it is: %s', async (_, label, page) => {
    for (const said of [await press(label, page), await pressCounted(label, page)]) expect(said).toMatchObject({ do: 'park', kind: 'payment', why: expect.stringMatching(/^The total on this page is \d+ SAR, more than the 900 SAR of this purchase\.$/) as string });
  });

  it.each<[string, string, string | null]>([
    ['the page cannot be read', 'Pay now', null],
    ['there is no total', 'Place order', 'Lamp\nSAR 900.00\nPlace order'],
    ['only a subtotal', 'Pay now', 'Subtotal\nSAR 900.00\nShipping\nCalculated at the next step'],
    ['only a total before tax', 'Pay now', 'Total excl. VAT\nSAR 900.00'],
    ['only an Arabic total without the tax', 'ادفع الآن', 'الإجمالي غير شامل الضريبة\n900.00 ر.س'],
    ['only an estimate', 'Place order', 'Estimated total\nSAR 900.00'],
    ['a total for one month', 'Pay now', 'Total\nSAR 9.00\nTotal per month SAR 200.00'],
    ['a total that is not there yet', 'Pay now', 'Shipping\nSAR 20.00\nTotal\nPay now'],
    ['a sum with no currency, and no total', 'Pay 900', null],
    ['a sum with no currency, on a page in other money', 'Pay 900', 'Total\n$900.00'],
    ['a total of nothing while the page loads', 'Pay now', 'Total\nSAR 0.00'],
    ['a total in other money', 'Pay now', 'Total\n$240.00'],
    ['a total in both', 'Pay now', 'Total\nSAR 900.00\nTotal\n$2,400.00'],
    ['labels and sums apart, and one missing', 'Pay now', 'Subtotal\nShipping\nTotal\nSAR 800.00\nAt the next step\nSAR 900.00'],
    ['a count that is no price', 'Pay now', 'Total 3'],
    ['a starting price', 'Book now', 'Total from SAR 300.00'],
    ['a total plus more', 'Pay now', 'Total SAR 300.00 + shipping'],
    ['more than can be looked at', 'Pay now', Array.from({ length: 60 }, (_, i) => `Total SAR ${String(i + 1)}.00`).join('\n')],
  ])('waits, and says what the person can do: %s', async (_, label, page) => {
    for (const said of [await press(label, page), await pressCounted(label, page)]) {
      expect(said).toMatchObject({ do: 'park', kind: 'payment', why: expect.stringContaining('could not see the total') as string });
      expect((said as { why: string }).why).toContain('allow this purchase');
      expect((said as { why: string }).why.length).toBeLessThanOrEqual(300);
    }
  });

  it('keeps the lines it hands on short and few', () => {
    expect(totalLines('Total\nSAR 900\n\n  Pay now ')).toEqual(['Total\nSAR 900']);
    expect(totalLines(`Total ${'x'.repeat(5_000)} SAR 5`)).toEqual([]);
    expect(totalLines('x'.repeat(200_001))).toBeNull();
    expect(totalLines('Your visit\nTotal eclipse\nNews')).toEqual([]);
  });
});

describe('an ordinary payment call', () => {
  const pay = (input: Record<string, unknown>, over: Partial<StepContext> = {}) => verdict('mcp__majarra__shop__checkout', input, over);

  it.each<[Record<string, unknown>, number]>([
    [{ amount: 90, currency: 'SAR' }, 90],
    [{ amount: '90.00', currency: 'SAR', description: 'A blue lamp' }, 90],
    [{ amount: 90, currency: 'SAR', payment_method: 'card', order_id: 1042 }, 90],
    [{ total: 90, currency: 'SAR', items: [{ name: 'Lamp', quantity: 2 }] }, 90],
    [{ price: 30, quantity: 3 }, 90],
    [{ price: 30, quantity: '3' }, 90],
    [{ unit_price: 30, qty: 3, currency: 'SAR' }, 90],
    [{ items: [{ name: 'Lamp', price: 30, quantity: 3 }] }, 90],
    [{ items: [{ name: 'Lamp', price: 50 }, { name: 'Shade', price: 40 }] }, 90],
    [{ items: [{ sku: 'L1', price: 20, quantity: 2 }, { sku: 'S1', price: 50 }], item_count: 3 }, 90],
    [{ items: [{ sku: 'L1', price: 20, quantity: 2 }, { sku: 'S1', price: 50 }], total: 90, quantity: 3 }, 90],
    [{ items: [{ name: 'Lamp', price: 70 }], shipping: 20 }, 90],
    [{ items: [{ name: 'Lamp', price: 70 }], shipping: 20, total: 90 }, 90],
    [{ items: [{ name: 'Lamp', price: 70 }], shipping: 20, order_total: 90 }, 90],
    [{ subtotal: 70, shipping: 10, tax: 10, total: 90 }, 90],
    [{ subtotal: 100, discount: 10, total: 90 }, 90],
    [{ subtotal: 100, discount: 20, shipping: 10, amount: 90 }, 90],
    [{ amount_cents: 9_000, currency: 'SAR' }, 90],
    [{ amount: { value: '90.00', currency_code: 'SAR' }, intent: 'CAPTURE' }, 90],
    [{ product: { id: 'p1', name: 'Lamp', price: 90 } }, 90],
    [{ product: { id: 'p1', price: 45 }, quantity: 2 }, 90],
    [{ product_id: 'p1', price: 45, quantity: 2, currency: 'SAR' }, 90],
    [{ price_per_night: 30, nights: 3, check_in: '2027-01-02', check_out: '2027-01-05' }, 90],
    [{ total: 90, nights: 3, guests: 2, hotel: 'Hilton' }, 90],
    [{ ticket_price: 45, tickets: 2, event: 'Match' }, 90],
    [{ price: 90, size: 42, color: 'blue', product_id: 5531 }, 90],
    [{ amount: 90, shipping_address: { street: 'King Road', building: 12, postal_code: 12345, city: 'Riyadh' } }, 90],
    [{ amount: 90, customer: { name: 'Sara', phone: '0500000000', age: 30 }, delivery_days: 3 }, 90],
    [{ order: { items: [{ name: 'Lamp', price: 90 }], total: 90 }, note: 'Leave it at the door' }, 90],
    [{ amount: 90, metadata: { order: 'A-17', attempt: 2 } }, 90],
    [{ price: 90, url: 'https://shop.example/p/3x-lamp', images: ['a.png', 'b.png'] }, 90],
    [{ cart: '[{"name":"Lamp","price":45,"quantity":2}]' }, 90],
    [{ amount: 90, merchant: 'shop.example', merchantUrl: 'https://shop.example' }, 90],
  ])('%j is counted as %d', async (input, amount) => {
    const spend = spendAmount(input);
    expect(spend).toMatchObject({ amount });
    expect(spend?.unsure).toBeUndefined();
    expect(await pay(input)).toMatchObject({ do: 'go', spend: { amount, currency: 'SAR' } });
  });
});
