import { withoutPastedSecrets } from '@majarra/core';
import { isSkipped, type JobView } from '@majarra/shared';

/**
 * P11-B2: when a goal-mode job stops for the person (a block), finishes or fails while Majarra's
 * window is not in front, the system tells them once with a desktop notification. Clicking it brings
 * the window back, where the app's own notice and the job view say the rest. The notification names
 * the goal and why it waits, never the bot's question or what it prepared: those can hold details
 * that should not sit on a lock screen.
 */

/** What the notifier shows; Electron's Notification takes the same two strings. */
export interface JobAlert {
  readonly title: string;
  readonly body: string;
}

export interface JobAlerterDeps {
  /** Show one desktop notification; `onClick` brings the window back. */
  notify: (alert: JobAlert, onClick: () => void) => void;
  /** True while a Majarra window has focus: then the app's own notice is enough. */
  isFocused: () => boolean;
  /** Bring a Majarra window to the front. */
  focus: () => void;
  /** Also tell the person's phone (P11-B2), at the same moments. Must not throw. */
  toPhone?: (job: JobView) => void;
}

/** How many jobs the alerter remembers, so one moment is never told twice. */
export const ALERT_MEMORY = 200;

/** Longest goal the title carries; the rest is cut with an ellipsis. */
export const ALERT_GOAL_MAX = 60;

/** Why a job waits, by its block's kind; the body reads "Waiting on you: <reason>." */
const REASONS: Readonly<Record<NonNullable<JobView['block']>['kind'], string>> = Object.freeze({
  login: 'a sign-in only you can do',
  payment: 'a payment only you can make',
  captcha: 'a human check only you can pass',
  decision: 'a decision',
  cap: 'its spending limit was reached',
  stuck: 'a step it could not finish',
  run_check: 'your OK to run a script from the workspace',
  connect: 'apps to connect',
  purchase: 'your yes to a purchase',
  clarify: 'a few questions before it plans',
  secret: 'a key only you can add',
  parked: 'steps that need you',
  god_over: 'God mode ended before the work did',
});

/** The goal on one line, cut to ALERT_GOAL_MAX characters. */
export function alertGoal(goal: string): string {
  const line = withoutPastedSecrets(goal).replace(/\s+/g, ' ').trim();
  const chars = [...line];
  return chars.length <= ALERT_GOAL_MAX ? line : `${chars.slice(0, ALERT_GOAL_MAX - 1).join('').trimEnd()}…`;
}

/**
 * The moment a job is worth a notification for, as a key: a new block (its kind and question),
 * done or failed. Null while it plans, works or after the person stopped it themselves.
 */
export function alertKey(job: JobView): string | null {
  switch (job.status) {
    case 'blocked':
      return job.block ? `blocked:${job.block.kind}:${job.block.position ?? ''}:${job.block.question}` : null;
    case 'done':
    case 'failed':
      return job.status;
    default:
      return null;
  }
}

/** The notification for a job in that moment. */
export function jobAlert(job: JobView): JobAlert | null {
  const title = alertGoal(job.goal);
  switch (job.status) {
    case 'blocked':
      return job.block ? { title, body: `Waiting on you: ${REASONS[job.block.kind]}.` } : null;
    case 'done':
      return { title, body: job.items.some(isSkipped) ? 'Done, except for what you skipped.' : 'Done. Every step passed its check.' };
    case 'failed':
      return { title, body: 'Stopped. It could not finish a step.' };
    default:
      return null;
  }
}

/**
 * Feed it every job.updated view. It notifies once per moment (the same block pushed again, a
 * spend update, a restart that resumes the job: no second notification), and only when no Majarra
 * window has focus. Never throws: a failed notification is not the job's problem.
 */
export function createJobAlerter(deps: JobAlerterDeps): (job: JobView) => void {
  const seen = new Map<string, string | null>();
  return (job) => {
    const key = alertKey(job);
    const before = seen.get(job.id);
    // Newest last, so the oldest job is the one forgotten once the memory is full.
    seen.delete(job.id);
    seen.set(job.id, key);
    if (seen.size > ALERT_MEMORY) seen.delete(seen.keys().next().value as string);
    if (key === null || key === before) return;
    try {
      if (deps.isFocused()) return;
      deps.toPhone?.(job);
      const alert = jobAlert(job);
      if (alert) deps.notify(alert, deps.focus);
    } catch {
      // No notification is fine; the in-app notice still shows.
    }
  };
}
