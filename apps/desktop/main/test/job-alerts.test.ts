import { describe, expect, it, vi } from 'vitest';
import type { JobView } from '@majarra/shared';
import { ALERT_GOAL_MAX, ALERT_MEMORY, alertGoal, alertKey, createJobAlerter, jobAlert, type JobAlert } from '../src/job-alerts.js';

const view = (over: Partial<JobView> = {}): JobView => ({
  id: 'job-1',
  threadId: 'thread-1',
  goal: 'Build the shop site',
  status: 'running',
  budgetUsd: null,
  block: null,
  items: [],
  spentUsd: 0,
  spentEstimated: false,
  usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 },
  helpers: [],
  createdAt: '2026-12-11T10:00:00.000Z',
  updatedAt: '2026-12-11T10:00:00.000Z',
  ...over,
});

const blocked = (kind: NonNullable<JobView['block']>['kind'], question = 'Which domain?', over: Partial<JobView> = {}) =>
  view({ status: 'blocked', block: { kind, question, prepared: 'Card number 4111 in a form', position: 2 }, ...over });

function setup(focused = false) {
  const shown: JobAlert[] = [];
  const clicks: (() => void)[] = [];
  const focus = vi.fn();
  let isFocused = focused;
  const alert = createJobAlerter({
    notify: (a, onClick) => {
      shown.push(a);
      clicks.push(onClick);
    },
    isFocused: () => isFocused,
    focus,
  });
  return { alert, shown, clicks, focus, setFocused: (f: boolean) => (isFocused = f) };
}

describe('job alerts (P11-B2)', () => {
  it('says why a blocked job waits, and never the question or what was prepared', () => {
    const job = blocked('payment', 'Pay $12 for shop.example?');
    expect(jobAlert(job)).toEqual({ title: 'Build the shop site', body: 'Waiting on you: a payment only you can make.' });
    const text = JSON.stringify(jobAlert(job));
    expect(text).not.toContain('shop.example');
    expect(text).not.toContain('4111');
  });

  it('has words for every block kind, done and failed', () => {
    for (const kind of ['login', 'payment', 'captcha', 'decision', 'cap', 'stuck'] as const) {
      expect(jobAlert(blocked(kind))?.body).toMatch(/^Waiting on you: .+\.$/);
    }
    expect(jobAlert(view({ status: 'done' }))?.body).toBe('Done. Every step passed its check.');
    const skipped: JobView['items'][number] = { position: 0, title: 'Buy it', evidence: null, status: 'failed', attempts: 0, lastFailure: 'You skipped this step', proof: null, needs: [], pays: false };
    expect(jobAlert(view({ status: 'done', items: [skipped] }))?.body).toBe('Done, except for what you skipped.');
    expect(jobAlert(view({ status: 'failed' }))?.body).toBe('Stopped. It could not finish a step.');
    expect(jobAlert(view({ status: 'running' }))).toBeNull();
    expect(jobAlert(view({ status: 'cancelled' }))).toBeNull();
  });

  it('puts the goal on one line and cuts a long one', () => {
    expect(alertGoal('  Build\n the   site ')).toBe('Build the site');
    const long = alertGoal('x'.repeat(300));
    expect([...long]).toHaveLength(ALERT_GOAL_MAX);
    expect(long.endsWith('…')).toBe(true);
  });

  it('leaves out a key that was sent as it is: a notification can sit on a lock screen', () => {
    const key = ['gh', 'p_'].join('') + 'a1B2'.repeat(9);
    expect(alertGoal(`Push with ${key} today`)).toBe('Push with [key] today');
    expect(jobAlert(view({ goal: `Push with ${key}`, status: 'done' }))?.title).toBe('Push with [key]');
  });

  it('keys a moment by the block, so a new question is a new moment', () => {
    expect(alertKey(view())).toBeNull();
    expect(alertKey(blocked('decision', 'A?'))).not.toBe(alertKey(blocked('decision', 'B?')));
    expect(alertKey(view({ status: 'done' }))).toBe('done');
  });

  it('notifies once per moment while the window is not in front', () => {
    const { alert, shown } = setup();
    alert(view());
    alert(blocked('decision'));
    alert(blocked('decision', 'Which domain?', { spentUsd: 3 }));
    expect(shown).toHaveLength(1);
    alert(view());
    alert(blocked('decision'));
    expect(shown).toHaveLength(2);
    alert(view({ status: 'done' }));
    alert(view({ status: 'done' }));
    expect(shown.map((a) => a.body)).toEqual([
      'Waiting on you: a decision.',
      'Waiting on you: a decision.',
      'Done. Every step passed its check.',
    ]);
  });

  it('stays quiet while Majarra has focus, and does not tell that moment later', () => {
    const { alert, shown, setFocused } = setup(true);
    alert(blocked('login'));
    setFocused(false);
    alert(blocked('login'));
    expect(shown).toHaveLength(0);
    alert(view({ status: 'cancelled' }));
    expect(shown).toHaveLength(0);
  });

  it('brings the window back on click', () => {
    const { alert, clicks, focus } = setup();
    alert(view({ status: 'failed' }));
    clicks[0]?.();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('keeps separate jobs apart and forgets the oldest past its memory', () => {
    const { alert, shown } = setup();
    alert(blocked('decision', 'Q', { id: 'a' }));
    alert(blocked('decision', 'Q', { id: 'b' }));
    expect(shown).toHaveLength(2);
    for (let i = 0; i < ALERT_MEMORY; i += 1) alert(view({ id: `other-${i}` }));
    alert(blocked('decision', 'Q', { id: 'a' }));
    expect(shown).toHaveLength(3);
  });

  it('never throws when the notifier does', () => {
    const alert = createJobAlerter({
      notify: () => {
        throw new Error('no notifications here');
      },
      isFocused: () => false,
      focus: () => undefined,
    });
    expect(() => alert(view({ status: 'done' }))).not.toThrow();
  });
});
