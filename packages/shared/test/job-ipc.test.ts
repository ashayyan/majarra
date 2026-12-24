/** P11-F1: the job view crosses main → renderer only through these strict schemas. */
import { describe, expect, it } from 'vitest';
import { JOB_HELPERS_MAX, WAIT_HOURS_MAX, botBlockSchema, clarifySchema, evidenceSchema, jobBlockSchema, jobItemViewSchema, jobRequestSchemas, jobViewSchema, parseJobUpdatedPayload, planSchema } from '../src/index.js';

const VIEW = {
  id: 'j1',
  threadId: 't1',
  goal: 'Build me a website',
  status: 'blocked',
  budgetUsd: 5,
  block: { kind: 'purchase', question: 'Buy example.com for $12?', prepared: 'Cart ready.', position: 1 },
  items: [
    { position: 0, title: 'Home page', evidence: { kind: 'file', path: 'site/index.html' }, status: 'done', attempts: 1, lastFailure: null, proof: 'site/index.html, 120 bytes', needs: [], pays: false },
    { position: 1, title: 'Buy the domain', evidence: { kind: 'url', url: 'https://example.com/' }, status: 'open', attempts: 0, lastFailure: null, proof: null, needs: ['cloudflare'], pays: true },
  ],
  spentUsd: 0.42,
  spentEstimated: false,
  usage: { inputTokens: 1200, outputTokens: 340, workMs: 8000, runs: 2 },
  helpers: [{ title: 'Compare registrars', status: 'done', threadId: 'thread-h1', costUsd: 0.05 }],
  createdAt: '2026-12-11T10:00:00Z',
  updatedAt: '2026-12-11T10:05:00Z',
};

describe('job view (P11-F1)', () => {
  it('accepts a full view and refuses extra fields anywhere', () => {
    expect(parseJobUpdatedPayload(VIEW)).toEqual({ ok: true, payload: VIEW });
    expect(jobViewSchema.safeParse({ ...VIEW, answer: 'secret' }).success).toBe(false);
    expect(jobViewSchema.safeParse({ ...VIEW, block: { ...VIEW.block, cardNumber: '4242' } }).success).toBe(false);
    expect(jobViewSchema.safeParse({ ...VIEW, items: [{ ...VIEW.items[0], command: 'rm -rf' }] }).success).toBe(false);
    // P11-B8: a connect block names apps as steps do, and nothing else.
    const connect = { kind: 'connect', question: 'Connect Figma?', apps: ['figma'] };
    expect(jobViewSchema.safeParse({ ...VIEW, block: connect }).success).toBe(true);
    expect(jobViewSchema.safeParse({ ...VIEW, block: { ...connect, apps: ['https://evil.test'] } }).success).toBe(false);
    expect(jobViewSchema.safeParse({ ...VIEW, block: { ...connect, apps: [] } }).success).toBe(false);
    expect(jobViewSchema.safeParse({ ...VIEW, items: [{ ...VIEW.items[0], pays: 'yes' }] }).success).toBe(false);
    const dropped = parseJobUpdatedPayload({ ...VIEW, status: 'paused' });
    expect(dropped.ok).toBe(false);
    if (!dropped.ok) expect(dropped.issues[0]?.path).toBe('status');
  });

  it('lists helpers with title, state, chat and cost only, and never too many (P11-B11)', () => {
    const helper = VIEW.helpers[0];
    expect(jobViewSchema.safeParse({ ...VIEW, helpers: [] }).success).toBe(true);
    expect(jobViewSchema.safeParse({ ...VIEW, helpers: [{ ...helper, prompt: 'secret' }] }).success).toBe(false);
    expect(jobViewSchema.safeParse({ ...VIEW, helpers: [{ ...helper, status: 'paused' }] }).success).toBe(false);
    expect(jobViewSchema.safeParse({ ...VIEW, helpers: [{ ...helper, title: '' }] }).success).toBe(false);
    expect(jobViewSchema.safeParse({ ...VIEW, helpers: [{ ...helper, costUsd: -1 }] }).success).toBe(false);
    expect(jobViewSchema.safeParse({ ...VIEW, helpers: Array.from({ length: JOB_HELPERS_MAX + 1 }, () => helper) }).success).toBe(false);
  });

  it('says whether the spend is an estimate, as a plain yes or no (P11-F4)', () => {
    expect(jobViewSchema.safeParse({ ...VIEW, spentEstimated: true }).success).toBe(true);
    expect(jobViewSchema.safeParse({ ...VIEW, spentEstimated: 'yes' }).success).toBe(false);
    const noFlag = Object.fromEntries(Object.entries(VIEW).filter(([k]) => k !== 'spentEstimated'));
    expect(jobViewSchema.safeParse(noFlag).success).toBe(false);
  });

  it('carries the job usage as whole, non-negative numbers and nothing more (P11-F4)', () => {
    expect(jobViewSchema.safeParse({ ...VIEW, usage: { ...VIEW.usage, outputTokens: -1 } }).success).toBe(false);
    expect(jobViewSchema.safeParse({ ...VIEW, usage: { ...VIEW.usage, workMs: 1.5 } }).success).toBe(false);
    expect(jobViewSchema.safeParse({ ...VIEW, usage: { ...VIEW.usage, model: 'opus' } }).success).toBe(false);
    const noUsage = Object.fromEntries(Object.entries(VIEW).filter(([k]) => k !== 'usage'));
    expect(jobViewSchema.safeParse(noUsage).success).toBe(false);
  });

  it('bounds the requests: goal, answer, budget', () => {
    const start = jobRequestSchemas['job.start'];
    const THREAD = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    expect(start.parse({ threadId: THREAD, goal: '  Build it  ' }).goal).toBe('Build it');
    expect(start.safeParse({ threadId: THREAD, goal: 'x', budgetUsd: -1 }).success).toBe(false);
    for (const tries of [1, 1000, 'no_limit']) expect(start.parse({ threadId: THREAD, goal: 'x', tries }).tries).toBe(tries);
    for (const tries of [0, 1001, 2.5, -1, 'forever', null, '3']) expect(start.safeParse({ threadId: THREAD, goal: 'x', tries }).success, String(tries)).toBe(false);
    const answer = jobRequestSchemas['job.answer'];
    expect(answer.safeParse({ jobId: 'j', text: 'yes', budgetUsd: null }).success).toBe(true);
    expect(answer.safeParse({ jobId: 'j', text: 'yes', budgetUsd: 2000 }).success).toBe(false);
  });
});

describe('what a purchase costs and whom it pays', () => {
  it('a payment block may name the seller of its total', () => {
    const block = { kind: 'payment', question: 'Order it?', total: { amount: 40, currency: 'SAR', seller: ' shop.example ' } };
    expect(botBlockSchema.parse(block).total).toEqual({ amount: 40, currency: 'SAR', seller: 'shop.example' });
    expect(botBlockSchema.safeParse({ ...block, total: { amount: 40, currency: 'SAR' } }).success).toBe(true);
    for (const seller of ['', ' ', 'x'.repeat(101)]) expect(botBlockSchema.safeParse({ ...block, total: { ...block.total, seller } }).success).toBe(false);
  });
});

describe('questions before a plan (P12-B11)', () => {
  it('a bot asks one to three short questions, trimmed', () => {
    expect(clarifySchema.parse({ questions: [' Which city? '] })).toEqual({ questions: ['Which city?'] });
    expect(clarifySchema.safeParse({ questions: [] }).success).toBe(false);
    expect(clarifySchema.safeParse({ questions: ['a', 'b', 'c', 'd'] }).success).toBe(false);
    expect(clarifySchema.safeParse({ questions: ['x'.repeat(201)] }).success).toBe(false);
    expect(clarifySchema.safeParse({ questions: ['a'], extra: 1 }).success).toBe(false);
  });

  it('a clarify block carries its questions', () => {
    const block = { kind: 'clarify', question: 'Before I plan, 2 questions.', questions: ['Which city?', 'How many?'] };
    expect(jobBlockSchema.parse(block)).toEqual(block);
    expect(jobBlockSchema.safeParse({ ...block, questions: [''] }).success).toBe(false);
  });
});

describe('steps that wait for others, and parked steps', () => {
  const file = (p: string) => ({ kind: 'file', path: p });

  it('a planned step waits for earlier steps only', () => {
    const plan = (after: number[]) => planSchema.safeParse([{ title: 'A', evidence: file('a') }, { title: 'B', evidence: file('b'), after }]).success;
    expect(plan([0])).toBe(true);
    expect(plan([1])).toBe(false);
    expect(plan([2])).toBe(false);
  });

  it('an item view may say what it waits for and why it is parked', () => {
    const item = { ...VIEW.items[1], after: [0], parked: { kind: 'payment', text: 'Pay for the domain' } };
    expect(jobItemViewSchema.safeParse(item).success).toBe(true);
    expect(jobItemViewSchema.safeParse({ ...item, parked: { kind: 'mood', text: '' } }).success).toBe(false);
    expect(jobBlockSchema.safeParse({ kind: 'god_over', question: 'Carry on?' }).success).toBe(true);
  });

  it('an answer may be for one parked step', () => {
    const answer = jobRequestSchemas['job.answer'];
    expect(answer.safeParse({ jobId: 'j1', text: 'Paid', position: 1 }).success).toBe(true);
    expect(answer.safeParse({ jobId: 'j1', text: 'Paid', position: -1 }).success).toBe(false);
  });
});

describe('waits for mail and queues (P12-D1)', () => {
  it('a mail wait names a sender or a subject, and its hours stay within a week', () => {
    expect(evidenceSchema.safeParse({ kind: 'mail', from: '@venue.test' }).success).toBe(true);
    expect(evidenceSchema.safeParse({ kind: 'mail', subject: 'Receipt', hours: WAIT_HOURS_MAX }).success).toBe(true);
    expect(evidenceSchema.safeParse({ kind: 'mail' }).success).toBe(false);
    expect(evidenceSchema.safeParse({ kind: 'mail', from: '  ' }).success).toBe(false);
    expect(evidenceSchema.safeParse({ kind: 'mail', from: 'a', hours: WAIT_HOURS_MAX + 1 }).success).toBe(false);
    expect(evidenceSchema.safeParse({ kind: 'mail', from: 'a', hours: 0 }).success).toBe(false);
    expect(evidenceSchema.safeParse({ kind: 'mail', from: 'a', body: 'x' }).success).toBe(false);
  });

  it('a queue wait names a queue by a plain name', () => {
    expect(evidenceSchema.safeParse({ kind: 'queue', queue: 'deploy-done', hours: 2 }).success).toBe(true);
    expect(evidenceSchema.safeParse({ kind: 'queue', queue: 'Deploy Done' }).success).toBe(false);
  });

  it('an item view says only that it is waiting, never since when', () => {
    const item = { position: 0, title: 'Ask', evidence: { kind: 'mail', from: 'a@b.test' }, status: 'open', attempts: 0, lastFailure: null, proof: null, needs: [], pays: false };
    expect(jobItemViewSchema.safeParse({ ...item, waiting: true }).success).toBe(true);
    expect(jobItemViewSchema.safeParse({ ...item, waiting: false }).success).toBe(false);
    expect(jobItemViewSchema.safeParse({ ...item, waitSince: '2026-12-12T08:00:00Z' }).success).toBe(false);
  });
});
