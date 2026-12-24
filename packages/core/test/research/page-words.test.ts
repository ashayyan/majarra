import { describe, expect, it } from 'vitest';
import { pageWords } from '../../src/index.js';

describe('the words of a page', () => {
  it('reads the title, the text and the links, and leaves out scripts, styles and comments', () => {
    const out = pageWords(
      '<!doctype html><html><head><title>A &amp; B\n news</title><style>p{color:red}</style><script>var x = "<p>no</p>";</script></head>' +
        '<body><!-- hidden <a href="/no">no</a> --><h1>Head</h1><p>One <b>bo</b>ld &lt;tag&gt; &#8217;&#x2019; &nbsp;end</p><a class=x href="/next?a=1&amp;b=2">Next</a><a href=\'https://other.example/x\'>o</a><a href=rel>r</a></body></html>',
      'https://site.example/dir/page',
    );
    expect(out.title).toBe('A & B news');
    expect(out.text).toBe('Head\nOne bold <tag> ’’ end\nNextor');
    expect(out.links).toEqual(['https://site.example/next?a=1&b=2', 'https://other.example/x', 'https://site.example/dir/rel']);
  });

  it('a page cut off in the middle of anything still reads', () => {
    for (const end of ['<p', '<p class="a', '<!-- x', '<script>x', '&am', '<']) expect(pageWords(`<p>words</p>${end}`, 'https://a.example/').text).toMatch(/^words/);
  });

  it.each([
    ['open scripts', '<script '],
    ['scripts', '<script>'],
    ['comments', '<!--'],
    ['open links', '<a '],
    ['signs', '<'],
    ['titles', '<title>'],
    ['ampersands', '&'],
    ['links with no end', '<a href="'],
    ['open quotes', "<p '"],
    ['closing signs', '</'],
    ['quoted link words', `<a ${' href="'.repeat(700)}">`],
    ['link words', `<a ${'\thref='.repeat(700)}>`],
  ])('a page of nothing but %s does not hold up the app', (_name, piece) => {
    const started = performance.now();
    pageWords(piece.repeat(Math.ceil(1_000_000 / piece.length)), 'https://a.example/');
    expect(performance.now() - started).toBeLessThan(1_500);
  });
});
