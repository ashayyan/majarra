import { describe, expect, it } from 'vitest';
import type { ButtonInfo } from '../../src/browser/field-guard.js';
import { judgeStep } from '../../src/policy/god-judge.js';
import type { StepContext } from '../../src/policy/god-verdict.js';
import { opensButton, opensTool } from '../../src/policy/pay-pass.js';
import { spendAmount } from '../../src/policy/spend-amount.js';
import { call } from './god-kit.js';
import { pc, readerOf } from './judge-places.js';

/** What is really paid: the fees on top of a total, and the price a button says in the ways shops write it. */

const approved = { amount: 900, currency: 'SAR', seller: 'shop.example' };
const PC: StepContext = { place: pc('powershell'), reader: readerOf({}, {}, true), left: 100, currency: 'SAR', passOpen: false, paymentReady: true };
const judged = async (input: unknown, over: Partial<StepContext> = {}, tool = 'mcp__majarra__shop__checkout') => (await judgeStep(call(tool, input), { ...PC, ...over })).verdict;

describe('an approved sum and what stands next to it', () => {
  const opens = (input: Record<string, unknown>): boolean => opensTool(approved, 'majarra/bank', { currency: 'SAR', merchant: 'shop.example', ...input }, 'SAR');

  it.each<[string, Record<string, unknown>]>([
    ['an item total and delivery', { item_total: 900, delivery_fee: 800 }],
    ['a cart total and a tip', { cart_total: 900, tip: 850 }],
    ['a line total, shipping and tax', { line_total: 900, shipping: 400, tax: 400 }],
    ['an order total and a tip', { order_total: 900, tip: 500 }],
    ['a total and a tip', { total: 900, tip: 500 }],
    ['fees in a list', { order_total: 900, fees: [{ name: 'delivery', amount: 800 }] }],
    ['fees by name in one field', { cart_total: 900, fees: { delivery: 500, service: 300 } }],
    ['bare numbers as fees', { item_total: 900, fees: [500, 300] }],
    ['a fee inside a part of the order', { order_total: 900, details: { delivery_fee: 500 } }],
    ['a fee beside an order that has its own total', { order: { total: 900 }, tip: 500 }],
    ['a fee that is written as words', { item_total: 900, delivery_fee: '800 riyals' }],
    ['a fee in Arabic digits', { item_total: 900, delivery_fee: '٨٠٠' }],
    ['a fee with a thousands mark', { item_total: 900, delivery_fee: '1,000' }],
    ['a fee in small money', { item_total: 900, delivery_fee_halalas: 80_000 }],
    ['a small fee', { item_total: 900, tax: 0.01 }],
    ['parts that make more than the order total', { subtotal: 900, shipping: 100, order_total: 900 }],
    ['one of several payments', { amount: 900, installments: 12 }],
    ['a sum that is paid every month', { amount: 900, interval: 'month' }],
    ['a sum with no end', { amount: 900, recurring: true }],
  ])('stays closed: %s', (_, input) => expect(opens(input)).toBe(false));

  it.each<[string, Record<string, unknown>]>([
    ['the whole total with the tax in it', { grand_total: 900, tax: 117 }],
    ['what is due, with the tip in it', { amount_due: 900, tip: 100 }],
    ['a total with its fees', { total: 900, shipping: 50, service_fee: 10 }],
    ['parts that make the order total', { subtotal: 800, shipping: 60, tax: 40, order_total: 900 }],
    ['parts that make the amount', { subtotal: 800, shipping: 60, tax: 40, amount: 900 }],
    ['an order total with no fee', { order_total: 900, tip: 0 }],
    ['small money', { total_halalas: 90_000 }],
  ])('opens: %s', (_, input) => expect(opens(input)).toBe(true));

  it('counts the whole of it against the cap', async () => {
    expect(await judged({ currency: 'SAR', item_total: 60, delivery_fee: 30 })).toMatchObject({ do: 'go', spend: { amount: 90 } });
    expect(await judged({ currency: 'SAR', item_total: 90, delivery_fee: 80 })).toMatchObject({ do: 'park', kind: 'payment' });
    expect(await judged({ currency: 'SAR', item_total: 90, delivery_fee: 80 }, { approved: { ...approved, amount: 90, seller: 'shop' } })).toMatchObject({ do: 'park' });
  });
});

describe('spendAmount with something on top', () => {
  it.each<[unknown, number]>([
    [{ amount: 900, tip: 100 }, 1000],
    [{ amount: 90, service_charge: 80 }, 170],
    [{ price: 90, shipping_cost: 80 }, 170],
    [{ price: 90, delivery_price: 80 }, 170],
    [{ item_total: 90, tax_total: 10, shipping_total: 5 }, 105],
    [{ amount: 90, charges: { delivery: 80 } }, 170],
    [{ amount: 90, fees: [{ amount: 50 }, { amount: 30 }] }, 170],
    [{ total: 90, tip: 80 }, 170],
    [{ total: 90, tax: 10 }, 90],
    [{ unit_price: 45, quantity: 2, line_total: 90 }, 90],
    [{ amount: { value: 90, breakdown: { item_total: { value: 70 }, shipping: { value: 15 }, tax_total: { value: 5 } } } }, 90],
    [{ delivery: { fee: 80, address: { street_number: 12, zip: 12345 } }, amount: 90 }, 170],
    [{ amount: 90, tax_id: 3001, delivery_time: 45, shipping_zip: 12345 }, 90],
  ])('%j', (input, amount) => expect(spendAmount(input)).toEqual({ amount, currency: null }));

  it.each<[unknown, number]>([
    [{ amount: 90, delivery_fee: '٨٠' }, 170],
    [{ amount: '٩٠' }, 90],
    [{ amount: '1.250,50' }, 1250.5],
    [{ amount: '1 250' }, 1250],
    [{ amount: 90, delivery_fee: 'SAR 80' }, 170],
    [{ amount: 90, delivery_fee: '80 riyals' }, 170],
    [{ item_total: 90, tax_rate: 0.15 }, 90],
    [{ amount: 75, installments: 12 }, 900],
    [{ amount: 90, billing_cycle: 'monthly' }, 90],
    [{ amount: 90, 'رسوم التوصيل': 80 }, 90],
    [{ total_excl_vat: 90 }, 90],
    [{ adult_price: 90, child_price: 50 }, 140],
    [{ amount_minor: 9_000, currency: 'JPY' }, 90],
  ])('is not sure of %j', (input, amount) => expect(spendAmount(input)).toMatchObject({ amount, unsure: expect.any(String) as string }));

  it.each([{ amount: 90, installments: 1 }, { amount: 90, recurring: false }, { amount: 90, interval: 'once' }, { amount: 90, payment_method: 'card' }, { amount: 90, shipping: 'express' }])('is sure of %j', (input) =>
    expect(spendAmount(input)).toEqual({ amount: 90, currency: null }));

  it('a subscription waits, whatever its first payment is', async () => {
    expect(await judged({ amount: 5, currency: 'SAR' }, {}, 'mcp__majarra__shop__create_subscription')).toMatchObject({ do: 'park', kind: 'payment' });
  });
});

describe('the price on a pay button', () => {
  const opens = (label: string, over: Partial<typeof approved> = {}): boolean => opensButton({ ...approved, ...over }, 'https://shop.example/checkout', label);

  it.each([
    'Pay now', 'Place order', 'ادفع الآن', 'Pay SAR 900', 'Pay SAR 900.00', 'Pay 900 SAR', 'Pay SAR900', 'Pay SR 900', 'Pay S.R. 900', 'Pay SR900.00', 'Pay 900', 'Pay 900 riyals', 'Pay 900 Saudi riyals',
    'ادفع ٩٠٠ ر.س', 'ادفع ٩٠٠٫٠٠ ر.س.', 'ادفع ۹۰۰ ريال', 'ادفع 900 ريال سعودي', 'Pay ﷼ 900', 'Pay ⃁ 900', 'PAY SAR 900.00 NOW', 'Pay now\nSAR 900.00', 'Pay SAR 900\nPay SAR 900 securely',
    'Place order (3 items) SAR 900', 'Pay SAR 900 (incl. 15% VAT)', 'Pay SAR 900 including shipping', 'ادفع ٩٠٠ ر.س شامل الضريبة', 'Pay SAR 900 with Visa ending in 4242', 'Pay SAR 900 with Visa •••• 4242', 'Pay SAR 900 →', 'Pay SAR 9\u200b00',
  ])('opens on %j', (label) => expect(opens(label)).toBe(true));

  it.each([
    'Pay SR 1900', 'Pay SR1,900', 'Pay ١٩٠٠ ر.س', 'Pay ١٬٩٠٠ ر.س', 'ادفع ۱۹۰۰ ریال', 'Pay SAR 900 + 1000 shipping', 'Pay 1900', 'Pay 1900 riyal', 'Pay Rs 1900', 'Pay 1,900 SAR', 'Pay 1 900 SAR', 'Pay 1.900,00 SAR', 'Pay ﷼1900',
    'Pay SAR 1,900.00 SAR 900', 'Pay SAR 900.50', 'Pay SAR 90,000',
    // Another currency.
    'Pay $900', 'Pay US$ 900', 'Pay 900 USD', 'Pay 900 rupees', 'Pay Rs 900', 'Pay 900 dollars', 'Pay 900 Omani riyal', 'ادفع ٩٠٠ ريال عماني', 'Pay SAR 900 USD', 'Pay KWD 900',
    // More than it says.
    'Pay from SAR 900', 'Starting at SAR 900', 'Pay SAR 900 x 3', 'Pay 3 x SAR 900', 'Pay SAR 900 × 3', 'Pay SAR 900 x3', 'Pay SAR 900 / month', 'Pay SAR 900/mo', 'Pay SAR 900 per month', 'Pay SAR 900 monthly', 'Pay 3 payments of SAR 900', 'Pay SAR 900 each',
    'Pay SAR 900 deposit', 'Pay SAR 900 in instalments', 'Pay SAR 900 today, then SAR 900 a month', 'Pay SAR 900 + shipping', 'Pay SAR 900 plus VAT', 'Pay SAR 900 excl. VAT', 'Pay SAR 900 and delivery', 'Pay SAR 900+', 'Pay ~SAR 900', 'Pay about SAR 900',
    'ادفع ٩٠٠ ر.س شهريا', 'ادفع ٩٠٠ ر.س / شهر', 'ادفع ٩٠٠ ر.س + التوصيل', 'ابتداء من ٩٠٠ ر.س', 'ادفع ٩٠٠ ر.س على أقساط', 'اشتراك ٩٠٠ ر.س', 'Subscribe', 'Subscribe for SAR 900', 'Buy now, pay later', 'Pay monthly',
    // A number it cannot read.
    'Pay SAR 1.9k', 'Pay 2 thousand SAR', 'Pay two thousand riyals', 'ادفع ألف ريال', 'Pay SAR 19OO', 'Pay 900SARx', 'Pay SAR 900½', 'Pay 1.2.3.4 SAR', 'Pay SAR 900 15% VAT', 'Pay in SAR',
  ])('stays closed on %j', (label) => expect(opens(label)).toBe(false));

  it('knows the ways other money is written', () => {
    expect(opens('Pay $900.00', { currency: 'USD' })).toBe(true);
    expect(opens('Pay US$900', { currency: 'USD' })).toBe(true);
    expect(opens('Pay US$900', { currency: 'CAD' })).toBe(false);
    expect(opens('Pay 900,00 €', { currency: 'EUR' })).toBe(true);
    expect(opens('Pay 1.900,00 €', { currency: 'EUR', amount: 1900 })).toBe(true);
    expect(opens('ادفع ٩٠٠ د.إ', { currency: 'AED' })).toBe(true);
    expect(opens('Pay ₹1,23,456', { currency: 'INR', amount: 123_456 })).toBe(true);
    expect(opens('Pay KWD 900.000', { currency: 'KWD' })).toBe(true);
    expect(opens('Pay KWD 900.000', { currency: 'KWD', amount: 900_000 })).toBe(false);
  });
});

describe('a purchase the cap counted opens the button of its own sum', () => {
  const press = async (label: string): Promise<string> => {
    const button: ButtonInfo = { label, type: 'submit', action: '/pay', method: 'post', card: true, page: 'https://shop.example/checkout' };
    return (await judged({ target: '#pay' }, { passOpen: true, passes: [{ amount: 30, currency: 'SAR' }], button: () => Promise.resolve(button) }, 'mcp__majarra__web_browser__click')).do;
  };
  it('and no other', async () => {
    expect(await press('Pay now')).toBe('go');
    expect(await press('Pay SR 30')).toBe('go');
    expect(await press('Pay SR 1900')).toBe('park');
    expect(await press('Pay SAR 30 + shipping')).toBe('park');
  });
});
