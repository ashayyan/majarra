import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  coveredMask,
  expectedBaseDirection,
  ISOLATE_KINDS,
  loadBidiCorpus,
  STRONG_LTR,
  STRONG_RTL,
  validateBidiCorpus,
} from '../fixtures/bidi/index.js';

const corpus = loadBidiCorpus();
const schema = JSON.parse(readFileSync(new URL('../fixtures/bidi/schema.json', import.meta.url), 'utf8')) as {
  properties: { cases: { items: { required: string[]; properties: { isolates: { items: { required: string[]; properties: { kind: { enum: string[] } } } } } } } };
};

describe('AC7 bidi corpus (P1-Q0)', () => {
  it('has at least 30 cases with unique ids', () => {
    expect(corpus.cases.length).toBeGreaterThanOrEqual(30);
    expect(new Set(corpus.cases.map((c) => c.id)).size).toBe(corpus.cases.length);
  });

  it('validator and schema.json agree on keys and kinds', () => {
    const item = schema.properties.cases.items;
    expect(item.required.sort()).toEqual(['baseDirection', 'id', 'isolates', 'note', 'text']);
    expect(item.properties.isolates.items.required.sort()).toEqual(['dir', 'end', 'kind', 'start', 'text']);
    expect(item.properties.isolates.items.properties.kind.enum).toEqual([...ISOLATE_KINDS]);
  });

  it('rejects malformed corpora', () => {
    const good = JSON.parse(JSON.stringify(corpus)) as { cases: Record<string, unknown>[] };
    const bad = (mutate: (c: Record<string, unknown>) => void) => {
      const copy = JSON.parse(JSON.stringify(good)) as { cases: Record<string, unknown>[] };
      const first = copy.cases[0];
      if (!first) throw new Error('empty corpus');
      mutate(first);
      return () => validateBidiCorpus(copy);
    };
    expect(bad((c) => { delete c['baseDirection']; })).toThrow(/missing "baseDirection"/);
    expect(bad((c) => { c['baseDirection'] = 'auto'; })).toThrow(/bad baseDirection/);
    expect(bad((c) => { c['extra'] = 1; })).toThrow(/unknown key "extra"/);
    expect(bad((c) => { c['isolates'] = [{ start: 3, end: 1, text: 'x', dir: 'ltr', kind: 'url' }]; })).toThrow(/bad end/);
    expect(() => validateBidiCorpus({ version: 1, rule: 'r', cases: good.cases.slice(0, 5) })).toThrow(/at least 30/);
  });

  it('covers every category the task names', () => {
    const kinds = new Set(corpus.cases.flatMap((c) => c.isolates.map((i) => i.kind)));
    for (const k of ['url', 'path', 'code', 'number', 'mention', 'english', 'arabic']) expect(kinds).toContain(k);
    const texts = corpus.cases.map((c) => c.text);
    expect(texts.some((t) => /C:\\Users\\/.test(t))).toBe(true);
    expect(texts.some((t) => /\p{Extended_Pictographic}/u.test(t))).toBe(true);
    expect(texts.some((t) => /[.!؟?,]$/.test(t))).toBe(true);
    expect(corpus.cases.filter((c) => c.baseDirection === 'ltr').length).toBeGreaterThanOrEqual(5);
  });

  it("includes Reviewer's #14 regression cases", () => {
    const ids = new Set(corpus.cases.map((c) => c.id));
    for (const id of ['arabic-trailing-harakat', 'english-name-bold', 'number-signed-decimal', 'url-between-english']) {
      expect(ids.has(id)).toBe(true);
    }
  });

  describe.each(corpus.cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    it('isolate offsets match their text, in order, without overlap', () => {
      let prevEnd = 0;
      for (const iso of c.isolates) {
        expect(iso.start).toBeGreaterThanOrEqual(prevEnd);
        expect(iso.end).toBeLessThanOrEqual(c.text.length);
        expect(c.text.slice(iso.start, iso.end)).toBe(iso.text);
        expect(iso.text).toBe(iso.text.trim());
        prevEnd = iso.end;
      }
    });

    it('isolate direction matches its kind', () => {
      for (const iso of c.isolates) expect(iso.dir).toBe(iso.kind === 'arabic' ? 'rtl' : 'ltr');
    });

    it('base direction follows the first strong character outside the isolates', () => {
      expect(expectedBaseDirection(c)).toBe(c.baseDirection);
    });

    it('every opposite-direction letter sits inside an isolate', () => {
      const opposite = c.baseDirection === 'rtl' ? STRONG_LTR : STRONG_RTL;
      const covered = coveredMask(c);
      const loose: string[] = [];
      for (let k = 0; k < c.text.length; k++) {
        const ch = c.text.charAt(k);
        if (opposite.test(ch) && !covered[k]) loose.push(ch);
      }
      expect(loose).toEqual([]);
    });

    it('sentence punctuation stays outside the isolates', () => {
      for (const iso of c.isolates) expect(iso.text).not.toMatch(/[.,!?؟،;:]$/u);
    });
  });
});
