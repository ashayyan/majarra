/**
 * Agents (2026-12-19): a job's plan as a tree. A step may be a subtask of an earlier one (its
 * `parent`, by position). Main works the first open step whose subtasks are all done, so subtasks
 * come before the task they make up; the panel says the same.
 */
import type { JobHelperView, JobItemView, JobView } from '../bridge';

export interface JobNode {
  readonly item: JobItemView;
  readonly children: readonly JobNode[];
}

/** The steps as tasks with their subtasks, in plan order. A step whose task is missing stands alone. */
export function jobTree(items: readonly JobItemView[]): JobNode[] {
  const positions = new Set(items.map((i) => i.position));
  const childrenOf = new Map<number, JobItemView[]>();
  const roots: JobItemView[] = [];
  for (const item of items) {
    const parent = item.parent;
    // A parent comes earlier in the plan; anything else (a loop, a gap) is shown at the top.
    if (parent === undefined || parent >= item.position || !positions.has(parent)) roots.push(item);
    else childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), item]);
  }
  const build = (item: JobItemView, depth: number): JobNode => ({
    item,
    children: depth >= 3 ? [] : (childrenOf.get(item.position) ?? []).map((c) => build(c, depth + 1)),
  });
  return roots.map((r) => build(r, 1));
}

/** The steps a step waits for: the ones it comes after that are not done yet. */
export const waitsFor = (job: Pick<JobView, 'items'>, item: JobItemView): number[] =>
  (item.after ?? []).filter((p) => job.items.some((i) => i.position === p && i.status !== 'done'));

/** The step main works next, as it picks it: the first open one that waits for nothing and whose subtasks are all done. -1 when none. */
export function currentPosition(job: Pick<JobView, 'items'>): number {
  const next = job.items.find((i) => i.status === 'open' && !i.parked && waitsFor(job, i).length === 0 && job.items.every((c) => c.parent !== i.position || c.status === 'done'));
  return next?.position ?? -1;
}

/** The helpers a step's turns started. */
export function helpersOf(job: Pick<JobView, 'helpers'>, position: number): JobHelperView[] {
  return job.helpers.filter((h) => h.step === position);
}
