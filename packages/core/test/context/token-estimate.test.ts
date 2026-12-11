/** P2-B4: a cheap token estimate with no tokenizer, conservative (over, not under) for a cap. */
import { describe, expect, it } from 'vitest';
import { estimateTokens } from '../../src/context/token-estimate.js';

const ENGLISH =
  'The orchestrator keeps one warm process per thread. When that process is gone, the next turn ' +
  'rebuilds the conversation from our own history, so the recovery block must stay small and cheap. ';
const ARABIC =
  'يحتفظ المنسق بعملية دافئة واحدة لكل محادثة. وعندما تنتهي تلك العملية، يعيد الدور التالي بناء ' +
  'المحادثة من سجلنا الخاص، لذلك يجب أن تبقى كتلة الاستعادة صغيرة ورخيصة. ';

describe('estimateTokens (P2-B4)', () => {
  it('is 0 for empty text and grows with length', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('a')).toBeGreaterThan(0);
    expect(estimateTokens(ENGLISH.repeat(2))).toBeGreaterThan(estimateTokens(ENGLISH));
  });

  it('English prose: between chars/4.5 (real tokenizers ~4) and chars/2.5, never under', () => {
    const text = ENGLISH.repeat(20);
    const t = estimateTokens(text);
    expect(t).toBeGreaterThanOrEqual(text.length / 4.5);
    expect(t).toBeLessThanOrEqual(text.length / 2.5);
  });

  it('Arabic prose: between chars/2.5 and chars/1, and costlier per char than English', () => {
    const text = ARABIC.repeat(20);
    const t = estimateTokens(text);
    expect(t).toBeGreaterThanOrEqual(text.length / 2.5);
    expect(t).toBeLessThanOrEqual(text.length);
    expect(t / text.length).toBeGreaterThan(estimateTokens(ENGLISH) / ENGLISH.length);
  });

  it('counts harakat (Arabic diacritics) as Arabic characters', () => {
    expect(estimateTokens('يُحِبُّ')).toBeGreaterThan(estimateTokens('يحب'));
  });

  it('punctuation-heavy text (JSON, code) costs more per char than prose', () => {
    const json = JSON.stringify({ role: 'user', text: 'x', ids: ['a1', 'b2'], path: '/a/b.ts' }).repeat(10);
    expect(estimateTokens(json) / json.length).toBeGreaterThan(estimateTokens(ENGLISH) / ENGLISH.length);
  });

  it('is additive within rounding: whole ≤ sum of parts', () => {
    const parts = [ENGLISH, ARABIC, '{"a":1}', '😀 emoji'];
    const sum = parts.reduce((s, p) => s + estimateTokens(p), 0);
    expect(estimateTokens(parts.join(''))).toBeLessThanOrEqual(sum);
  });
});
