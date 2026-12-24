/** A chat's plan: one draft at a time, the newest; the person's words are kept, and only the newest draft can be decided. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { PLAN_TEXT_MAX } from '@majarra/shared';
import { PlanError, PlanStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let plans: PlanStore;
let threadId: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  plans = new PlanStore(db);
  threadId = new ThreadStore(db).create({ title: 't' }).id;
});
afterEach(() => db.close());

const conflict = (run: () => unknown): void => {
  let thrown: unknown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(PlanError);
  expect((thrown as PlanError).code).toBe('PLAN_CONFLICT');
};

describe('PlanStore', () => {
  it('a newer draft takes the place of the one before, which can then not be saved or decided', () => {
    const first = plans.draft(threadId, null, 'first');
    plans.save(first.id, 'my words');
    expect(plans.get(threadId)).toMatchObject({ id: first.id, text: 'my words', status: 'draft' });
    const second = plans.draft(threadId, null, 'second');
    expect(plans.get(threadId)).toMatchObject({ id: second.id, text: 'second' });
    conflict(() => plans.save(first.id, 'late'));
    conflict(() => plans.decide(first.id, 'approved'));
    expect(plans.get(threadId)?.text).toBe('second');
  });

  it('answers the last plan after it is decided, and takes an approval back', () => {
    const { id } = plans.draft(threadId, null, 'plan');
    plans.decide(id, 'approved');
    expect(plans.get(threadId)).toMatchObject({ id, status: 'approved' });
    conflict(() => plans.save(id, 'too late'));
    plans.reopen(id);
    expect(plans.get(threadId)).toMatchObject({ id, status: 'draft' });
    plans.decide(id, 'dismissed');
    expect(plans.get(threadId)?.status).toBe('dismissed');
  });

  it('cuts a longer plan, says so, and never cuts a letter in half', () => {
    const { text } = plans.draft(threadId, null, '😀'.repeat(20_000));
    expect(text.length).toBeLessThanOrEqual(PLAN_TEXT_MAX);
    expect(text).toMatch(/😀\n\n\[This plan was longer than 31,000 characters\. The rest was left out\.\]$/u);
  });

  it('keeps plan mode with the chat', () => {
    expect(plans.modeOn(threadId)).toBe(false);
    plans.setMode(threadId, true);
    expect(new PlanStore(db).modeOn(threadId)).toBe(true);
    expect(new ThreadStore(db).get(threadId)?.planMode).toBe(true);
    plans.setMode(threadId, false);
    expect(plans.modeOn(threadId)).toBe(false);
    expect(plans.modeOn('nobody')).toBe(false);
  });
});
