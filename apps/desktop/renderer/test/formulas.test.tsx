import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBlockStream } from '../src/messages/blockStream';
import { drawFormula } from '../src/messages/formula';
import { parseInline, parseMarkdown } from '../src/messages/markdown';
import { Message } from '../src/messages/Message';

// jsdom gives MathML elements no style, which browsers do.
beforeAll(() => {
  Object.defineProperty(Element.prototype, 'style', { configurable: true, get: () => ({}) });
});
afterAll(() => {
  Reflect.deleteProperty(Element.prototype, 'style');
});

const kinds = (text: string) => parseInline(text).map((part) => part.kind);
const formulas = (text: string) => parseInline(text).flatMap((part) => (part.kind === 'math' ? [part.tex] : []));

describe('formulas in the words', () => {
  it('reads \\( \\), \\[ \\], $$ $$ and a sure $ $', () => {
    expect(formulas('So \\(a+b\\) and \\[c\\] and $$d$$ and $\\frac{1}{2}$, $x$.')).toEqual(['a+b', 'c', 'd', '\\frac{1}{2}', 'x']);
  });

  it.each(['It costs $5 and $10.', 'costs $5_000 or $6_000', 'set $HOME_DIR and $PATH_2', 'a $ x^2 $ b', 'echo `$x^2$`', 'US$x^2$', '$5$ each', 'from $3 to $4^ more'])('sees none in "%s"', (text) => {
    expect(formulas(text)).toEqual([]);
  });

  it('keeps the source beside the formula', () => {
    expect(parseInline('a $x^2$ b')).toEqual([{ kind: 'text', text: 'a ' }, { kind: 'math', text: '$x^2$', tex: 'x^2' }, { kind: 'text', text: ' b' }]);
    expect(kinds('no close \\(a+b')).toEqual(['text']);
  });

  it('is quick on a line full of open signs', () => {
    for (const sign of ['$', '\\(', '\\[', '$$ ', '$a ', '\\\\']) {
      const from = performance.now();
      parseInline(sign.repeat(50_000));
      expect(performance.now() - from, sign).toBeLessThan(200);
    }
  });
});

describe('formulas on their own lines', () => {
  const math = (tex: string) => ({ kind: 'math', tex });

  it('reads one line, many lines and a math fence', () => {
    expect(parseMarkdown('$$ x^2 $$')).toEqual([math('x^2')]);
    expect(parseMarkdown('So:\n$$\nx\n= y\n$$\nthen')).toEqual([{ kind: 'paragraph', lines: ['So:'] }, math('x\n= y'), { kind: 'paragraph', lines: ['then'] }]);
    expect(parseMarkdown('\\[\na\n\\]')).toEqual([math('a')]);
    expect(parseMarkdown('  \\[ a \\]')).toEqual([math('a')]);
    expect(parseMarkdown('```math\na\n\nb\n```')).toEqual([math('a\n\nb')]);
  });

  it('shows what is not finished as it is written', () => {
    expect(parseMarkdown('$$\nx')).toEqual([{ kind: 'paragraph', lines: ['$$', 'x'] }]);
    expect(parseMarkdown('$$\nx\n\n$$')).toHaveLength(2);
    expect(parseMarkdown('```math\na')).toEqual([{ kind: 'code', lang: 'math', code: 'a', open: true }]);
  });

  it('is quick on lines that each open one', () => {
    const from = performance.now();
    parseMarkdown('\\[\n'.repeat(60_000));
    parseMarkdown('$$ a\n'.repeat(60_000));
    expect(performance.now() - from).toBeLessThan(1000);
  });

  it('streams to the same blocks as a full reading, at every step', () => {
    const text = 'So:\n$$\nx\n\n= y\n$$\nthen \\[ a \\]\n\n\\[\nb\n```\nc\n\n\\]\n```\n\n> $$\n> q\n> $$\n\n$$\nz\n$$\n\n```math\na\n\nb\n```\nend $x$';
    const stream = createBlockStream();
    for (let i = 1; i <= text.length; i++) expect(stream.update(text.slice(0, i)), String(i)).toEqual(parseMarkdown(text.slice(0, i)));
  });
});

describe('drawing a formula', () => {
  it('gives MathML', () => {
    const drawn = drawFormula('\\frac{a}{b}', true);
    expect(drawn?.tagName).toBe('math');
    expect(drawn?.querySelector('mfrac')).not.toBeNull();
  });

  it.each(['\\href{https://a.b}{x}', '\\url{https://a.b}', '\\includegraphics{https://a.b/c.png}', '\\htmlId{app}{x}', '\\style{color:red}{x}', '\\frac{1', '\\nosuchthing x'])('refuses %s', (tex) => {
    expect(drawFormula(tex, false)).toBeNull();
  });

  it('leaves no address and no id in the page', () => {
    const drawn = drawFormula('\\label{root} x \\ref{root} \\tag{root}', true);
    expect(drawn).not.toBeNull();
    expect(drawn?.outerHTML).not.toMatch(/ (?:id|href|src)=/);
  });

  it('ends a formula that calls itself without end', () => {
    expect(drawFormula('\\def\\a{\\a\\a}\\a', false)).toBeNull();
  });

  it('keeps no style attribute, which the window refuses', () => {
    expect(drawFormula('{\\prescript{14}{6}{C}}', true)?.outerHTML).not.toContain('style=');
  });
});

describe('a reply with a formula', () => {
  it('draws it in place of its source', async () => {
    const { container } = render(<Message role="assistant" text={'Area $\\pi r^2$ and:\n$$\n\\frac{a}{b}\n$$'} />);
    await waitFor(() => expect(container.querySelectorAll('math')).toHaveLength(2));
    expect(container).not.toHaveTextContent('\\pi');
    expect(container).not.toHaveTextContent('$$');
  });

  it('shows the source where the TeX is wrong', async () => {
    render(<Message role="assistant" text={'Good $x^2$, bad $\\frac{1$.'} />);
    await waitFor(() => expect(document.querySelector('math')).not.toBeNull());
    expect(screen.getByText('$\\frac{1$')).toBeInTheDocument();
  });

  it('draws one in bold words too', async () => {
    const { container } = render(<Message role="assistant" text={'**Area: $\\pi r^2$**'} />);
    await waitFor(() => expect(container.querySelector('strong math')).not.toBeNull());
  });

  it('Temml is not in the start bundle: one module names it, and that one is loaded on first use', () => {
    const src = join(process.cwd(), 'src');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
    const read = (f: string) => readFileSync(join(src, f), 'utf8');
    expect(files.filter((f) => /['"]temml/.test(read(f))).map((f) => f.replace(/\\/g, '/'))).toEqual(['messages/formula.ts']);
    expect(files.filter((f) => /^import (?!type)[^;]*\/formula'/m.test(read(f)))).toEqual([]);
  });
});
