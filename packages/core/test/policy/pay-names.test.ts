import { describe, expect, it } from 'vitest';
import { actionClassFor } from '../../src/policy/approval-policy.js';
import { judgeStep } from '../../src/policy/god-judge.js';
import type { StepContext } from '../../src/policy/god-verdict.js';
import { call } from './god-kit.js';
import { pc, readerOf } from './judge-places.js';

/** Tools and commands that pay without the word for it. */

const PC: StepContext = { place: pc('powershell'), reader: readerOf({}, {}, true), left: 0, currency: 'SAR', paymentReady: true };
const uses = async (tool: string, input: unknown, over: Partial<StepContext> = {}) => (await judgeStep(call(`mcp__majarra__${tool}`, input), { ...PC, ...over })).verdict;
const runs = async (command: string) => (await judgeStep(call('Bash', { command }), { ...PC, place: pc('posix') })).verdict;

describe('a tool of an app that pays', () => {
  it.each<[string, Record<string, unknown>]>([
    ['bank__send_money', { amount: 1900, to: 'Ali' }],
    ['bank__send_money', { to: 'Ali' }],
    ['bank__send', { amount: 1900, currency: 'SAR', to: 'Ali' }],
    ['travel__book_flight', { price: 1900 }],
    ['travel__book_flight', { flight: 'SV 1020' }],
    ['travel__create_booking', { total_price: 1900 }],
    ['shop__send_gift_card', { amount: 1900 }],
    ['shop__accept_quote', { total: 1900 }],
    ['shop__accept_quote', { quote_id: 'q1' }],
    ['shop__complete_cart', { total: 1900 }],
    ['ads__create_campaign', { budget: 1900 }],
    ['ads__update_campaign_budget', { daily_budget: 1900 }],
    ['ads__resume_campaign', { id: 'c1' }],
    ['billing__create_subscription', { price_id: 'price_1', quantity: 50 }],
    ['wallet__send_transaction', { value: '5', asset: 'ETH' }],
    ['cloud__upgrade_plan', { plan: 'pro' }],
    ['shop__do_it', { total: 1900, currency: 'SAR' }],
  ])('%s %j waits with nothing left of the cap', async (tool, input) => {
    expect(await uses(tool, input)).toMatchObject({ do: 'park', kind: 'payment' });
  });

  it('is counted within the cap', async () => {
    expect(await uses('bank__send', { amount: 90, currency: 'SAR', to: 'Ali' }, { left: 100 })).toMatchObject({ do: 'go', spend: { amount: 90 } });
    expect(await uses('travel__book_flight', { total_price: 90, currency: 'SAR' }, { left: 100 })).toMatchObject({ do: 'go', spend: { amount: 90 } });
  });

  it.each<[string, Record<string, unknown>]>([
    ['sheets2__append_row', { price: 1900, total: 1900 }],
    ['crm__update_deal', { amount: 1900 }],
    ['notes__create_page', { title: 'Lamp', price: 1900 }],
    ['books__create_invoice', { amount: 1900, customer: 'Ali' }],
    ['shop__update_product', { price: 1900 }],
    ['calendar__book_meeting', { title: 'Weekly', time: '10:00' }],
    ['repo__create_webhook_subscription', { url: 'https://x.example/hook' }],
    ['shop__get_quote', { total: 1900 }],
  ])('%s %j only writes something down', async (tool, input) => {
    expect((await uses(tool, input)).do).toBe('go');
  });

  it('is a payment outside God mode too', () => {
    for (const tool of ['send_money', 'book_flight', 'accept_quote', 'create_subscription']) expect(actionClassFor(call(`mcp__majarra__acme__${tool}`, {}), null)?.cls, tool).toBe('spend');
    for (const tool of ['book_meeting', 'create_event', 'send_message', 'create_webhook_subscription']) expect(actionClassFor(call(`mcp__majarra__acme__${tool}`, {}), null)?.cls, tool).not.toBe('spend');
  });
});

describe('a command that buys', () => {
  it.each([
    'vercel domains buy example.com',
    'vercel buy pro',
    'gcloud domains registrations register example.com --yearly-price="12.00 USD"',
    'aws route53domains register-domain --domain-name example.com --duration-in-years 1',
    'aws ec2 purchase-reserved-instances-offering --instance-count 5 --reserved-instances-offering-id x',
    'heroku addons:create heroku-postgresql:premium-0',
    'curl -X POST https://shop.example/checkout/confirm -d total=1900',
    'curl https://shop.example/api/orders/55/pay -d ok=1',
    'wget --post-data total=1900 https://shop.example/pay',
    'http POST https://shop.example/checkout/confirm total=1900',
  ])('%s', async (command) => {
    expect((await runs(command)).do).toBe('park');
  });
  it.each(['vercel domains ls', 'aws ec2 describe-instances', 'curl https://shop.example/checkout', 'curl -X POST http://localhost:3000/checkout/confirm -d total=1900', 'curl -X POST https://api.example.com/messages -d text=hi'])('%s does not', async (command) => {
    expect((await runs(command)).do).toBe('go');
  });
});
