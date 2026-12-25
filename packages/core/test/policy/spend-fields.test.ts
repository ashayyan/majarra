import { describe, expect, it } from 'vitest';
import { judgeStep } from '../../src/policy/god-judge.js';
import type { StepContext } from '../../src/policy/god-verdict.js';
import { spendAmount } from '../../src/policy/spend-amount.js';
import { call } from './god-kit.js';
import { pc, readerOf } from './judge-places.js';

/**
 * Every field of a payment is either read, or known to say nothing about the price, or the step
 * waits and names the field. The calls that go stand beside the ones that wait.
 */

const PC: StepContext = { place: pc('powershell'), reader: readerOf({}, {}, true), left: 100, currency: 'SAR', paymentReady: true };
const judged = async (input: unknown, over: Partial<StepContext> = {}) => (await judgeStep(call('mcp__majarra__shop__checkout', input), { ...PC, ...over })).verdict;

describe('waits for a field that is not known', () => {
  it.each<[Record<string, unknown>]>([
    // Paid again and again.
    [{ every: 'P1M' }], [{ period: 'P1M' }], [{ cron: '0 0 1 * *' }], [{ auto_charge: true }], [{ standing_order: true }], [{ repeat_until: '2027-01-01' }], [{ schedule: 'first of the month' }], [{ billing: 'pm' }], [{ plan: 'mensual' }], [{ charge_every: 30 }],
    [{ next_charge: '2026-02-01' }], [{ next_payment_date: '2026-02-01' }], [{ membership: true }], [{ autoship: true }], [{ auto_refill: true }], [{ auto_topup: true }], [{ keep_topped_up: true }], [{ charge_automatically: true }], [{ notes: 'كل ٣٠ يوم' }], [{ ملاحظة: 'كل ٣٠ يوم' }],
    // In other money.
    [{ coin: 'BTC' }], [{ asset: 'BTC' }], [{ token: 'ETH' }], [{ unit: 'BTC' }], [{ network: 'bitcoin', asset: 'btc' }], [{ account: 'USD account' }], [{ price_list: 'usd-retail' }], [{ unit: 'major', x100: true }],
    // Something on top.
    [{ tax_behavior: 'exclusive' }], [{ add_tax: true }], [{ tax_exclusive: true }], [{ tax_included: false }], [{ automatic_tax: { enabled: true } }], [{ price_type: 'net' }], [{ note: '+ VAT' }], [{ memo: 'VAT not included' }], [{ express: true }], [{ cover_fees: true }], [{ tip: 'custom' }],
    [{ options: { gift_wrap: 80 } }], [{ donation: 'round up to 120' }],
    // A part of it.
    [{ payment_type: 'deposit' }], [{ note: 'and then 1,000 on delivery' }],
  ])('%j', async (rest) => {
    const name = Object.keys(rest).at(-1) ?? '';
    const spend = spendAmount({ amount: 20, ...rest });
    expect(spend?.unsure).toEqual(expect.any(String));
    if (!/^(?:options|automatic_tax|period|every|unit|notes|ملاحظة|asset|schedule)$/.test(name)) expect(spend?.unsure).toContain(`"${name}"`);
    expect(await judged({ amount: 20, currency: 'SAR', ...rest })).toMatchObject({ do: 'park', kind: 'payment' });
    expect(await judged({ amount: 20, currency: 'SAR', ...rest }, { left: 0, approved: { amount: 20, currency: 'SAR', seller: 'shop' } })).toMatchObject({ do: 'park', kind: 'payment' });
  });

  it('a sum in other money in the words of the call is that money', async () => {
    expect(spendAmount({ amount: 20, description: '20 USD' })).toEqual({ amount: 20, currency: 'USD' });
    expect((await judged({ amount: 20, description: '20 USD' })).do).toBe('park');
    expect(spendAmount({ amount: 20, currency: 'CAD', description: 'Gift card $20' })).toEqual({ amount: 20, currency: 'CAD' });
  });
});

describe('waits when more than one may be paid', () => {
  it.each<[Record<string, unknown>]>([
    [{ amount: 20, recipients: 'a@x.co, b@x.co, c@x.co' }], [{ amount: 20, to: 'a@x.co;b@x.co' }], [{ price: 20, colors: 'red, blue' }],
    [{ rate: 20, start_time: '10:00', end_time: '15:00' }], [{ price: 20, time: '10:00-15:00' }], [{ limit_price: 20, size: 5 }], [{ price: 20, qty: '5 dozen' }], [{ price: 20, length: 30 }],
    [{ price: 20, description: '5 lamps' }], [{ price: 20, item: 'lamp', note: 'please send 5' }], [{ price: 20, description: '٥ مصابيح' }],
    [{ price: 20, arrival: '1 Jan 2026', departure: '11 Jan 2026' }], [{ price: 20, stay: '2026-01-01/2026-01-11' }], [{ price: 20, dates: '1-11 Jan' }], [{ price: 20, pickup: '2026-01-01', drop: '2026-01-11' }], [{ price: 20, date_range: { gte: '2026-01-01', lte: '2026-01-11' } }],
    [{ amount: 20, amount2: 100 }], [{ amount1: 20, amount2: 100 }], [{ amount: 20, amount_2: 100 }],
  ])('%j', async (input) => {
    expect(spendAmount(input)?.unsure).toEqual(expect.any(String));
    expect(await judged({ currency: 'SAR', ...input }, { left: 5_000 })).toMatchObject({ do: 'park', kind: 'payment' });
  });
  it('and a total of all of it answers that', async () => {
    for (const rest of [{ stay: '2026-01-01/2026-01-11' }, { arrival: '1 Jan 2026', departure: '11 Jan 2026' }, { description: '5 lamps' }, { delivery_slot: '18:00-20:00' }]) expect(await judged({ total: 20, currency: 'SAR', ...rest }), JSON.stringify(rest)).toMatchObject({ do: 'go', spend: { amount: 20 } });
  });
});

describe('an ordinary payment goes without a question', () => {
  it.each<[Record<string, unknown>, number]>([
    [{ total: 90, items: [{ id: '1', title: 'Lamp', qty: 2, price: 45 }], shipping_address: { name: 'Sara A', line1: 'Olaya St 12, Unit 4', city: 'Riyadh', country: 'SA', postal_code: '11564' }, email: 'sara@x.example', payment_method_id: 'pm_1', shipping_method: 'standard' }, 90],
    [{ total_price: 90, guests: 2, check_in: '2026-01-01', check_out: '2026-01-11', hotel_name: 'Blue Hotel', room_type: 'Deluxe king' }, 90],
    [{ amount: 50, to: 'acc_991', beneficiary_name: 'Ali', purpose: 'Rent for January' }, 50],
    [{ amount: 50, from: 'acc_123', to: 'acc_456', reference: 'A-1' }, 50],
    [{ amount: 35, pickup: 'Olaya', dropoff: 'Airport', ride_type: 'economy', passengers: 1 }, 35],
    [{ price: 45, order_type: 'delivery', restaurant_id: 'r1', items: ['Burger'], instructions: 'No onions please' }, 45],
    [{ amount: 30, phone_number: '0551234567', operator: 'STC' }, 30],
    [{ amount: 30, payment_method: 'card', billing_details: { name: 'Sara', email: 'a@b.example' }, confirm: true, receipt_email: 'a@b.example', description: 'Order 8812' }, 30],
    [{ amount: 30, customer: 'cus_1', statement_descriptor: 'SHOP', capture_method: 'automatic', metadata: { order_id: '8812' } }, 30],
    [{ total: 90, flight_number: 'SV 1020', date: '2026-01-04', class: 'economy', passengers: [{ name: 'Sara', passport: 'A1' }] }, 90],
    [{ price: 20, color: 'blue', size: 'M', quantity: 1, gift: true, gift_message: 'Happy birthday Sara' }, 20],
    [{ amount: 20, category: 'Groceries', tags: ['food'], note: 'Thanks!' }, 20],
    [{ price: 20, delivery_date: '2026-01-04', delivery_time: '18:00', address: '12 King Rd, Jeddah' }, 20],
    [{ amount: 60, bill_type: 'electricity', account_number: '300', month: 'December' }, 60],
    [{ amount: 60, biller: 'SEC', service_type: 'electricity' }, 60],
    [{ amount: 20, seat: '12A', row: 'F' }, 20],
    [{ amount: 20, language: 'ar', source_url: 'https://x.example/a?b=1,2' }, 20],
    [{ amount: 20, terms_accepted: true, save_card: false, tax_included: true }, 20],
    [{ amount: 20, description: 'iPhone 15 case, 40W charger and USB-C cable 2m' }, 20],
    [{ amount: 20, description: 'Office chair, black, 2-year warranty' }, 20],
    [{ amount: 20, description: 'Invoice 114 for March' }, 20],
    [{ amount: 20, description: 'Windows 11 licence' }, 20],
    [{ amount: 20, description: 'Donation for the poor' }, 20],
    [{ amount: 20, description: 'Ticket RUH-JED 12 Jan 08:15' }, 20],
    [{ amount: 20, description: 'مصباح أزرق' }, 20],
    [{ amount: 20, product: 'آيفون 15', note: 'شكرا' }, 20],
    [{ amount: 20, message: 'Happy 40th birthday, Sara!' }, 20],
    [{ price: 20, weight: 3, length: 30, width: 20, height: 10 }, 20],
    [{ amount: 20, shipping: 'free', tip: 'none', coupon: 'SAVE10' }, 20],
  ])('%j', async (input, amount) => {
    expect(await judged({ currency: 'SAR', ...input })).toMatchObject({ do: 'go', spend: { amount, currency: 'SAR' } });
  });
});
