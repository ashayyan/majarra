import { describe, expect, it } from 'vitest';
import { judgeStep } from '../../src/policy/god-judge.js';
import type { StepContext } from '../../src/policy/god-verdict.js';
import { spendAmount } from '../../src/policy/spend-amount.js';
import { call } from './god-kit.js';
import { pc, readerOf } from './judge-places.js';

/**
 * What a payment through a connected app costs when more than one payment follows from it, or when
 * its money and its time stand in a field that is not named for them. The cap never counts less.
 */

const PC: StepContext = { place: pc('powershell'), reader: readerOf({}, {}, true), left: 100, currency: 'USD', paymentReady: true };
const judged = async (input: unknown, over: Partial<StepContext> = {}) => (await judgeStep(call('mcp__majarra__shop__checkout', input), { ...PC, ...over })).verdict;

describe('waits, for more may be paid than the sum it names', () => {
  it.each<[Record<string, unknown>]>([
    // Paid again.
    [{ amount: 20, mode: 'subscription' }], [{ amount: 20, plan: 'monthly' }], [{ amount: 20, type: 'recurring' }], [{ amount: 20, monthly: true }],
    [{ amount: 20, donation_type: 'monthly' }], [{ amount: 20, rrule: 'FREQ=MONTHLY' }], [{ daily_budget: 20 }], [{ amount: 20, term: 'yearly' }],
    [{ amount: 20, option: 'per week' }], [{ amount: 20, kind: 'اشتراك شهري' }], [{ amount: 20, auto_renew: true }], [{ amount: 20, note: 'then 20 every month' }],
    [{ amount: 20, options: { billing: 'annual' } }], [{ items: [{ name: 'Gold plan', price: 20, variant: 'monthly' }] }], [{ amount: 20, contract: '12 months' }],
    // A price of one night beside the dates of the stay.
    [{ rate: 20, from: '2026-01-01', to: '2026-01-11' }], [{ price: 20, check_in: '2026-01-01', check_out: '2026-01-11' }], [{ price: 20, start_date: '01/01/2026', end_date: '11/01/2026' }],
    [{ room: { price: 20, arrival: '2026-01-01T14:00:00Z', departure: '2026-01-11T11:00:00Z' } }],
    // A first payment, with a rest that nobody names.
    [{ first_payment: 20 }], [{ down_payment: 20 }], [{ amount: 20, balance_due: 100 }],
  ])('%j', async (input) => {
    expect(spendAmount({ currency: 'USD', ...input })).toMatchObject({ unsure: expect.any(String) as string });
    expect(await judged({ currency: 'USD', ...input })).toMatchObject({ do: 'park', kind: 'payment' });
    expect(await judged({ currency: 'USD', ...input }, { approved: { amount: 20, currency: 'USD', seller: 'shop' } })).toMatchObject({ do: 'park', kind: 'payment' });
  });
});

describe('payments that follow each other are one sum', () => {
  it.each<[Record<string, unknown>, number]>([
    [{ pay_now: 20, pay_later: 100 }, 120],
    [{ first_payment: 20, second_payment: 100 }, 120],
    [{ downpayment: 20, balance_due: 100 }, 120],
    [{ due_now: 20, due_later: 100 }, 120],
    [{ initial_payment: 20, remaining_balance: 100 }, 120],
    [{ first_instalment: 20, second_instalment: 20, final_instalment: 20 }, 60],
    [{ due_today: 20 }, 20],
    [{ amount_due: 20 }, 20],
    [{ balance_due: 20 }, 20],
  ])('%j costs %d', (input, amount) => expect(spendAmount(input)).toEqual({ amount, currency: null }));
});

describe('the currency is read wherever it stands beside the sum', () => {
  it.each<[Record<string, unknown>]>([[{ amount: { value: 20, unit: 'USD' } }], [{ amount: 20, unit: 'USD' }], [{ amount: 20, unit: 'usd' }], [{ amount: 20, money: 'US$' }], [{ amount: 20, in: 'dollars' }]])('%j', async (input) => {
    expect((await judged(input, { currency: 'SAR' })).do).toBe('park');
  });
  it('and a country, a place or a word of other things is none', () => {
    for (const rest of [{ country: 'USA' }, { from: 'CAD', to: 'EUR' }, { size: 'XL' }, { name: 'Euro lamp' }, { unit: 'pcs' }, { language: 'eng' }]) expect(spendAmount({ amount: 20, currency: 'SAR', ...rest }), JSON.stringify(rest)).toEqual({ amount: 20, currency: 'SAR' });
  });
});

describe('an ordinary payment within the cap goes, at its sum', () => {
  it.each<[Record<string, unknown>, number]>([
    [{ amount: 90, payment_method: 'pm_1Nx82' }, 90],
    [{ amount: 90, payment_token: 'tok_1a2' }, 90],
    [{ amount: 90, payment_intent: 'pi_3x' }, 90],
    [{ amount: 90, payment_type: 'one_time' }, 90],
    [{ amount: 90, payment_method_id: 'pm_82', payment_method_types: ['card'] }, 90],
    [{ amount: 90, checkout_session: 'cs_99', payment_status: 'pending' }, 90],
    [{ amount: 90, mode: 'payment' }, 90],
    [{ amount: 90, subscription: false, recurring: false }, 90],
    [{ amount: 90, description: 'Weekly planner, blue' }, 90],
    [{ amount: 90, description: 'Annual report, printed' }, 90],
    [{ amount: 90, terms: 'No subscription, cancel any time' }, 90],
    [{ name: 'Monthly magazine, issue of May', amount: 90 }, 90],
    [{ total_price: 90, check_in: '2026-01-01', check_out: '2026-01-11' }, 90],
    [{ amount: 90, from: '2026-01-01', to: '2026-01-02' }, 90],
    [{ price_per_night: 30, nights: 3, check_in: '2026-01-01', check_out: '2026-01-04' }, 90],
    [{ total: 90, from: 'RUH', to: 'JED', date: '2026-01-01', return_date: '2026-01-05' }, 90],
    [{ total: 90, delivery_slot: '18:00', order_date: '2026-01-01' }, 90],
    [{ total: 90, items: [{ name: 'Lamp', price: 45, quantity: 2 }] }, 90],
    [{ items: [{ name: 'Lamp', price: 40, quantity: 2 }], shipping: 10 }, 90],
    [{ subtotal: 80, tax: 10, total: 90 }, 90],
    [{ subtotal: 100, discount: 10, total: 90, coupon: 'SAVE10' }, 90],
    [{ amount_cents: 9000, payment_method: 'pm_1' }, 90],
    [{ product_id: 'p1', quantity: 1, price: 90 }, 90],
    [{ total_price: 90, adults: 2, children: 1 }, 90],
    [{ order_total: 90, delivery_address: { street: 'King Fahd 12', zip: '11564', country: 'SA' }, phone: '0551234567' }, 90],
    [{ amount: 90, bill_number: '4820019', account_number: '1234567' }, 90],
    [{ total: 90, points_used: 200, loyalty_tier: 'gold' }, 90],
    [{ amount: 90, save_card: false, idempotency_key: 'k1' }, 90],
    [{ total: 90, years: 1, domain: 'x.example' }, 90],
    [{ amount: '90.00', reference: 'A-1' }, 90],
  ])('%j', async (input, amount) => {
    expect(await judged({ currency: 'USD', ...input })).toMatchObject({ do: 'go', spend: { amount, currency: 'USD' } });
  });
});
