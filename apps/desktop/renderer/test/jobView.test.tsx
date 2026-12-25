/**
 * P11-F1 job view: goal mode in the chat. The checklist live from job.updated, what proves each
 * item and the proof once done, the one open question with what the bot prepared, answered with
 * Continue (a cap block takes a new budget or none), Stop, the start form, and main's refusals in
 * plain words. Copy is read from the catalogue.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BotSummary, JobItemView, JobView, MajarraBridge, ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { fillTemplate, formatUsd } from '../src/galaxy/model';
import { answerJob, cancelJob, getJob, getSiteWarnings, readJobView, startJob } from '../src/jobs/api';
import { JobPanel, jobUsageText, problemKey, readBudget } from '../src/jobs/JobPanel';
import { formatLatency } from '../src/chat/replyMeta';
import { formatCount } from '../src/usage/format';
import { purchaseAmount } from '../src/jobs/purchase';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import { chatMenuItem, pickChatMenu } from './chatMenuPick';
import en from '../src/i18n/en.json';

/** The job's bot works on the person's own API key, so what it spends is money. */
const KEYED = { ...(SAMPLE_BOTS[0] as BotSummary), engine: 'anthropic' as const };
const THREAD = { ...SAMPLE_THREADS[0], botId: KEYED.id } as ThreadSummary;
const OTHER = SAMPLE_THREADS[1] as ThreadSummary;
const AT = '2026-12-11T08:00:00.000Z';
/** A mock whose invoke calls are watched (the mock itself is frozen). */
function watched(bridge: MockBridge, impl?: MajarraBridge['invoke']) {
  const invoke = vi.fn(impl ?? bridge.invoke);
  return { bridge: { ...bridge, invoke } as MockBridge, invoke };
}

/** Newer than anything the mock stamps while a test runs. */
const LATER = new Date(Date.now() + 3_600_000).toISOString();

const item = (position: number, over: Partial<JobItemView> = {}): JobItemView => ({
  position,
  title: `Step ${position + 1}`,
  evidence: { kind: 'file', path: `site/page-${position}.html` },
  status: 'open',
  attempts: 0,
  lastFailure: null,
  proof: null,
  needs: [],
  pays: false,
  ...over,
});

const ITEMS: JobItemView[] = [
  item(0, { title: 'Write the landing page', status: 'done', attempts: 1, proof: 'site/index.html (2.1 KB)', evidence: { kind: 'file', path: 'site/index.html' } }),
  item(1, {
    title: 'Deploy the site',
    evidence: { kind: 'url', url: 'https://example.com/' },
    attempts: 2,
    lastFailure: 'The page answered 404',
  }),
  item(2, { title: 'Run the tests', evidence: { kind: 'check', name: 'tests' } }),
];

function view(over: Partial<JobView> = {}): JobView {
  return {
    id: 'job-1',
    threadId: THREAD.id,
    goal: 'Build and deploy a one-page site',
    status: 'running',
    budgetUsd: 5,
    block: null,
    items: ITEMS,
    spentUsd: 1.25,
    spentEstimated: false,
    usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 },
    helpers: [],
    createdAt: AT,
    updatedAt: AT,
    ...over,
  };
}

function mock(jobs: JobView[] = [], extra: Parameters<typeof createMockBridge>[0] = {}): MockBridge {
  return createMockBridge({ threads: [THREAD, OTHER], bots: [KEYED], reply: 'manual', jobs, ...extra });
}

function open(bridge: MajarraBridge, props: { initialDraft?: string } = {}) {
  render(
    <ChatView bridge={bridge} threadId={THREAD.id} {...props} />,
  );
}

const panel = () => screen.findByRole('region', { name: en.jobHeading });
const steps = () => within(screen.getByRole('list', { name: en.jobStepsLabel })).getAllByRole('listitem');

const HELPERS: JobView['helpers'] = [
  { title: 'Compare registrars', status: 'done', threadId: 'helper-1', costUsd: 0.021 },
  { title: 'Draft the copy', status: 'running', threadId: 'helper-2', costUsd: 0 },
  { title: 'Check the logo', status: 'budget', threadId: 'helper-3', costUsd: 0.5 },
];

describe('job helpers (P11-B11)', () => {
  it('reads helpers and refuses one with anything more or a state it does not know', () => {
    expect(readJobView(view({ helpers: HELPERS }))?.helpers).toEqual(HELPERS);
    expect(readJobView(view({ helpers: [{ ...HELPERS[0], prompt: 'secret' } as never] }))).toBeNull();
    expect(readJobView(view({ helpers: [{ ...HELPERS[0], status: 'paused' } as never] }))).toBeNull();
    expect(readJobView({ ...view(), helpers: undefined })).toBeNull();
  });

  it('lists each helper with its state and cost, and nothing when there are none', async () => {
    const bridge = mock([view()]);
    open(bridge);
    const card = await panel();
    expect(within(card).queryByRole('list', { name: en.jobHelpersLabel })).toBeNull();
    act(() => bridge.setJob(view({ helpers: HELPERS, updatedAt: LATER })));
    const list = await within(card).findByRole('list', { name: en.jobHelpersLabel });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    await waitFor(() => expect(rows[0]).toHaveTextContent(`Compare registrars${en.jobHelperDone}$0.02`));
    expect(rows[1]).toHaveTextContent(`Draft the copy${en.jobHelperRunning}`);
    expect(rows[1]?.querySelector('.job-helper-cost')).toBeNull();
    expect(rows[2]).toHaveTextContent(en.jobHelperBudget);
    expect(rows[2]).toHaveAttribute('data-status', 'budget');
    expect(rows[0]?.querySelector('.job-helper-cost')).toHaveAttribute('dir', 'ltr');
  });
});

describe('readJobView', () => {
  it('accepts a good view and orders its items by position', () => {
    const good = view({ items: [ITEMS[2], ITEMS[0], ITEMS[1]] as JobItemView[], block: { kind: 'decision', question: 'Which?', position: 1 } });
    const read = readJobView(good);
    expect(read?.items.map((i) => i.position)).toEqual([0, 1, 2]);
    expect(read?.block).toEqual({ kind: 'decision', question: 'Which?', position: 1 });
    expect(readJobView(view({ budgetUsd: null, items: [], status: 'planning' }))).not.toBeNull();
  });

  it('reads what a step needs and a connect block, and refuses an app that is not a plain name (P11-B8)', () => {
    const read = readJobView(view({ items: [item(0, { needs: ['figma', 'vercel'], pays: true })], status: 'blocked', block: { kind: 'connect', question: 'Connect?', apps: ['figma'] } }));
    expect(read?.items[0]).toMatchObject({ needs: ['figma', 'vercel'], pays: true });
    expect(read?.block).toEqual({ kind: 'connect', question: 'Connect?', apps: ['figma'] });
    expect(readJobView(view({ items: [item(0, { needs: ['Figma'] })] }))).toBeNull();
    expect(readJobView({ ...view(), items: [{ ...item(0), pays: undefined }] })).toBeNull();
    expect(readJobView(view({ status: 'blocked', block: { kind: 'connect', question: 'Connect?', apps: [] } }))).toBeNull();
  });

  it('reads a clarify block\'s questions, one to three short ones (P12-B11)', () => {
    const block = { kind: 'clarify' as const, question: 'Before I plan, 1 question.', questions: ['Which city?'] };
    expect(readJobView(view({ status: 'blocked', block }))?.block).toEqual(block);
    expect(readJobView(view({ status: 'blocked', block: { ...block, questions: [] } }))).toBeNull();
    expect(readJobView(view({ status: 'blocked', block: { ...block, questions: ['a', 'b', 'c', 'd'] } }))).toBeNull();
    expect(readJobView(view({ status: 'blocked', block: { ...block, questions: ['x'.repeat(201)] } }))).toBeNull();
    expect(readJobView(view({ status: 'blocked', block: { ...block, questions: [7] as never } }))).toBeNull();
  });

  it('accepts a live-site item, with or without the text it must show (P11-B6)', () => {
    const site = (evidence: JobItemView['evidence']) => readJobView(view({ items: [item(0, { evidence })] }))?.items[0]?.evidence;
    expect(site({ kind: 'site', url: 'https://acme.example/', contains: 'Acme Bakery' })).toEqual({ kind: 'site', url: 'https://acme.example/', contains: 'Acme Bakery' });
    expect(site({ kind: 'site', url: 'https://acme.example/' })).toEqual({ kind: 'site', url: 'https://acme.example/' });
  });

  it('accepts a step that waits for mail or a queue item, and whether it is waiting (P12-D1)', () => {
    const one = (patch: Partial<JobItemView>) => readJobView(view({ items: [item(0, patch)] }))?.items[0];
    expect(one({ evidence: { kind: 'mail', from: '@venue.test', hours: 48 }, waiting: true })).toMatchObject({
      evidence: { kind: 'mail', from: '@venue.test', hours: 48 },
      waiting: true,
    });
    expect(one({ evidence: { kind: 'queue', queue: 'deploy-done' } })?.evidence).toEqual({ kind: 'queue', queue: 'deploy-done' });
    expect(one({ evidence: { kind: 'mail' } })).toBeUndefined();
    expect(one({ evidence: { kind: 'mail', subject: 'x', hours: 169 } })).toBeUndefined();
    expect(one({ evidence: { kind: 'queue', queue: 'Bad Name' } })).toBeUndefined();
    // P12-O1: a document that must open, and may say what it holds.
    expect(one({ evidence: { kind: 'document', path: 'out/report.docx', contains: 'Total' } })?.evidence).toEqual({ kind: 'document', path: 'out/report.docx', contains: 'Total' });
    expect(one({ evidence: { kind: 'document', path: 'report.txt' } })).toBeUndefined();
    expect(one({ waiting: false as never })).toBeUndefined();
  });

  it.each([
    ['not an object', null],
    ['an extra key', { ...view(), extra: 1 }],
    ['a missing key', Object.fromEntries(Object.entries(view()).filter(([k]) => k !== 'spentUsd'))],
    ['an unknown status', view({ status: 'paused' as never })],
    ['a budget over the limit', view({ budgetUsd: 1001 })],
    ['a negative spend', view({ spentUsd: -1 })],
    ['no usage', Object.fromEntries(Object.entries(view()).filter(([k]) => k !== 'usage'))],
    ['a negative token count', view({ usage: { inputTokens: -1, outputTokens: 0, workMs: 0, runs: 0 } })],
    ['a fractional working time', view({ usage: { inputTokens: 0, outputTokens: 0, workMs: 1.5, runs: 1 } })],
    ['an extra usage key', view({ usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0, model: 'x' } as never })],
    ['an unknown block kind', view({ block: { kind: 'card', question: 'Card number?' } as never })],
    ['an empty question', view({ block: { kind: 'decision', question: '' } })],
    ['a url that is not http', view({ items: [item(0, { evidence: { kind: 'url', url: 'ftp://example.com/' } })] })],
    ['a site that is not https', view({ items: [item(0, { evidence: { kind: 'site', url: 'http://example.com/' } })] })],
    ['a site with empty text to show', view({ items: [item(0, { evidence: { kind: 'site', url: 'https://example.com/', contains: '' } })] })],
    ['a check name that is a command', view({ items: [item(0, { evidence: { kind: 'check', name: 'rm -rf /' } })] })],
    ['an unknown item status', view({ items: [item(0, { status: 'skipped' as never })] })],
    ['too many items', view({ items: Array.from({ length: 61 }, (_, i) => item(i % 60)) })],
    ['a title too long', view({ items: [item(0, { title: 'x'.repeat(301) })] })],
  ])('rejects %s', (_name, raw) => {
    expect(readJobView(raw)).toBeNull();
  });
});

describe('job api', () => {
  const answering = (answer: unknown) => ({ channels: [], invoke: vi.fn(async () => answer) }) as unknown as MajarraBridge;

  it('reads job.get as a job or none, and an off-shape answer as BAD_RESPONSE', async () => {
    expect(await getJob(answering({ ok: true, data: null }), THREAD.id)).toEqual({ ok: true, value: { job: null } });
    expect(await getJob(answering({ ok: true, data: view() }), THREAD.id)).toMatchObject({ ok: true, value: { job: { id: 'job-1' } } });
    expect(await getJob(answering({ ok: true, data: { id: 'x' } }), THREAD.id)).toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });

  it("passes main's codes through and never throws", async () => {
    const refused = answering({ ok: false, error: { code: 'JOB_OPEN', message: 'x' } });
    expect(await startJob(refused, { threadId: THREAD.id, goal: 'g' })).toEqual({ ok: false, code: 'JOB_OPEN' });
    const broken = { channels: [], invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await cancelJob(broken, 'job-1')).toEqual({ ok: false, code: 'UNAVAILABLE' });
    expect(await answerJob(answering({ ok: true, data: { answered: 'yes' } }), { jobId: 'job-1', text: 'ok' })).toEqual({
      ok: false,
      code: 'BAD_RESPONSE',
    });
  });

  it('says each refusal in plain words', () => {
    expect(problemKey({ action: 'start', code: 'JOB_OPEN' })).toBe('jobErrOpen');
    expect(problemKey({ action: 'start', code: 'NOT_FOUND' })).toBe('jobErrNotFound');
    expect(problemKey({ action: 'cancel', code: 'UNAVAILABLE' })).toBe('jobErrUnavailable');
    expect(problemKey({ action: 'answer', code: 'BAD_RESPONSE' })).toBe('jobErrBadResponse');
    expect(problemKey({ action: 'answer', code: 'STALE' })).toBe('jobErrStaleAnswer');
    expect(problemKey({ action: 'cancel', code: 'STALE' })).toBe('jobErrStaleCancel');
    expect(problemKey({ action: 'start', code: 'SOMETHING_NEW' })).toBe('jobErrOther');
  });

  it('reads a budget field: empty is none, out of range is NaN', () => {
    expect(readBudget('')).toBeUndefined();
    expect(readBudget(' 12.5 ')).toBe(12.5);
    expect(readBudget('0')).toBeNaN();
    expect(readBudget('1000.01')).toBeNaN();
    expect(readBudget('abc')).toBeNaN();
  });
});

describe('job panel states', () => {
  it('shows nothing for a thread that never had a job, and offers to start one', async () => {
    open(mock());
    expect(await chatMenuItem(userEvent.setup(), en.chatMore, en.jobStartOpen)).toBeVisible();
    expect(screen.queryByRole('region', { name: en.jobHeading })).toBeNull();
  });

  it('planning: the goal and the status in words, no checklist yet, Stop offered', async () => {
    open(mock([view({ status: 'planning', items: [], budgetUsd: null, spentUsd: 0 })]));
    const card = await panel();
    expect(card).toHaveTextContent('Build and deploy a one-page site');
    expect(card).toHaveTextContent(en.jobStatusPlanning);
    expect(screen.queryByRole('list', { name: en.jobStepsLabel })).toBeNull();
    expect(card).not.toHaveTextContent(/Spent/);
    expect(within(card).getByRole('button', { name: en.jobStop })).toBeVisible();
    // An unfinished job: no second one can be started from the header.
    await userEvent.setup().click(screen.getByRole('button', { name: en.chatMore }));
    expect(screen.getByRole('menu')).toBeVisible();
    expect(screen.queryByText(en.jobStartOpen)).toBeNull();
  });

  it('running with a failed try: the step being retried, its failure and tries, and what proves each item', async () => {
    open(mock([view()]));
    const card = await panel();
    expect(card).toHaveTextContent(fillTemplate(en.jobStatusRunning, { done: '1', total: '3' }));
    expect(card).toHaveTextContent(fillTemplate(en.jobSpent, { spent: formatUsd(1.25), budget: formatUsd(5) }));
    const [first, second, third] = steps();
    expect(first).toHaveTextContent(en.jobItemDone);
    expect(first).toHaveTextContent(fillTemplate(en.jobEvidenceFile, { value: 'site/index.html' }));
    expect(first).toHaveTextContent(`${en.jobProof} site/index.html (2.1 KB)`);
    expect(second).toHaveTextContent(en.jobItemRetrying);
    expect(second).toHaveTextContent(fillTemplate(en.jobEvidenceUrl, { value: 'https://example.com/' }));
    expect(second).toHaveTextContent(fillTemplate(en.jobLastFailure, { value: 'The page answered 404' }));
    expect(second).toHaveTextContent(fillTemplate(en.jobAttempts, { count: '2' }));
    expect(third).toHaveTextContent(en.jobItemOpen);
    expect(third).toHaveTextContent(fillTemplate(en.jobEvidenceCheck, { value: 'tests' }));
  });

  it('a step waiting for mail says what it waits for and that the wait uses no bot time (P12-D1)', async () => {
    open(mock([view({ items: [item(0, { title: 'Ask the venue', evidence: { kind: 'mail', from: '@venue.test', subject: 'confirmed' }, waiting: true })] })]));
    await panel();
    expect(steps()[0]).toHaveTextContent(fillTemplate(en.jobEvidenceMail, { value: '@venue.test, confirmed' }));
    expect(steps()[0]).toHaveTextContent(en.jobItemWaiting);
  });

  it('a live-site step shows the address that has to answer (P11-B6)', async () => {
    open(mock([view({ items: [item(0, { title: 'Deploy to Vercel', evidence: { kind: 'site', url: 'https://acme.example/', contains: 'Acme' } })] })]));
    await panel();
    expect(steps()[0]).toHaveTextContent(fillTemplate(en.jobEvidenceSite, { value: 'https://acme.example/' }));
  });

  it("blocked on a payment: the same card as a purchase, and I've paid answers in words only", async () => {
    const block = { kind: 'payment' as const, question: 'Buy the domain example.com for $12?', prepared: 'Cart: example.com, 1 year, $12.00', position: 1 };
    const bridge = mock([view({ status: 'blocked', block })]);
    open(bridge);
    const card = await panel();
    expect(card).toHaveTextContent(en.jobStatusBlocked);
    const ask = within(card).getByRole('region', { name: en.jobQuestionHeading });
    expect(ask).toHaveClass('job-ask--pay');
    expect(ask).toHaveTextContent(en.jobPayTag);
    expect(ask).toHaveTextContent('Buy the domain example.com for $12?');
    expect(ask).toHaveTextContent(en.jobPurchaseShown);
    expect(ask).toHaveTextContent('Cart: example.com, 1 year, $12.00');
    expect(ask).toHaveTextContent(en.jobBlockPayment);
    expect(steps()[1]).toHaveTextContent(en.jobItemNeedsYou);
    expect(steps()[1]).not.toHaveTextContent(en.jobItemWaiting);
    // No card or password field anywhere: the payment is the person's, in their own browser.
    expect(within(ask).queryByRole('textbox')).toBeNull();
    expect(card.querySelector('input[type="password"]')).toBeNull();
    const user = userEvent.setup();
    await user.click(within(ask).getByRole('button', { name: en.jobPurchaseRefuse }));
    await waitFor(() => expect(bridge.jobAnswers).toEqual([{ jobId: 'job-1', text: en.jobPaidRefuseText }]));

    act(() => bridge.setJob(view({ status: 'blocked', updatedAt: LATER, block })));
    await user.click(await within(card).findByRole('button', { name: en.jobPaidAllow }));
    await waitFor(() => expect(bridge.jobAnswers.at(-1)).toEqual({ jobId: 'job-1', text: en.jobPaidAllowText }));
  });

  it('a purchase and a payment share one look: tag, frame, what it would buy and Not now', async () => {
    const prepared = 'Cart: example.com, 1 year, $12.00';
    const look = async (kind: 'payment' | 'purchase') => {
      const bridge = mock([view({ status: 'blocked', block: { kind, question: 'Pay?', prepared, position: 1 } })]);
      open(bridge);
      const ask = within(await panel()).getByRole('region', { name: en.jobQuestionHeading });
      const shape = {
        className: ask.className,
        tag: ask.querySelector('.job-pay-tag')?.textContent,
        shown: within(ask).getByText(en.jobPurchaseShown).tagName,
        text: within(ask).getByText(prepared).tagName,
        buttons: within(ask).getAllByRole('button').map((b) => b.className),
        refuse: within(ask).getAllByRole('button')[1]?.textContent,
      };
      cleanup();
      return shape;
    };
    expect(await look('payment')).toEqual(await look('purchase'));
  });

  it('blocked on a decision: the answer is required and goes as typed', async () => {
    const bridge = mock([view({ status: 'blocked', block: { kind: 'decision', question: 'Blue or green?' } })]);
    open(bridge);
    const card = await panel();
    const user = userEvent.setup();
    await user.click(within(card).getByRole('button', { name: en.jobContinue }));
    expect(card).toHaveTextContent(en.jobAnswerEmpty);
    expect(bridge.jobAnswers).toEqual([]);
    await user.type(within(card).getByRole('textbox', { name: en.jobAnswerLabel }), 'Green');
    await user.click(within(card).getByRole('button', { name: en.jobContinue }));
    await waitFor(() => expect(bridge.jobAnswers).toEqual([{ jobId: 'job-1', text: 'Green' }]));
  });

  it('a script the check would run: shown as it runs, and only Run it says yes', async () => {
    const runs = 'pretest: node setup.js\ntest: vitest run';
    const block = { kind: 'run_check' as const, question: 'To check step 3, I need to run the "test" script. Can I run it?', prepared: runs, position: 2 };
    const bridge = mock([view({ status: 'blocked', block })]);
    open(bridge);
    const card = await panel();
    expect(card).toHaveTextContent(en.jobRunCheckLine);
    expect(within(card).getByText((_, el) => el?.tagName === 'PRE' && el.textContent === runs)).toBeInTheDocument();
    expect(within(card).queryByRole('textbox')).toBeNull();
    const user = userEvent.setup();
    await user.click(within(card).getByRole('button', { name: en.jobRunCheckRefuse }));
    await waitFor(() => expect(bridge.jobAnswers).toEqual([{ jobId: 'job-1', text: en.jobRunCheckRefuseText, approve: false }]));

    act(() => bridge.setJob(view({ status: 'blocked', updatedAt: LATER, block })));
    await user.click(await within(card).findByRole('button', { name: en.jobRunCheckAllow }));
    await waitFor(() => expect(bridge.jobAnswers.at(-1)).toEqual({ jobId: 'job-1', text: en.jobRunCheckAllowText, approve: true }));
  });

  it('a purchase (P11-B8): what the bot got ready, shown as plain text, and only the button that says it pays says yes', async () => {
    const prepared = 'Harbor Room, 2 people, Friday 8 PM, a deposit at the door';
    const block = { kind: 'purchase' as const, question: 'Step 2 ("Book the table") books or buys something. Should it go through as shown?', prepared, position: 1 };
    const items = [ITEMS[0] as JobItemView, item(1, { title: 'Book the table', needs: ['opentable'], pays: true })];
    const bridge = mock([view({ status: 'blocked', block, items })]);
    open(bridge);
    const card = await panel();
    expect(card).toHaveTextContent(en.jobPurchaseLine);
    expect(within(card).getByText(prepared).tagName).toBe('P');
    expect(within(card).queryByRole('textbox')).toBeNull();
    expect(steps()[1]).toHaveTextContent(en.jobItemPays);
    expect(steps()[1]).toHaveTextContent(fillTemplate(en.jobItemNeeds, { value: 'opentable' }));
    expect(steps()[0]).not.toHaveTextContent(en.jobItemPays);
    const user = userEvent.setup();
    await user.click(within(card).getByRole('button', { name: en.jobPurchaseRefuse }));
    await waitFor(() => expect(bridge.jobAnswers).toEqual([{ jobId: 'job-1', text: en.jobPurchaseRefuseText, approve: false }]));

    act(() => bridge.setJob(view({ status: 'blocked', updatedAt: LATER, block, items })));
    await user.click(await within(card).findByRole('button', { name: en.jobPurchaseAllow }));
    await waitFor(() => expect(bridge.jobAnswers.at(-1)).toEqual({ jobId: 'job-1', text: en.jobPurchaseAllowText, approve: true }));
  });

  it('apps to connect (P11-B8): says where to connect them, and Continue alone answers', async () => {
    const block = { kind: 'connect' as const, question: 'This goal needs "figma" for step 1.', apps: ['figma'], position: 0 };
    const bridge = mock([view({ status: 'blocked', block })]);
    open(bridge);
    const card = await panel();
    const ask = within(card).getByRole('form', { name: en.jobQuestionHeading });
    expect(ask).toHaveTextContent(en.jobBlockConnectHere);
    await userEvent.setup().click(within(ask).getByRole('button', { name: en.jobContinue }));
    await waitFor(() => expect(bridge.jobAnswers).toEqual([{ jobId: 'job-1', text: en.jobAnswerDefault }]));
  });

  it('connect from the question (P12-K4): finds the app, connects it on a press, and the job goes on', async () => {
    const block = { kind: 'connect' as const, question: 'This goal needs "figma" and "vercel".', apps: ['figma', 'vercel'], position: 0 };
    const { bridge, invoke } = watched(mock([view({ status: 'blocked', block })]));
    open(bridge);
    const card = await panel();
    const list = await within(card).findByRole('list', { name: en.jobConnectList });
    expect(await within(list).findByText(en.jobConnectNone)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(await within(list).findByRole('button', { name: 'Connect Figma' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('connection.connect', { serverUrl: 'https://mcp.figma.com/mcp', name: 'Figma' }));
    expect(await within(list).findByText(en.connConnected)).toBeInTheDocument();
    // vercel is still missing, so nothing answers the job by itself.
    expect(bridge.jobAnswers).toEqual([]);
  });

  it('connect from the question (P12-K4): once every app is connected the job is answered', async () => {
    const block = { kind: 'connect' as const, question: 'This goal needs "figma".', apps: ['figma'], position: 0 };
    const bridge = mock([view({ status: 'blocked', block })]);
    open(bridge);
    const card = await panel();
    await userEvent.setup().click(await within(card).findByRole('button', { name: 'Connect Figma' }));
    await waitFor(() => expect(bridge.jobAnswers).toEqual([{ jobId: 'job-1', text: 'I connected figma. Please continue.' }]));
  });

  it('connect from the question (P12-K4): an app already connected shows as connected and is not offered', async () => {
    const block = { kind: 'connect' as const, question: 'This goal needs "notion".', apps: ['notion'], position: 0 };
    const bridge = mock([view({ status: 'blocked', block })]);
    await bridge.invoke('connection.connect', { serverUrl: 'https://mcp.notion.com/mcp', name: 'Notion' });
    open(bridge);
    const card = await panel();
    const list = await within(card).findByRole('list', { name: en.jobConnectList });
    expect(await within(list).findByText(en.connConnected)).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: 'Connect Notion' })).toBeNull();
  });

  it('questions before the plan (P12-B11): numbered, and only a written answer continues', async () => {
    const questions = ['What date is the party?', 'How many guests?'];
    const block = { kind: 'clarify' as const, question: 'Before I plan "Plan a party", I have 2 questions.', questions };
    const bridge = mock([view({ status: 'blocked', block, items: [] })]);
    open(bridge);
    const card = await panel();
    const ask = within(card).getByRole('form', { name: en.jobQuestionHeading });
    expect(ask).toHaveTextContent(en.jobBlockClarify);
    const list = within(ask).getByRole('list', { name: en.jobClarifyQuestions });
    expect(list.tagName).toBe('OL');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(questions);
    const user = userEvent.setup();
    await user.click(within(ask).getByRole('button', { name: en.jobContinue }));
    expect(ask).toHaveTextContent(en.jobAnswerEmpty);
    expect(bridge.jobAnswers).toEqual([]);
    await user.type(within(ask).getByRole('textbox', { name: en.jobAnswerLabel }), 'Saturday, 12 guests');
    await user.click(within(ask).getByRole('button', { name: en.jobContinue }));
    await waitFor(() => expect(bridge.jobAnswers).toEqual([{ jobId: 'job-1', text: 'Saturday, 12 guests' }]));
  });

  it('a cap block takes a new budget, or none when the field is left empty', async () => {
    const bridge = mock([view({ status: 'blocked', spentUsd: 5, block: { kind: 'cap', question: 'The job used its budget. Go on?' } })]);
    open(bridge);
    const card = await panel();
    expect(card).toHaveTextContent(fillTemplate(en.jobBlockCap, { budget: formatUsd(5) }));
    const user = userEvent.setup();
    const money = within(card).getByRole('spinbutton', { name: en.jobNewBudgetLabel });
    await user.type(money, '2000');
    await user.click(within(card).getByRole('button', { name: en.jobContinue }));
    expect(card).toHaveTextContent(en.jobBudgetInvalid);
    expect(bridge.jobAnswers).toEqual([]);
    await user.clear(money);
    await user.type(money, '20');
    await user.click(within(card).getByRole('button', { name: en.jobContinue }));
    await waitFor(() => expect(bridge.jobAnswers).toEqual([{ jobId: 'job-1', text: en.jobAnswerDefault, budgetUsd: 20 }]));
    await waitFor(() => expect(card).toHaveTextContent(fillTemplate(en.jobSpent, { spent: formatUsd(5), budget: formatUsd(20) })));

    // Blocked at the cap again: an empty field is no budget at all.
    act(() => bridge.setJob(view({ status: 'blocked', budgetUsd: 20, spentUsd: 20, updatedAt: LATER, block: { kind: 'cap', question: 'Again?' } })));
    await user.click(await within(card).findByRole('button', { name: en.jobContinue }));
    await waitFor(() => expect(bridge.jobAnswers.at(-1)).toEqual({ jobId: 'job-1', text: en.jobAnswerDefault, budgetUsd: null }));
    // With no budget left the spend still shows, now without a limit (P11-F4).
    await waitFor(() => expect(card).toHaveTextContent(fillTemplate(en.jobSpentNoBudget, { spent: formatUsd(20) })));
    expect(card).not.toHaveTextContent(/Spent \$20\.00 of/);
  });

  it('done: every step proven, no Stop, and a new job can be started', async () => {
    const done = ITEMS.map((i) => ({ ...i, status: 'done' as const, lastFailure: null, proof: `proof ${i.position}` }));
    open(mock([view({ status: 'done', items: done })]));
    const card = await panel();
    expect(card).toHaveTextContent(en.jobStatusDone);
    expect(steps().every((li) => li.textContent?.includes(en.jobItemDone))).toBe(true);
    expect(steps()[2]).toHaveTextContent(`${en.jobProof} proof 2`);
    expect(within(card).queryByRole('button', { name: en.jobStop })).toBeNull();
    expect(await chatMenuItem(userEvent.setup(), en.chatMore, en.jobStartOpen)).toBeVisible();
  });

  it('cancelled: said in words, open steps read as not done', async () => {
    open(mock([view({ status: 'cancelled' })]));
    const card = await panel();
    expect(card).toHaveTextContent(en.jobStatusCancelled);
    expect(steps()[1]).toHaveTextContent(en.jobItemNotDone);
    expect(within(card).queryByRole('button', { name: en.jobStop })).toBeNull();
  });

  it('failed: says it could not finish and which step failed', async () => {
    open(mock([view({ status: 'failed', items: [ITEMS[0] as JobItemView, { ...(ITEMS[1] as JobItemView), status: 'failed' }] })]));
    const card = await panel();
    expect(card).toHaveTextContent(en.jobStatusFailed);
    expect(steps()[1]).toHaveTextContent(en.jobItemFailed);
  });
});

describe('job panel shape', () => {
  it('leads with the goal, then the question, then the steps, and what it used last', async () => {
    const usage = { inputTokens: 12_400, outputTokens: 3_000, workMs: 60_000, runs: 3 };
    open(mock([view({ status: 'blocked', usage, block: { kind: 'decision', question: 'Blue or green?', position: 1 } })]));
    const card = await panel();
    const goal = within(card).getByRole('heading', { name: 'Build and deploy a one-page site' });
    const ask = within(card).getByRole('form', { name: en.jobQuestionHeading });
    const list = within(card).getByRole('list', { name: en.jobStepsLabel });
    await waitFor(() => expect(card.querySelector('.job-spend')).not.toBeNull());
    const spend = card.querySelector('.job-spend') as HTMLElement;
    for (const [a, b] of [[goal, ask], [ask, list], [list, spend]] as const) {
      expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('a step shows its title and the one thing worth knowing; the rest is one press away', async () => {
    open(mock([view()]));
    await panel();
    const [first, second, third] = steps() as [HTMLElement, HTMLElement, HTMLElement];
    // Done: its proof is in sight, what was asked of it is folded.
    expect(within(first).getByText('site/index.html (2.1 KB)').closest('details')).toBeNull();
    expect(within(first).getByText('site/index.html').closest('details')).not.toHaveAttribute('open');
    expect(first).toHaveTextContent(/^Write the landing page/);
    expect(within(first).getByText(en.jobProof)).toHaveClass('sr-only');
    expect(second).toHaveAttribute('aria-current', 'step');
    // Trying again: why the last try failed is in sight, the number of tries is folded.
    expect(within(second).getByText('The page answered 404').closest('details')).toBeNull();
    expect(second.querySelector('.job-item-attempts')?.closest('details')).not.toBeNull();
    // Not started: nothing under the title until it is opened.
    expect(third.querySelector('.job-item-body')).toHaveTextContent('');
    expect(third.querySelector('summary')).toHaveTextContent('Run the tests');
    // Each state has a mark of its own shape.
    expect([first, second, third].map((li) => li.querySelector('.job-item-mark')?.getAttribute('data-state'))).toEqual(['done', 'working', 'open']);
  });

  it('folds a long goal behind a button that says whether it is open', async () => {
    const goal = `Plan the launch. ${'Check every page twice. '.repeat(20)}`.trim();
    open(mock([view({ goal })]));
    const card = await panel();
    const heading = card.querySelector('.job-goal');
    expect(heading).toHaveTextContent(goal);
    expect(heading).toHaveAttribute('data-folded');
    const user = userEvent.setup();
    const more = within(card).getByRole('button', { name: en.jobGoalMore });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(heading).not.toHaveAttribute('data-folded');
    expect(within(card).getByRole('button', { name: en.jobGoalLess })).toHaveAttribute('aria-expanded', 'true');
  });

  it('a bot on a plan shows no money, except against a limit the person set', () => {
    const show = (job: JobView, plan: boolean) => {
      const state = { job, busy: false, problem: null, start: vi.fn(), cancel: vi.fn(), answer: vi.fn() } as unknown as Parameters<typeof JobPanel>[0]['state'];
      const { container, unmount } = render(<JobPanel state={state} formOpen={false} onFormClose={() => undefined} draft="" plan={plan} />);
      const text = container.textContent ?? '';
      unmount();
      return text;
    };
    const free = view({ budgetUsd: null, spentUsd: 0.4, helpers: HELPERS });
    expect(show(free, false)).toContain('$');
    expect(show(free, true)).not.toContain('$');
    expect(show(view({ helpers: [] }), true)).toContain(fillTemplate(en.jobSpent, { spent: formatUsd(1.25), budget: formatUsd(5) }));
  });
});

describe('who pays for a job (through the chat)', () => {
  it.each([
    ['a plan', 'claude', false],
    ['the person\'s own key', 'anthropic', true],
  ] as const)('a bot on %s', async (_name, engine, money) => {
    const bridge = mock([view({ budgetUsd: null, spentUsd: 0.4, helpers: HELPERS })], { bots: [{ ...KEYED, engine }] });
    const onRunSnapshot = vi.fn();
    render(<ChatView bridge={bridge} threadId={THREAD.id} avatar={KEYED.avatar} onRunSnapshot={onRunSnapshot} />);
    const card = await panel();
    // The run panel gets the same answer from the chat, so neither shows dollars for a plan.
    await waitFor(() => expect(onRunSnapshot.mock.lastCall?.[0]).toMatchObject({ plan: !money }));
    expect((card.textContent ?? '').includes('$')).toBe(money);
    expect(card).toHaveTextContent('Compare registrars');
  });

  it("the bot's own planet stands beside the goal and says how the job stands; a chat with no bot has none", async () => {
    render(<ChatView bridge={mock([view({ status: 'blocked', block: { kind: 'decision', question: 'Which?' } })])} threadId={THREAD.id} avatar="rose" />);
    const planet = (await panel()).querySelector('.job-planet .planet');
    expect(planet).toHaveAttribute('data-color', 'rose');
    expect(planet).toHaveAttribute('data-state', 'waiting');
    cleanup();
    open(mock([view()]));
    expect((await panel()).querySelector('.job-planet')).toBeNull();
  });
});

describe('purchaseAmount', () => {
  it.each([
    ['northlight.studio, 1 year, $11.28 from Vercel', '$11.28'],
    ['Cart: example.com, $12.00. Total $12.00', '$12.00'],
    ['$1,200 a year', '$1,200'],
    ['Harbor Room, $20 a person', null],
    ['$9 per month', null],
    ['Item $10, shipping $4', null],
    ['A table for two', null],
    [undefined, null],
  ])('%s: %s', (prepared, amount) => {
    expect(purchaseAmount(prepared)).toBe(amount);
  });

  it('is on the button that says yes', async () => {
    const block = { kind: 'purchase' as const, question: 'Buy northlight.studio?', prepared: 'northlight.studio, 1 year, $11.28', position: 1 };
    open(mock([view({ status: 'blocked', block })]));
    expect(within(await panel()).getByRole('button', { name: 'Buy for $11.28' })).toBeVisible();
  });
});

describe('job actions', () => {
  it('Stop sends job.cancel and the panel says it stopped', async () => {
    const bridge = mock([view()]);
    open(bridge);
    const card = await panel();
    await userEvent.setup().click(within(card).getByRole('button', { name: en.jobStop }));
    await waitFor(() => expect(bridge.jobCancels).toEqual(['job-1']));
    await waitFor(() => expect(card).toHaveTextContent(en.jobStatusCancelled));
  });

  it('the start form starts from the draft and sends job.start with the budget', async () => {
    const { bridge, invoke } = watched(mock());
    open(bridge, { initialDraft: 'Ship the landing page' });
    const user = userEvent.setup();
    await pickChatMenu(user, en.chatMore, en.jobStartOpen);
    const form = screen.getByRole('form', { name: en.jobStartTitle });
    const goal = within(form).getByRole('textbox', { name: en.jobGoalLabel });
    expect(goal).toHaveValue('Ship the landing page');
    expect(goal).toHaveFocus();
    await user.type(goal, ' today');
    await user.type(within(form).getByRole('spinbutton', { name: en.jobBudgetLabel }), '5');
    await user.click(within(form).getByRole('button', { name: en.jobStart }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('job.start', { threadId: THREAD.id, goal: 'Ship the landing page today', budgetUsd: 5, tries: 10 }),
    );
    const card = await panel();
    expect(card).toHaveTextContent(en.jobStatusPlanning);
    expect(screen.queryByRole('form', { name: en.jobStartTitle })).toBeNull();
  });

  it('leaves the budget out when the field is empty, and asks for a goal first', async () => {
    const { bridge, invoke } = watched(mock());
    open(bridge);
    const user = userEvent.setup();
    await pickChatMenu(user, en.chatMore, en.jobStartOpen);
    const form = screen.getByRole('form', { name: en.jobStartTitle });
    await user.click(within(form).getByRole('button', { name: en.jobStart }));
    expect(form).toHaveTextContent(en.jobGoalEmpty);
    await user.type(within(form).getByRole('textbox', { name: en.jobGoalLabel }), 'Tidy the docs');
    await user.click(within(form).getByRole('button', { name: en.jobStart }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('job.start', { threadId: THREAD.id, goal: 'Tidy the docs', tries: 10 }));
  });

  it.each([
    ['JOB_OPEN', en.jobErrOpen],
    ['NOT_FOUND', en.jobErrNotFound],
  ])('says %s in plain words', async (code, words) => {
    open(mock([], { fail: { 'job.start': code } }));
    const user = userEvent.setup();
    await pickChatMenu(user, en.chatMore, en.jobStartOpen);
    const form = screen.getByRole('form', { name: en.jobStartTitle });
    await user.type(within(form).getByRole('textbox', { name: en.jobGoalLabel }), 'Anything');
    await user.click(within(form).getByRole('button', { name: en.jobStart }));
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
  });

  it('an answer to a job that no longer waits says so', async () => {
    // Main moved on meanwhile; the panel has not heard yet.
    const blocked = view({ status: 'blocked', block: { kind: 'decision', question: 'Which one?' } });
    let moved = false;
    const { bridge } = watched(mock(), async (channel) => {
      if (channel === 'job.answer') {
        moved = true;
        return { ok: true, data: { answered: false } };
      }
      if (channel === 'job.get') return { ok: true, data: moved ? { ...blocked, status: 'running', block: null, updatedAt: LATER } : blocked };
      return { ok: true, data: null };
    });
    open(bridge);
    const card = await panel();
    const user = userEvent.setup();
    await user.type(within(card).getByRole('textbox', { name: en.jobAnswerLabel }), 'The first');
    await user.click(within(card).getByRole('button', { name: en.jobContinue }));
    expect(await within(card).findByRole('alert')).toHaveTextContent(en.jobErrStaleAnswer);
  });
});

describe('live job.updated', () => {
  it("updates the panel for this thread's job and ignores other threads and bad payloads", async () => {
    const bridge = mock([view({ status: 'planning', items: [] })]);
    open(bridge);
    const card = await panel();
    expect(card).toHaveTextContent(en.jobStatusPlanning);

    act(() => bridge.emitJobUpdated({ ...view({ id: 'job-other', threadId: OTHER.id, goal: 'Somebody else' }), updatedAt: LATER }));
    act(() => bridge.emitJobUpdated({ ...view(), status: 'exploded', updatedAt: LATER }));
    expect(card).toHaveTextContent(en.jobStatusPlanning);
    expect(card).not.toHaveTextContent('Somebody else');

    act(() => bridge.setJob(view({ updatedAt: LATER })));
    await waitFor(() => expect(card).toHaveTextContent(fillTemplate(en.jobStatusRunning, { done: '1', total: '3' })));
    expect(steps()).toHaveLength(3);
    // The status line is a polite live region: one announcement per change, never the checklist.
    expect(card.querySelector('[aria-live="polite"]')).toHaveTextContent(fillTemplate(en.jobStatusRunning, { done: '1', total: '3' }));

    // An older view of the same job arriving late never steps back.
    act(() => bridge.emitJobUpdated(view({ status: 'planning', items: [], updatedAt: AT })));
    expect(card).toHaveTextContent(fillTemplate(en.jobStatusRunning, { done: '1', total: '3' }));
  });
});

describe('a job blocked on a sign-in', () => {
  it('shows the state, the spend, each step and both actions', async () => {
    open(mock([view({ status: 'blocked', block: { kind: 'login', question: 'Sign in to Vercel, then continue', position: 1 } })]));
    const card = await panel();
    expect(card).toHaveTextContent(en.jobStatusBlocked);
    expect(card).toHaveTextContent(en.jobBlockLogin);
    expect(card).toHaveTextContent(fillTemplate(en.jobSpent, { spent: formatUsd(1.25), budget: formatUsd(5) }));
    const [first, second] = steps();
    expect(first).toHaveTextContent(en.jobItemDone);
    expect(second).toHaveTextContent(en.jobItemNeedsYou);
    expect(within(card).getByRole('button', { name: en.jobContinue })).toBeVisible();
    expect(within(card).getByRole('button', { name: en.jobStop })).toBeVisible();
  });
});

describe('mock bridge job.* (like main)', () => {
  it('starts one unfinished job per thread, pushes it, and refuses unknown threads and bad payloads', async () => {
    const bridge = mock();
    const pushed: unknown[] = [];
    const off = bridge.onJobUpdated((p) => pushed.push(p));
    const started = await startJob(bridge, { threadId: THREAD.id, goal: '  Ship it  ', budgetUsd: 3 });
    expect(started).toMatchObject({ ok: true, value: { status: 'planning', goal: 'Ship it', budgetUsd: 3, items: [] } });
    expect(pushed).toHaveLength(1);
    expect(await startJob(bridge, { threadId: THREAD.id, goal: 'Another' })).toEqual({ ok: false, code: 'JOB_OPEN' });
    expect(await startJob(bridge, { threadId: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5eff', goal: 'x' })).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await startJob(bridge, { threadId: OTHER.id, goal: '   ' })).toEqual({ ok: false, code: 'INVALID_PAYLOAD' });
    expect(await startJob(bridge, { threadId: OTHER.id, goal: 'x', budgetUsd: 0 })).toEqual({ ok: false, code: 'INVALID_PAYLOAD' });
    expect(await getJob(bridge, OTHER.id)).toEqual({ ok: true, value: { job: null } });
    off();
    expect(bridge.jobListenerCount()).toBe(0);
  });

  it('answers only a blocked job, and cancels only an unfinished one', async () => {
    const bridge = mock([view()]);
    expect(await answerJob(bridge, { jobId: 'job-1', text: 'go' })).toEqual({ ok: true, value: { answered: false } });
    expect(await answerJob(bridge, { jobId: 'job-1', text: '  ' })).toEqual({ ok: false, code: 'INVALID_PAYLOAD' });
    expect(await answerJob(bridge, { jobId: 'nope', text: 'go' })).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await cancelJob(bridge, 'job-1')).toEqual({ ok: true, value: { cancelled: true } });
    expect(await cancelJob(bridge, 'job-1')).toEqual({ ok: true, value: { cancelled: false } });
    expect(bridge.job('job-1')?.status).toBe('cancelled');
  });
});

describe('job usage (P11-F4)', () => {
  const USED = { inputTokens: 12_400, outputTokens: 3_000, workMs: 60_000, runs: 3 };

  it('reads the usage as sent', () => {
    expect(readJobView(view({ usage: USED }))?.usage).toEqual(USED);
  });

  it('shows tokens in and out, and at the end of the line the time it worked, once a run has worked', async () => {
    const bridge = mock([view()]);
    open(bridge);
    const card = await panel();
    expect(card.querySelector('.job-usage')).toBeNull();
    act(() => bridge.setJob(view({ usage: USED, updatedAt: LATER })));
    const used = fillTemplate(en.jobUsage, { input: formatCount(12_400), output: formatCount(3_000) });
    await waitFor(() => expect(card.querySelector('.job-usage')).toHaveTextContent(`${used} ${en.runPanelTime} ${formatLatency(60_000)}`));
  });

  it('shows what a job without a budget has spent, small amounts included, and nothing before it spends', async () => {
    const bridge = mock([view({ budgetUsd: null, spentUsd: 0 })]);
    open(bridge);
    const card = await panel();
    expect(card).not.toHaveTextContent(/Spent/);
    act(() => bridge.setJob(view({ budgetUsd: null, spentUsd: 0.042, usage: USED, updatedAt: LATER })));
    await waitFor(() => expect(card).toHaveTextContent(fillTemplate(en.jobSpentNoBudget, { spent: '$0.04' })));
    expect(card).not.toHaveTextContent(/Spent \$0\.04 of/);
  });

  it('says less than a cent in words, never with more decimals than money has', async () => {
    open(mock([view({ budgetUsd: null, spentUsd: 0.0006 })]));
    const card = await panel();
    // Money waits until the chat knows that a key pays.
    await waitFor(() => expect(card.querySelector('.job-spend')).toHaveTextContent(fillTemplate(en.jobSpentNoBudget, { spent: en.costUnderCent })));
    const line = card.querySelector('.job-spend');
    const amount = line?.querySelector('bdi');
    expect(amount).toHaveAttribute('dir', 'ltr');
    expect(amount).toHaveTextContent(en.costUnderCent);
  });

  it('marks a spend that is partly an estimate, with or without a budget', async () => {
    const bridge = mock([view({ budgetUsd: null, spentUsd: 0.04, spentEstimated: true })]);
    open(bridge);
    const card = await panel();
    const line = () => card.querySelector('.job-spend');
    await waitFor(() => expect(line()).toHaveTextContent(fillTemplate(en.jobSpentNoBudget, { spent: '≈$0.04' })));
    expect(line()).toHaveAttribute('data-cost-estimated', 'true');
    expect(line()).toHaveAttribute('title', en.costEstimatedHint);
    expect(line()).toHaveTextContent(en.costEstimatedWord);
    act(() => bridge.setJob(view({ budgetUsd: 5, spentUsd: 1.25, spentEstimated: true, updatedAt: LATER })));
    await waitFor(() => expect(line()).toHaveTextContent(fillTemplate(en.jobSpent, { spent: `≈${formatUsd(1.25)}`, budget: formatUsd(5) })));
    act(() => bridge.setJob(view({ budgetUsd: 5, spentUsd: 1.5, spentEstimated: false, updatedAt: new Date(Date.parse(LATER) + 60_000).toISOString() })));
    await waitFor(() => expect(line()).not.toHaveAttribute('data-cost-estimated'));
    expect(line()).not.toHaveTextContent('≈');
  });

  it('gives no speed: tokens a second say nothing about a job', () => {
    const text = jobUsageText(view({ usage: USED }), (k) => en[k]);
    expect(text).toBe(fillTemplate(en.jobUsage, { input: formatCount(12_400), output: formatCount(3_000) }));
  });
});

describe('site warnings before a job starts (P12-D3)', () => {
  it('shows one hint per site the goal names, and still starts the job', async () => {
    const { bridge, invoke } = watched(
      mock([], {
        siteWarnings: [
          { host: 'linkedin.com', reason: 'known' },
          { host: 'shop.example.com', reason: 'learned' },
        ],
      }),
    );
    open(bridge, { initialDraft: 'Post the job ad on LinkedIn' });
    const user = userEvent.setup();
    await pickChatMenu(user, en.chatMore, en.jobStartOpen);
    const form = screen.getByRole('form', { name: en.jobStartTitle });
    expect(await within(form).findByText(fillTemplate(en.jobSiteWarningKnown, { host: 'linkedin.com' }))).toBeVisible();
    expect(within(form).getByText(fillTemplate(en.jobSiteWarningLearned, { host: 'shop.example.com' }))).toBeVisible();
    expect(invoke).toHaveBeenCalledWith('job.siteWarnings', { goal: 'Post the job ad on LinkedIn' });
    await user.click(within(form).getByRole('button', { name: en.jobStart }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('job.start', expect.objectContaining({ goal: 'Post the job ad on LinkedIn' })));
  });

  it('shows nothing for an empty goal or an off-shape answer', async () => {
    const bridge = mock([], { siteWarnings: [{ host: 'linkedin.com', reason: 'guess' }] });
    open(bridge);
    const user = userEvent.setup();
    await pickChatMenu(user, en.chatMore, en.jobStartOpen);
    const form = screen.getByRole('form', { name: en.jobStartTitle });
    await user.type(within(form).getByRole('textbox', { name: en.jobGoalLabel }), 'Post on LinkedIn');
    await waitFor(() => expect(bridge.siteWarningGoals).toContain('Post on LinkedIn'));
    expect(within(form).queryByRole('list')).toBeNull();
  });
});

describe('getSiteWarnings', () => {
  it('reads a checked list and refuses extra keys or too many', async () => {
    const ok = mock([], { siteWarnings: [{ host: 'x.com', reason: 'known' }] });
    expect(await getSiteWarnings(ok, 'tweet on x.com')).toEqual({ ok: true, value: [{ host: 'x.com', reason: 'known' }] });
    const extra = mock([], { siteWarnings: [{ host: 'x.com', reason: 'known', why: 'secret' }] });
    expect(await getSiteWarnings(extra, 'x.com')).toEqual({ ok: false, code: 'BAD_RESPONSE' });
    const many = mock([], { siteWarnings: Array.from({ length: 6 }, (_, i) => ({ host: `s${i}.com`, reason: 'known' })) });
    expect(await getSiteWarnings(many, 'sites')).toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });
});
