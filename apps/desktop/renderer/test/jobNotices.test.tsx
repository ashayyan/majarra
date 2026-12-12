/**
 * P11-B2 job notices: a goal-mode job on another thread that waits on you, finished or failed, is
 * said once in the corner, with Open and Dismiss. English and Arabic; copy is read from the catalogues.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JobBlockKind, JobView } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { fillTemplate } from '../src/galaxy/model';
import { JobNotices, jobNoticeKey, jobNoticeText, MAX_JOB_NOTICES, NOTICE_GOAL_MAX, noticeGoal } from '../src/jobs/JobNotices';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const COPY: Record<Locale, typeof en> = { ar, en };
const AT = '2026-12-11T08:00:00.000Z';
const THREAD = SAMPLE_THREADS[0]?.id ?? 'thread-a';
const OTHER = SAMPLE_THREADS[1]?.id ?? 'thread-b';

function view(over: Partial<JobView> = {}): JobView {
  return {
    id: 'job-1',
    threadId: OTHER,
    goal: 'Build the shop site',
    status: 'running',
    budgetUsd: null,
    block: null,
    items: [],
    spentUsd: 0,
    spentEstimated: false,
    usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 },
    helpers: [],
    createdAt: AT,
    updatedAt: AT,
    ...over,
  };
}

const blocked = (kind: JobBlockKind = 'decision', question = 'Which domain?', over: Partial<JobView> = {}) =>
  view({ status: 'blocked', block: { kind, question, prepared: 'Three domains compared', position: 1 }, ...over });

function show(bridge: MockBridge, { locale = 'en' as Locale, openThreadId = THREAD as string | null, onOpen = vi.fn() } = {}) {
  const utils = render(
    <I18nProvider locale={locale}>
      <JobNotices bridge={bridge} openThreadId={openThreadId} onOpen={onOpen} />
    </I18nProvider>,
  );
  return { ...utils, onOpen };
}

const region = (locale: Locale = 'en') => screen.queryByRole('region', { name: COPY[locale].jobNoticesLabel });
const mock = () => createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });

describe('job notice model', () => {
  it('keys a moment by its block, done or failed, and nothing while the job works', () => {
    expect(jobNoticeKey(view())).toBeNull();
    expect(jobNoticeKey(view({ status: 'cancelled' }))).toBeNull();
    expect(jobNoticeKey(blocked('decision', 'A?'))).not.toBe(jobNoticeKey(blocked('decision', 'B?')));
    expect(jobNoticeKey(view({ status: 'done' }))).toBe('done');
  });

  it('has words for every block kind in both languages', () => {
    for (const kind of ['login', 'payment', 'captcha', 'decision', 'cap', 'stuck'] as const) {
      const text = jobNoticeText(blocked(kind));
      expect(text?.reason).toBeTruthy();
      for (const locale of ['en', 'ar'] as const) expect(COPY[locale][text?.reason as keyof typeof en]).toBeTruthy();
    }
    expect(jobNoticeText(view({ status: 'failed' }))?.tone).toBe('error');
    expect(jobNoticeText(view())).toBeNull();
  });

  it('cuts a long goal and keeps it on one line', () => {
    expect(noticeGoal(' Build\n the  site ')).toBe('Build the site');
    expect([...noticeGoal('ا'.repeat(200))]).toHaveLength(NOTICE_GOAL_MAX);
  });
});

describe('JobNotices (P11-B2)', () => {
  it('says once that a job on another thread waits on you, with why, and never the question', () => {
    const bridge = mock();
    show(bridge);
    expect(region()).toBeNull();
    act(() => bridge.emitJobUpdated(blocked('payment', 'Pay $12 at shop.example?')));
    const notices = region();
    expect(notices).not.toBeNull();
    const text = (notices as HTMLElement).textContent ?? '';
    expect(text).toContain(fillTemplate(en.jobNoticeBlocked, { name: 'Build the shop site' }).replace(/«|»/g, ''));
    expect(text).toContain(en.jobNoticePayment);
    expect(text).not.toContain('shop.example');
    expect(text).not.toContain('Three domains');
  });

  it('shows nothing for the thread on screen, whose job view already says it', () => {
    const bridge = mock();
    show(bridge, { openThreadId: OTHER });
    act(() => bridge.emitJobUpdated(blocked()));
    act(() => bridge.emitJobUpdated(view({ status: 'done' })));
    expect(region()).toBeNull();
  });

  it('does not tell the same moment twice after a dismiss, and tells a new question', async () => {
    const user = userEvent.setup();
    const bridge = mock();
    show(bridge);
    act(() => bridge.emitJobUpdated(blocked('decision', 'A?')));
    await user.click(screen.getByRole('button', { name: fillTemplate(en.jobNoticeDismissLabel, { name: 'Build the shop site' }) }));
    expect(region()).toBeNull();
    act(() => bridge.emitJobUpdated(blocked('decision', 'A?', { spentUsd: 2, updatedAt: '2026-12-11T09:00:00.000Z' })));
    expect(region()).toBeNull();
    act(() => bridge.emitJobUpdated(blocked('decision', 'B?')));
    expect(region()).not.toBeNull();
  });

  it('goes away once the job moves on, and says done or failed when it ends', () => {
    const bridge = mock();
    show(bridge);
    act(() => bridge.emitJobUpdated(blocked()));
    act(() => bridge.emitJobUpdated(view()));
    expect(region()).toBeNull();
    act(() => bridge.emitJobUpdated(view({ status: 'done' })));
    expect(region()?.textContent).toContain(en.jobNoticeDone.replace('{name}', 'Build the shop site'));
    act(() => bridge.emitJobUpdated(view({ id: 'job-2', goal: 'Ship the app', status: 'failed' })));
    expect(within(region() as HTMLElement).getByRole('alert').textContent).toContain(en.jobNoticeFailed.replace('{name}', 'Ship the app'));
  });

  it('opens the job thread and clears the notice', async () => {
    const user = userEvent.setup();
    const bridge = mock();
    const { onOpen } = show(bridge);
    act(() => bridge.emitJobUpdated(blocked()));
    await user.click(screen.getByRole('button', { name: fillTemplate(en.jobNoticeOpenLabel, { name: 'Build the shop site' }) }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'job-1', threadId: OTHER }));
    expect(region()).toBeNull();
  });

  it('clears a notice when its thread is opened some other way', () => {
    const bridge = mock();
    const { rerender, onOpen } = show(bridge);
    act(() => bridge.emitJobUpdated(blocked()));
    rerender(
      <I18nProvider locale="en">
        <JobNotices bridge={bridge} openThreadId={OTHER} onOpen={onOpen} />
      </I18nProvider>,
    );
    expect(region()).toBeNull();
  });

  it('keeps at most three, the newest', () => {
    const bridge = mock();
    show(bridge);
    for (let i = 0; i < MAX_JOB_NOTICES + 2; i += 1) act(() => bridge.emitJobUpdated(view({ id: `job-${i}`, goal: `Goal ${i}`, status: 'done' })));
    const text = region()?.textContent ?? '';
    expect(text).not.toContain('Goal 0');
    expect(text).not.toContain('Goal 1');
    expect(text).toContain(`Goal ${MAX_JOB_NOTICES + 1}`);
    expect(screen.getAllByRole('button', { name: /^Dismiss/ })).toHaveLength(MAX_JOB_NOTICES);
  });

  it('speaks Arabic', () => {
    const bridge = mock();
    show(bridge, { locale: 'ar' });
    act(() => bridge.emitJobUpdated(blocked('login')));
    const text = region('ar')?.textContent ?? '';
    expect(text).toContain(ar.jobNoticeLogin);
    expect(screen.getByRole('button', { name: fillTemplate(ar.jobNoticeOpenLabel, { name: 'Build the shop site' }) })).toBeTruthy();
  });
});
