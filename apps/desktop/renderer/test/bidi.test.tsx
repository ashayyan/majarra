import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { segmentLine } from '../src/messages/bidi';
import { BidiText } from '../src/messages/BidiText';

interface Isolate {
  start: number;
  end: number;
  text: string;
  dir: 'rtl' | 'ltr';
}
interface BidiCase {
  id: string;
  text: string;
  baseDirection: 'rtl' | 'ltr';
  isolates: Isolate[];
}

// QA's full corpus (P1-Q0) when it is on the branch, otherwise a few copied cases.
const corpusPath = resolve(process.cwd(), '../../../e2e/fixtures/bidi/cases.json');
const localPath = resolve(process.cwd(), 'test/fixtures/bidi-local.json');
const raw = JSON.parse(readFileSync(existsSync(corpusPath) ? corpusPath : localPath, 'utf8')) as
  | BidiCase[]
  | { cases: BidiCase[] };
const cases = Array.isArray(raw) ? raw : raw.cases;

const STRONG_RTL = /(?=\p{L})\p{Script_Extensions=Arabic}/u;
const STRONG_LTR = /(?!\p{Script_Extensions=Arabic})\p{L}/u;

describe('segmentLine against the bidi corpus', () => {
  it('has cases to check', () => {
    expect(cases.length).toBeGreaterThan(5);
  });

  describe.each(cases)('$id', (c) => {
    it('finds the base direction and the isolates', () => {
      const { base, parts } = segmentLine(c.text);
      expect(base).toBe(c.baseDirection);
      const isolates = parts
        .filter((p) => p.dir)
        .map((p) => ({ start: p.start, end: p.start + p.text.length, text: p.text, dir: p.dir }));
      expect(isolates).toEqual(c.isolates.map(({ start, end, text, dir }) => ({ start, end, text, dir })));
    });

    it('keeps every character', () => {
      expect(segmentLine(c.text).parts.map((p) => p.text).join('')).toBe(c.text);
    });

    it('renders <bdi> isolates and leaves no opposite letters outside them', () => {
      const { container } = render(<BidiText text={c.text} />);
      const line = container.querySelector('[data-line]') as HTMLElement;
      expect(line.getAttribute('dir')).toBe(c.baseDirection);
      const bdis = [...line.querySelectorAll('bdi')];
      expect(bdis.map((b) => [b.textContent, b.getAttribute('dir')])).toEqual(
        c.isolates.map((i) => [i.text, i.dir]),
      );
      const clone = line.cloneNode(true) as Element;
      clone.querySelectorAll('bdi').forEach((b) => b.remove());
      const opposite = c.baseDirection === 'rtl' ? STRONG_LTR : STRONG_RTL;
      expect(clone.textContent ?? '').not.toMatch(opposite);
    });
  });
});

describe('segmentLine edge cases', () => {
  it('treats an empty line as rtl with no parts', () => {
    expect(segmentLine('')).toEqual({ base: 'rtl', parts: [] });
  });

  it("keeps an apostrophe inside an English word in one isolate", () => {
    const iso = segmentLine("قال don't worry").parts.filter((p) => p.dir);
    expect(iso.map((p) => p.text)).toEqual(["don't worry"]);
  });

  it('uses a forced base for a piece of a line', () => {
    expect(segmentLine('hello', 'rtl').base).toBe('rtl');
    expect(segmentLine('hello', 'rtl').parts).toEqual([{ text: 'hello', start: 0, dir: 'ltr' }]);
  });
});

// Reviewer's MAJOR items on #14 (bidi.ts:140/153/169). The same four cases go into QA's corpus
// via #13; mirrored here so they run whether or not the corpus is on the branch.
describe('segmentLine: #14 review cases', () => {
  const isolatesOf = (text: string) =>
    segmentLine(text)
      .parts.filter((p) => p.dir)
      .map((p) => ({ text: p.text, start: p.start, dir: p.dir }));
  const at = (text: string, piece: string, dir: 'ltr' | 'rtl') => ({
    text: piece,
    start: text.indexOf(piece),
    dir,
  });

  it('keeps the final vowel mark inside an Arabic isolate in English prose', () => {
    const text = 'Please review مُحَمَّدٌ before Thursday.';
    expect(segmentLine(text).base).toBe('ltr');
    expect(isolatesOf(text)).toEqual([at(text, 'مُحَمَّدٌ', 'rtl')]);
  });

  it.each(['-12.5', '+12.5', '-1.5%'])('isolates the signed decimal %s whole in Arabic prose', (n) => {
    const text = `كانت النتيجة ${n} درجة`;
    expect(isolatesOf(text)).toEqual([at(text, n, 'ltr')]);
  });

  it('still isolates a spaced phone number as one piece', () => {
    const text = 'اتصل على +966 50 123 4567 الحين';
    expect(isolatesOf(text)).toEqual([at(text, '+966 50 123 4567', 'ltr')]);
  });

  it('isolates the English on both sides of a URL in an Arabic line', () => {
    const text = 'افتح Chrome https://example.org then click Settings ثم ارجع';
    expect(isolatesOf(text)).toEqual([
      at(text, 'Chrome', 'ltr'),
      at(text, 'https://example.org', 'ltr'),
      at(text, 'then click Settings', 'ltr'),
    ]);
  });

  it('does not let a bracket close across a special token', () => {
    const text = 'شف (see https://example.org) تمام';
    const parts = segmentLine(text).parts;
    expect(parts.map((p) => p.text).join('')).toBe(text);
    expect(isolatesOf(text).map((p) => p.text)).toContain('https://example.org');
  });
});
