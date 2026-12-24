import { afterEach, beforeEach, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { SAVED_PROMPTS_MAX } from '@majarra/shared';
import { SavedPromptError, SavedPrompts, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let prompts: SavedPrompts;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  prompts = new SavedPrompts(db);
});
afterEach(() => db.close());

it('keeps prompts by name, changes one in its place, and removes one', () => {
  prompts.save({ name: 'weekly', text: 'Write the week' });
  prompts.save({ name: 'Brief', text: 'Make it short' });
  const [brief, weekly] = prompts.list();
  expect([brief?.name, weekly?.name]).toEqual(['Brief', 'weekly']);
  prompts.save({ id: weekly?.id ?? '', name: 'Weekly', text: 'Write the week in ten lines' });
  expect(new SavedPrompts(db).list()).toEqual([brief, { id: weekly?.id, name: 'Weekly', text: 'Write the week in ten lines' }]);
  expect(prompts.remove(brief?.id ?? '')).toHaveLength(1);
  expect(prompts.remove(brief?.id ?? '')).toHaveLength(1);
});

it('refuses to change one that is gone, and one past the most it keeps', () => {
  expect(() => prompts.save({ id: 'gone', name: 'a', text: 'b' })).toThrow(SavedPromptError);
  for (let i = 0; i < SAVED_PROMPTS_MAX; i += 1) prompts.save({ name: `p${i}`, text: 'x' });
  expect(() => prompts.save({ name: 'one more', text: 'x' })).toThrow(expect.objectContaining({ code: 'FULL' }) as Error);
  expect(prompts.list()).toHaveLength(SAVED_PROMPTS_MAX);
});
