import { BLOCK_PREPARED_MAX, BLOCK_QUESTION_MAX, type JobBlock } from '@majarra/shared';
import type { JobItem } from './job-store.js';

/** What a step says when the person left it out: it is closed, and never counted as done. */
export const STEP_SKIPPED = 'You skipped this step';
/** Failed tries on one step after which, in God mode, the other steps get their turn first. */
const ROUND_TRIES = 10;
/** Steps that wait come after every step that can work; what is added is the time of their last look. */
const WAITS = Number.MAX_SAFE_INTEGER / 2;

export const isSkipped = (item: JobItem): boolean => item.status === 'failed' && item.lastFailure === STEP_SKIPPED;
export const isParked = (item: JobItem): boolean => item.status === 'open' && item.parked !== undefined;
/** Nothing has to wait for it any more. */
const settled = (item: JobItem): boolean => item.status === 'done' || isSkipped(item);

/** The tasks a step is a part of, nearest first. */
function tasksOf(items: readonly JobItem[], item: JobItem): JobItem[] {
  const chain: JobItem[] = [];
  for (let at = item.parent; at !== null; ) {
    const task = items.find((i) => i.position === at);
    if (task === undefined || chain.includes(task)) break;
    chain.push(task);
    at = task.parent;
  }
  return chain;
}

/** The earlier steps a step, or a task it is part of, needs first and that are not settled yet. */
export function waitsFor(items: readonly JobItem[], item: JobItem): number[] {
  const tasks = tasksOf(items, item);
  const needs = new Set([item, ...tasks].flatMap((i) => i.after ?? []));
  return items.filter((i) => needs.has(i.position) && !tasks.includes(i) && !settled(i)).map((i) => i.position);
}

/**
 * Agents (2026-12-19): the step to work next: the first open one whose subtasks are all done, so
 * subtasks come before the task they make up. Undefined when none can go on.
 *
 * God mode (2026-12-24): a parked step, and every step that needs one, is left out. With `goRound`
 * a step that keeps failing, or that waits for a mail, lets the others go first, and of several that
 * wait the one looked at longest ago comes first (`looked`: when, by position).
 */
export function nextItem(items: readonly JobItem[], goRound = false, looked: ReadonlyMap<number, number> = new Map()): JobItem | undefined {
  const free = items.filter((i) => i.status === 'open' && i.parked === undefined && items.every((c) => c.parent !== i.position || settled(c)));
  const ready = free.filter((i) => waitsFor(items, i).length === 0);
  // Nothing is parked and still nothing is ready: the plan's steps wait for each other in a ring.
  const list = ready.length === 0 && !items.some(isParked) ? free : ready;
  if (!goRound) return list[0];
  const later = (i: JobItem): number => (i.waitSince === null ? Math.floor(i.attempts / ROUND_TRIES) : WAITS + (looked.get(i.position) ?? 0));
  return list.reduce<JobItem | undefined>((best, i) => (best === undefined || later(i) < later(best) ? i : best), undefined);
}

const steps = (n: number): string => `${n} ${n === 1 ? 'step' : 'steps'}`;
const named = (item: JobItem): string => `Step ${item.position + 1} ("${item.title.slice(0, 120)}")`;

/** Only parked steps are left: what is done, what each parked step needs, and what waits for them. */
export function parkedBlock(items: readonly JobItem[]): JobBlock {
  const parked = items.filter(isParked);
  const yours = parked.filter((i) => i.parked?.with === undefined);
  const done = items.filter((i) => i.status === 'done').length;
  const skipped = items.filter(isSkipped).length;
  const waiting = items.filter((i) => i.status === 'open' && !yours.includes(i));
  const lines = [
    ...yours.map((i) => `${named(i)}: ${i.parked?.text ?? ''}`),
    ...waiting.map((i) => {
      const first = i.parked?.with === undefined ? waitsFor(items, i) : [i.parked.with];
      return first.length === 0 ? `${named(i)} waits for its own parts` : `${named(i)} waits for ${first.length === 1 ? 'step' : 'steps'} ${first.map((p) => p + 1).join(', ')}`;
    }),
  ];
  return {
    kind: 'parked',
    question: `${done} of ${steps(items.length)} ${done === 1 ? 'is' : 'are'} done${skipped > 0 ? ` and ${steps(skipped)} left out` : ''}. ${steps(yours.length)} ${yours.length === 1 ? 'waits' : 'wait'} for you${waiting.length > 0 ? `, and ${steps(waiting.length)} for ${yours.length === 1 ? 'it' : 'them'}` : ''}.`.slice(0, BLOCK_QUESTION_MAX),
    prepared: lines.join('\n').slice(0, BLOCK_PREPARED_MAX),
  };
}
