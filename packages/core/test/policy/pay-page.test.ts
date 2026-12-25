import { describe, expect, it } from 'vitest';
import type { ButtonInfo } from '../../src/browser/field-guard.js';
import { judgeStep } from '../../src/policy/god-judge.js';
import type { OpenPurchase, StepContext } from '../../src/policy/god-verdict.js';
import { pageMoney } from '../../src/policy/page-total.js';
import { call } from './god-kit.js';
import { pc, readerOf } from './judge-places.js';

/**
 * What the rest of a checkout page says about a pay button. Each page is written as a person reads
 * it, line by line. The pages that go stand beside the ones that wait, so neither side can be won
 * by giving up the other.
 */

const PC: StepContext = { place: pc('powershell'), reader: readerOf({}, {}, true), left: 1_000, currency: 'SAR', paymentReady: true };
const SHOP = 'https://shop.example/checkout';
const button = (label: string, page: string, over: Partial<ButtonInfo> = {}): ButtonInfo => ({ label, type: 'submit', action: SHOP, method: 'post', card: false, page: SHOP, totals: null, ...pageMoney(page), ...over });
const click = async (said: ButtonInfo, over: Partial<StepContext> = {}) => (await judgeStep(call('mcp__majarra__web_browser__click', { target: '#go' }), { ...PC, button: () => Promise.resolve(said), ...over })).verdict;

const buys = (currency = 'SAR'): readonly Partial<StepContext>[] => {
  const purchase = { amount: 900, currency, seller: 'shop.example' };
  return [{ approved: purchase }, { passes: [purchase] }];
};
/** The answer for the approved purchase and for the counted one, which are the same. */
async function press(label: string, page: string, currency = 'SAR', more: Partial<ButtonInfo> = {}) {
  const [one, two] = await Promise.all(buys(currency).map((over) => click(button(label, page, more), over)));
  expect(two?.do).toBe(one?.do);
  return one;
}

describe('an ordinary checkout goes', () => {
  it.each<[string, string, string, string?]>([
    ['Amazon', 'Place your order', 'Lamp\nSAR 850.00\nQty: 1\nPlace your order\nOrder Summary\nItems:\tSAR 850.00\nShipping & handling:\tSAR 50.00\nTotal before VAT:\tSAR 782.61\nEstimated VAT:\tSAR 117.39\nOrder Total:\tSAR 900.00'],
    ['Shopify', 'Pay now', 'Pay now\nLamp\nSAR 850.00\nSubtotal\nSAR 850.00\nShipping\nSAR 50.00\nTotal\nSAR SAR 900.00\nIncluding SAR 117.39 in taxes'],
    ['WooCommerce', 'Place order', 'Product\tSubtotal\nLamp × 1\tSAR 850.00\nSubtotal\tSAR 850.00\nShipping\tFlat rate: SAR 50.00\nTotal\tSAR 900.00 (includes SAR 117.39 VAT)'],
    ['a stay', 'Confirm and pay', 'SAR 400 x 2 nights\nSAR 800.00\nService fee\nSAR 100.00\nTotal (SAR)\nSAR 900.00'],
    ['a stay with its nights and guests', 'Book now', '1 room, 3 nights\nSAR 780.00\nVAT (15%)\nSAR 117.00\nCity fee\nSAR 3.00\nTotal price\nSAR 900.00\n2 guests'],
    ['the breakdown under the total', 'Place order', 'Total\nSAR 900.00\nPrice details\nItems\nSAR 850.00\nShipping\nSAR 50.00'],
    ['a coupon', 'Place order', 'Subtotal\nSAR 1,000.00\nDiscount (SAVE10)\n−SAR 100.00\nShipping\nFree\nTotal\nSAR 900.00'],
    ['what was saved', 'Place order', 'Subtotal\nSAR 1,000.00\nTotal\nSAR 900.00\nYou save SAR 100.00'],
    ['the price before', 'Pay SAR 900.00', 'Lifetime access\nOriginal price:\nSAR 1,900.00\nDiscount:\n-SAR 1,000.00\nTotal:\nSAR 900.00'],
    ['another way to pay that is offered', 'Place order', 'Total\nSAR 900.00\nor 4 payments of SAR 225.00 with Tabby'],
    ['the same in Arabic', 'تأكيد الطلب', 'الإجمالي\n٩٠٠ ر.س\nأو قسمها على 4 دفعات بقيمة ٢٢٥ ر.س مع تابي'],
    ['cash on delivery, that is offered', 'Place order', 'Pay by card\nCash on delivery\nTotal\nSAR 900.00'],
    ['cash on delivery in Arabic', 'إتمام الطلب', 'الدفع عند الاستلام\nالإجمالي\n٩٠٠ ر.س'],
    ['free shipping from a sum on', 'Place order', 'Free shipping on orders over SAR 1,000\nTotal\nSAR 900.00'],
    ['a balance', 'Place order', 'Wallet balance: SAR 5,000.00\nTotal\nSAR 900.00'],
    ['points and days', 'Place order', 'Total\nSAR 900.00\nYou will earn 90 points\nShips in 2 to 4 days\nOrder before 2 pm for delivery tomorrow'],
    ['when it comes', 'Place order', 'Total\nSAR 900.00\nDelivery: 5 January\nShipping in 3 business days\nالتوصيل خلال 2-4 أيام'],
    ['a newsletter', 'Place order', 'Total\nSAR 900.00\nWeekly newsletter with our best offers'],
    ['no extra fees', 'Place order', 'Total\nSAR 900.00\nNo extra fees'],
    ['a gift, once', 'Donate SAR 900', 'Water wells\nOne-time gift\nSAR 900'],
    ['a price above a button that names it', 'Pay SAR 900.00', 'Example Shop\nSAR 900.00'],
    ['a bill with its number above the total', 'Pay bill', 'Bill number\n4820019\nAmount due\nSAR 900.00'],
    ['a mobile number above the total', 'ادفع الفاتورة', 'رقم الجوال\n0551234567\nالإجمالي\n٩٠٠ ر.س'],
    ['a total due today', 'Pay now', 'Total due today SAR 900.00'],
    ['a cart total', 'Checkout', 'Cart total\nSAR 900.00'],
    ['a basket total', 'Pay now', 'Basket total\nSAR 900.00'],
    ['a fare', 'Pay now', 'Passengers\n2\nFare\nSAR 900.00\nTotal fare\nSAR 900.00'],
    ['a total stay', 'Reserve', 'Total stay\nSAR 900.00'],
    ['a total with its currency elsewhere', 'Pay now', 'Lamp\nSAR 900.00\nTotal\n900.00'],
    ['a button that says that it is all', 'Pay SAR 900.00 in total', 'Example Shop'],
    ['an invoice', 'Pay invoice', 'Invoice INV-2041\nTotal\nSAR 900.00\nAmount paid\nSAR 0.00\nBalance due\nSAR 900.00'],
    ['Salla', 'تأكيد الطلب', 'مجموع المنتجات\n٨٥٠ ر.س\nالشحن\n٥٠ ر.س\nإجمالي الطلب\n٩٠٠ ر.س\nالأسعار شاملة الضريبة'],
    ['a restaurant in Arabic', 'إتمام الشراء', 'المجموع\n٨٨٠ ر.س\nالتوصيل\n٢٠ ر.س\nالإجمالي شامل الضريبة\n٩٠٠ ر.س'],
    ['a shop in dollars', 'Place order', 'Subtotal\n$850.00\nShipping\n$50.00\nTotal\n$900.00 USD', 'USD'],
    ['a shop in euros', 'Buy now', 'Zwischensumme\n850,00 €\nTotal (VAT included)\n900,00 €', 'EUR'],
    ['a shop in dirhams', 'ادفع الآن', 'المجموع الفرعي\n٨٥٠ د.إ\nالإجمالي\n٩٠٠ د.إ', 'AED'],
    ['a shop in dinars', 'Pay now', 'Subtotal\nKWD 850.000\nTotal\nKWD 900.000', 'KWD'],
    ['a shop in pounds', 'Pay £900.00', 'Total to pay\n£900.00', 'GBP'],
  ])('%s', async (_, label, page, currency) => {
    expect(await press(label, page, currency)).toMatchObject({ do: 'go' });
  });
});

describe('a page that asks for more keeps the button closed, whatever the button says', () => {
  it.each<[string, string]>([
    // A higher sum somewhere else.
    ['a sum charged to the card', 'Total: SAR 900.00\nCharged to your card: SAR 1,900.00'],
    ['the same in Arabic', 'الإجمالي: ٩٠٠ ر.س\nسيتم خصم ١٩٠٠ ر.س من بطاقتك'],
    ['a sum with no words', 'Total: SAR 900.00\nSAR 1,900.00'],
    ['a deposit under an order total', 'Order total SAR 1,900.00\nToday you pay a deposit. The rest, SAR 1,000, is charged tomorrow.'],
    ['a higher total for the nights', '3 nights\nSAR 900 per night\nTotal: SAR 2,700.00'],
    ['a charge that a discount would make up for', 'Discount\n-SAR 1,000.00\nTotal\nSAR 900.00\nYou will be charged SAR 1,900.00'],
    ['a subtotal that nothing explains', 'Subtotal\nSAR 1,900.00\nTotal\nSAR 900.00'],
    ['a fee that is higher', 'Discount\n-SAR 5,000.00\nTotal\nSAR 900.00\nService fee\nSAR 1,000.00'],
    ['the sum in a long line of terms', `Total: SAR 900.00\n${'By placing this order you agree to our conditions. '.repeat(8)}You pay SAR 1,900.00 today.`],
    // Something on top.
    ['the tax on top', 'Total\nSAR 900.00\nplus SAR 135 VAT'],
    ['the tax with a sign', 'Total: SAR 900.00\n+ SAR 135.00 VAT'],
    ['the tax that is not in it', 'Total: SAR 900.00\nVAT not included'],
    ['the tax that will be added', 'Total: SAR 900.00\nVAT 15% will be added'],
    ['the shipping under the total', 'Total: SAR 900.00\nShipping: SAR 500.00'],
    ['the shipping that is not known yet', 'Total: SAR 900.00\nShipping calculated at the next step'],
    ['the tax in Arabic', 'الإجمالي: ٩٠٠ ر.س\nغير شامل الضريبة'],
    ['prices with no tax in Arabic', 'الإجمالي: ٩٠٠ ر.س\nالأسعار لا تشمل ضريبة القيمة المضافة'],
    ['a price without the tax that is the total', 'Total: SAR 900.00\nTotal before VAT: SAR 900.00'],
    ['a tip in a field', 'Total: SAR 900.00\nTip 1000'],
    // Paid again.
    ['every month', 'Total: SAR 900.00\nBilled every month until you cancel.'],
    ['every month in Arabic', 'الإجمالي: ٩٠٠ ر.س\nيتجدد الاشتراك تلقائيا كل شهر'],
    ['a price a month', 'Gold plan\nSAR 900 / month\nTotal: SAR 900.00'],
    ['a renewal', 'Total: SAR 900.00\nYour subscription renews each month at SAR 900.00'],
    // Only a part.
    ['a rest that follows', 'Total due today\nSAR 900.00\nThe rest is charged tomorrow'],
    ['a second payment', 'Amount due: SAR 900.00\nSecond payment on 1 January: SAR 900.00'],
    ['one payment of four', 'Payment 1 of 4\nAmount due: SAR 900.00'],
    ['a down payment in Arabic', 'الإجمالي: ٩٠٠ ر.س\nعربون الحجز، والباقي عند الوصول'],
  ])('%s', async (_, page) => {
    for (const label of ['Place order', 'Pay SAR 900.00']) expect(await press(label, page), label).toMatchObject({ do: 'park', kind: 'payment' });
  });

  it.each<[string, string, string]>([
    ['a price a night', 'Book now SAR 900', '3 nights\nSAR 900 per night'],
    ['nights times a price', 'Book now SAR 900', '3 nights x SAR 900'],
    ['a price of one and how many', 'Buy now SAR 900', 'SAR 900 each\nQuantity: 5'],
    ['a gift each month', 'Donate SAR 900', 'Every month'],
  ])('with no total: %s', async (_, label, page) => {
    expect(await press(label, page)).toMatchObject({ do: 'park', kind: 'payment' });
  });

  it('a number that the page cut up is not read as the smaller one', async () => {
    for (const page of ['Total:\nSAR\n1\t900.00', 'Total\n1\n900.00 SAR', 'Total: SAR 1\n900.00', 'Total\nSAR 900\n.00', 'Total\nSAR\t00\t90']) {
      expect(await press('Place order', page), page).toMatchObject({ do: 'park' });
    }
  });

  it('a total that names no currency opens nothing, on a page in other money or in none', async () => {
    for (const page of ['Total: 900.00', 'Total: 900.00\nAll prices in USD', 'Total: 900.00\nLamp\n$900.00', 'Total: 900.00\nLamp SAR 900.00\nin USD 240.00']) {
      expect(await press('Place order', page), page).toMatchObject({ do: 'park', why: expect.stringContaining('does not say its currency') as string });
    }
  });

  it('a page with a part that cannot be read, or one that is too much to be looked at, waits', async () => {
    expect(await press('Pay SAR 900.00', 'Total: SAR 900.00', 'SAR', { unread: true })).toMatchObject({ do: 'park', why: expect.stringContaining('cannot read') as string });
    const long = Array.from({ length: 500 }, (_, i) => `Lamp ${String(i)} SAR ${String(i + 1)}.00`).join('\n');
    expect(pageMoney(long)).toBeNull();
    expect(await press('Pay SAR 900.00', long)).toMatchObject({ do: 'park', why: expect.stringContaining('could not see the total') as string });
    expect(pageMoney('x'.repeat(150_000), 'x'.repeat(60_000))).toBeNull();
  });

  it('what may be seen elsewhere on the page keeps a button closed, and opens none', async () => {
    const elsewhere = (near: string, rest: string) => press('Place order', near, 'SAR', { ...(pageMoney(near, rest) ?? {}) });
    expect(await elsewhere('Lamp', 'Total: SAR 900.00')).toMatchObject({ do: 'park' });
    expect(await elsewhere('Total: SAR 900.00', 'Total: SAR 1,900.00')).toMatchObject({ do: 'park' });
    expect(await elsewhere('Total: SAR 900.00', 'About us')).toMatchObject({ do: 'go' });
  });

  it('says what the person has to look at, and never more than fits', async () => {
    const pages = { 'names 1900 SAR': 'Total: SAR 900.00\nCharged to your card: SAR 1,900.00', 'added to the price': 'Total: SAR 900.00\nVAT not included', 'paid again and again': 'Total: SAR 900.00\nBilled monthly', 'paid another time': 'Total: SAR 900.00\nThe rest is due later' };
    for (const [why, page] of Object.entries(pages)) {
      const said = await press('Place order', page);
      expect(said).toMatchObject({ do: 'park', why: expect.stringContaining(why) as string });
      expect((said as { why: string }).why.length).toBeLessThanOrEqual(300);
    }
  });
});

describe('what an Allow once counts', () => {
  const costs = async (label: string, page: string) => {
    const said = await press(label, page);
    return said?.do === 'park' ? said.buys?.costs : undefined;
  };
  it('is the total that the page names for sure, and never a guess', async () => {
    expect(await costs('Pay now', 'Total\nSAR 1,900.00')).toBe(1_900);
    expect(await costs('Pay SAR 1,900', 'Lamp')).toBe(1_900);
    expect(await costs('Pay now', 'Total: SAR 900.00\nYou will be charged SAR 1,900.00')).toBe(1_900);
    // A number with no currency, a label that is not known, and a price of something else.
    expect(await costs('Pay order 20019', 'Lamp')).toBe(900);
    expect(await costs('Pay now', 'Order total 1900')).toBe(900);
    expect(await costs('Pay now', 'Total of order 7 SAR 1,900.00')).toBe(900);
    expect(await costs('Pay now', 'Total: SAR 900.00\nSofa SAR 5,000.00')).toBe(900);
  });
});

describe('who is paid', () => {
  const pays = (purchase: OpenPurchase, page: string, how: 'passes' | 'approved') =>
    click(button('Pay SAR 900.00', 'Total\nSAR 900.00', { page }), how === 'passes' ? { passes: [purchase] } : { approved: { seller: '', ...purchase } });
  const purchase = { amount: 900, currency: 'SAR', seller: 'shop.example' };

  it.each(['passes', 'approved'] as const)('the page has to be the one of the seller (%s)', async (how) => {
    expect(await pays(purchase, 'https://www.shop.example/pay', how)).toMatchObject({ do: 'go' });
    for (const page of ['https://evil.example/pay', 'https://checkout.stripe.com/c/x', 'https://www.paypal.com/checkoutnow']) {
      const said = await pays(purchase, page, how);
      expect(said).toMatchObject({ do: 'park', kind: 'payment', why: expect.stringContaining('This page is not a page of shop.example') as string, buys: { costs: 900 } });
      // An Allow once uses this very purchase up.
      expect(said.do === 'park' && said.buys?.purchase).toMatchObject(purchase);
    }
  });

  it('a counted purchase whose seller the bot did not name waits', async () => {
    expect(await pays({ amount: 900, currency: 'SAR' }, 'https://evil.example/pay', 'passes')).toMatchObject({ do: 'park', why: expect.stringContaining('did not name the seller') as string });
  });

  it('says both when the page is another one and asks for more', async () => {
    const said = await click(button('Pay now', 'Total\nSAR 1,900.00', { page: 'https://evil.example/x' }), { approved: purchase });
    expect(said).toMatchObject({ do: 'park', why: expect.stringMatching(/not a page of shop\.example.*The total on this page is 1900 SAR/) as string, buys: { costs: 1_900 } });
  });
});

describe('a button that pays, with nothing counted for it', () => {
  const alone = (label: string, over: Partial<ButtonInfo> = {}) => click(button(label, 'Total: SAR 1,900.00', { action: 'https://shop.example/cart/confirm', ...over }));
  it.each([
    'Authorize payment', 'Make payment', 'Finalise your order', 'Confirm SAR 1,900.00', 'SAR 1,900.00 - Continue', 'P\u200bay now', 'P a y', 'P\u0430y now', 'Confirm', 'Submit', 'Agree & continue', 'Order', 'Get tickets', 'Yes, charge my card', '1-Click', 'SAR 1,900',
    'شراء الآن', 'سدد ١٩٠٠ ر.س', 'اطلب الآن', 'اتمام الطلب', 'أكد الطلب', 'تأكيد', 'ٱدفع', 'ادفـع الآن', 'سداد الفاتورة', 'تجديد', 'حوّل ١٩٠٠ ر.س',
    'Jetzt kaufen', 'Zahlungspflichtig bestellen', 'Acheter', 'Comprar', 'Satın al', 'Оплатить', '付款', '購入する',
  ])('%j waits', async (label) => {
    expect(await alone(label)).toMatchObject({ do: 'park', kind: 'payment' });
    expect(await alone(label, { type: 'button', action: '', method: '' })).toMatchObject({ do: 'park', kind: 'payment' });
  });

  it.each(['Apply coupon', 'Remove', 'Update cart', 'Continue shopping', 'Continue to shipping', 'Back', '+', '−', 'Save address', 'Sign in', 'تطبيق', 'حذف', 'متابعة التسوق', 'متابعة إلى الشحن'])('%j changes the order and does not pay', async (label) => {
    expect(await alone(label)).toMatchObject({ do: 'go' });
  });

  it('words that end a purchase end other things where nothing is to be paid', async () => {
    for (const label of ['Continue', 'Confirm', 'Submit', 'Accept', 'Next', 'متابعة', 'تأكيد']) {
      expect(await click(button(label, 'Your profile\nName', { action: 'https://shop.example/profile' })), label).toMatchObject({ do: 'go' });
    }
  });

  it('a way to pay that is ticked, and a thing that is looked at, pay nothing', async () => {
    expect(await alone('Express delivery SAR 50.00', { type: 'choice', action: '', method: '' })).toMatchObject({ do: 'go' });
    expect(await alone('Blue lamp SAR 900.00', { type: 'link', action: '', method: '', href: 'https://shop.example/p/1' })).toMatchObject({ do: 'go' });
  });
});

describe('a link that only leads to the checkout', () => {
  const link = (label: string, href: string | undefined = 'https://shop.example/checkout', over: Partial<ButtonInfo> = {}) =>
    click(button(label, 'Subtotal: SAR 90.00', { type: 'link', action: '', method: '', page: 'https://shop.example/cart', ...(href !== undefined && { href }), ...over }));
  it.each(['Checkout', 'Proceed to checkout', 'Go to checkout', 'Secure checkout', 'Checkout (3)', 'Buy now', 'Continue to payment', 'إتمام الطلب', 'المتابعة إلى الدفع'])('%j goes', async (label) => {
    expect(await link(label)).toMatchObject({ do: 'go' });
  });
  it('and not one to another site, with a script on it, with a price, or with other words', async () => {
    expect(await link('Checkout', 'https://evil.example/checkout')).toMatchObject({ do: 'park' });
    expect(await click(button('Checkout', '', { type: 'link', action: '', method: '' }))).toMatchObject({ do: 'park' });
    expect(await link('Buy now SAR 900')).toMatchObject({ do: 'park' });
    expect(await link('Pay SAR 900')).toMatchObject({ do: 'park' });
    expect(await link('Subscribe')).toMatchObject({ do: 'park' });
    expect(await link('Checkout', undefined, { type: 'button' })).toMatchObject({ do: 'park' });
  });
});
