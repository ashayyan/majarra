import { describe, expect, it } from 'vitest';
import { checkCitations } from '../../src/index.js';

const six = [1, 2, 3, 4, 5, 6].map((n) => ({ n }));

describe('the numbers an answer cites', () => {
  it('[7] with six sources is reported missing', () => {
    expect(checkCitations('It rained [2]. It also snowed [7][2], and more [1, 9].', six)).toEqual({ cited: [1, 2], missing: [7, 9] });
  });

  it('[1] inside a code block is not a citation', () => {
    expect(checkCitations('Use `a[1]` or:\n```js\nconst b = a[2];\n```\nas said[3].', six)).toEqual({ cited: [3], missing: [] });
    expect(checkCitations('~~~\n[1]\n```\n[2]\n~~~\n[4]', six)).toEqual({ cited: [4], missing: [] });
    expect(checkCitations('``x ` [1]`` [5]', six)).toEqual({ cited: [5], missing: [] });
    expect(checkCitations('[1]\n```\n[2] never closed', six)).toEqual({ cited: [1], missing: [] });
  });

  it('a link, a list box and a word in brackets are not citations', () => {
    expect(checkCitations('[1](https://a.example) [x] [ ] [note] [12345] [0]\n[2]: https://b.example', six)).toEqual({ cited: [], missing: [] });
  });

  it('a very long answer of brackets is read at once', () => {
    const started = performance.now();
    checkCitations('['.repeat(300_000), six);
    checkCitations('`'.repeat(299_999), six);
    checkCitations('` '.repeat(150_000), six);
    checkCitations('[1,'.repeat(100_000), six);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
