/**
 * P2-B4: the summary's index of exact ids, paths and error lines is extracted with regexes
 * before any model runs (Hermes' anchor index), so the guarantee never depends on the model.
 */
import { describe, expect, it } from 'vitest';
import { emptyIndex, extractIndex, mergeIndex } from '../../src/context/context-index.js';
import { estimateTokens } from '../../src/context/token-estimate.js';
import { FIXTURE_ERRORS, FIXTURE_IDS, FIXTURE_MESSAGES, FIXTURE_PATHS } from './fixture.js';

describe('extractIndex (P2-B4)', () => {
  const index = extractIndex(FIXTURE_MESSAGES.map((m) => m.text));

  it.each(FIXTURE_IDS)('keeps id %s verbatim', (id) => {
    expect(index.ids).toContain(id);
  });
  it.each(FIXTURE_PATHS)('keeps path %s verbatim', (path) => {
    expect(index.paths).toContain(path);
  });
  it.each(FIXTURE_ERRORS)('keeps error line %s verbatim', (line) => {
    expect(index.errors).toContain(line);
  });

  it('lists each entry once, in first-seen order', () => {
    for (const list of [index.ids, index.paths, index.errors]) expect(new Set(list).size).toBe(list.length);
    expect(index.ids.indexOf('P2-B4')).toBeLessThan(index.ids.indexOf('ENGINE_CRASHED'));
  });

  it('does not take plain words, dates or numbers for ids', () => {
    const plain = extractIndex(['We met on 2026-12-11 at 10:30 and agreed on a well-known plan with 42 steps.']);
    expect(plain).toEqual(emptyIndex());
  });

  it('does not take a URL path for a file path', () => {
    const i = extractIndex(['see https://example.com/docs/guide.md now']);
    expect(i.ids).toEqual(['https://example.com/docs/guide.md']);
    expect(i.paths).toEqual([]);
  });
});

describe('mergeIndex (P2-B4)', () => {
  it('appends new entries after old ones without duplicates', () => {
    const a = { ids: ['a1-x'], paths: ['a/b.ts'], errors: ['Error: one'], decisions: ['use sqlite'] };
    const b = { ids: ['a1-x', 'b2-y'], paths: ['c/d.ts'], errors: ['Error: one'], decisions: ['ship friday'] };
    expect(mergeIndex(a, b)).toEqual({
      ids: ['a1-x', 'b2-y'],
      paths: ['a/b.ts', 'c/d.ts'],
      errors: ['Error: one'],
      decisions: ['use sqlite', 'ship friday'],
    });
  });

  it('drops the oldest entries first to stay under a token cap', () => {
    const errors = Array.from({ length: 200 }, (_, i) => `Error: failure number ${i} in module m${i}`);
    const merged = mergeIndex(emptyIndex(), { ...emptyIndex(), errors }, 500);
    expect(estimateTokens(JSON.stringify(merged))).toBeLessThanOrEqual(500);
    expect(merged.errors.at(-1)).toBe(errors.at(-1));
    expect(merged.errors).not.toContain(errors[0]);
  });
});
