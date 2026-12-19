/** Agents (2026-12-19): helper limits, and plans as a tree of tasks and subtasks. */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HELPER_LIMITS,
  HELPERS_PARALLEL_MAX,
  HELPERS_PER_TASK_MAX,
  JOB_ITEMS_MAX,
  helperLimitsOf,
  jobItemViewSchema,
  jobRequestSchemas,
  parseIpcRequest,
  planDepth,
  planSchema,
} from '../src/index.js';

const THREAD = '6f8c6a3e-2b9f-4c1d-8e7a-0b1c2d3e4f50';
const file = (path: string) => ({ kind: 'file', path }) as const;

describe('helper limits', () => {
  it('a missing or bad stored value is the default', () => {
    expect(helperLimitsOf(null, null)).toEqual(DEFAULT_HELPER_LIMITS);
    expect(DEFAULT_HELPER_LIMITS).toEqual({ perTask: 16, parallel: 3 });
    expect(helperLimitsOf(40, 5)).toEqual({ perTask: 40, parallel: 5 });
    expect(helperLimitsOf(HELPERS_PER_TASK_MAX + 1, 0)).toEqual(DEFAULT_HELPER_LIMITS);
    expect(helperLimitsOf(2.5, HELPERS_PARALLEL_MAX + 1)).toEqual(DEFAULT_HELPER_LIMITS);
  });

  it('the IPC takes limits in range, or null for the defaults', () => {
    expect(parseIpcRequest('thread.helpers', { threadId: THREAD }).ok).toBe(true);
    expect(parseIpcRequest('thread.setHelpers', { threadId: THREAD, limits: { perTask: 50, parallel: 8 } }).ok).toBe(true);
    expect(parseIpcRequest('thread.setHelpers', { threadId: THREAD, limits: null }).ok).toBe(true);
    expect(parseIpcRequest('thread.setHelpers', { threadId: THREAD, limits: { perTask: 51, parallel: 3 } }).ok).toBe(false);
    expect(parseIpcRequest('thread.setHelpers', { threadId: THREAD, limits: { perTask: 5, parallel: 9 } }).ok).toBe(false);
    expect(parseIpcRequest('thread.setHelpers', { threadId: THREAD, limits: { perTask: 5, parallel: 0 } }).ok).toBe(false);
  });
});

describe('a plan as a tree', () => {
  it('"do 1 to 8" is one task with eight subtasks, each with its own check', () => {
    const plan = [
      { title: 'Do the eight things', by: 'helpers' },
      ...Array.from({ length: 8 }, (_, i) => ({ title: `Thing ${i + 1}`, evidence: file(`out/${i + 1}.md`), parent: 0, by: 'self' })),
    ];
    const parsed = planSchema.safeParse(plan);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.[0]?.evidence).toBeUndefined();
    expect(parsed.data?.filter((i) => i.parent === 0)).toHaveLength(8);
  });

  it('a subtask comes after its task, the tree is three levels at most, and a leaf needs evidence', () => {
    expect(planSchema.safeParse([{ title: 'Self', evidence: file('a'), parent: 0 }]).success).toBe(false);
    expect(planSchema.safeParse([{ title: 'Later', evidence: file('a'), parent: 1 }, { title: 'B', evidence: file('b') }]).success).toBe(false);
    const three = [{ title: 'A' }, { title: 'B', parent: 0 }, { title: 'C', evidence: file('c'), parent: 1 }];
    expect(planSchema.safeParse(three).success).toBe(true);
    expect(planDepth(three, 2)).toBe(2);
    const four = [{ title: 'A' }, { title: 'B', parent: 0 }, { title: 'C', parent: 1 }, { title: 'D', evidence: file('d'), parent: 2 }];
    expect(planSchema.safeParse(four).success).toBe(false);
    expect(planSchema.safeParse([{ title: 'No proof' }]).success).toBe(false);
    expect(planSchema.safeParse([{ title: 'Who', evidence: file('a'), by: 'someone' }]).success).toBe(false);
  });

  it('takes up to JOB_ITEMS_MAX steps', () => {
    const many = Array.from({ length: JOB_ITEMS_MAX }, (_, i) => ({ title: `S${i}`, evidence: file(`s${i}`) }));
    expect(JOB_ITEMS_MAX).toBe(60);
    expect(planSchema.safeParse(many).success).toBe(true);
    expect(planSchema.safeParse([...many, { title: 'one more', evidence: file('x') }]).success).toBe(false);
  });

  it('a task proved by its subtasks shows with no evidence, and a subtask names its task', () => {
    const base = { title: 'T', status: 'open', attempts: 0, lastFailure: null, proof: null, needs: [], pays: false } as const;
    expect(jobItemViewSchema.safeParse({ ...base, position: 0, evidence: null, by: 'helpers' }).success).toBe(true);
    expect(jobItemViewSchema.safeParse({ ...base, position: 1, evidence: file('a'), parent: 0 }).success).toBe(true);
  });

  it('job.start takes goal mode', () => {
    expect(jobRequestSchemas['job.start'].safeParse({ threadId: THREAD, goal: 'g', persist: true }).success).toBe(true);
    expect(jobRequestSchemas['job.start'].safeParse({ threadId: THREAD, goal: 'g', persist: 'yes' }).success).toBe(false);
  });
});
