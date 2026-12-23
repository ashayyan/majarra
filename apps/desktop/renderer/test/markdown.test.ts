import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown, safeHref } from '../src/messages/markdown';

describe('parseMarkdown', () => {
  it('groups lines into paragraphs split by blank lines', () => {
    expect(parseMarkdown('First line\nSecond line\n\nParagraph')).toEqual([
      { kind: 'paragraph', lines: ['First line', 'Second line'] },
      { kind: 'paragraph', lines: ['Paragraph'] },
    ]);
  });

  it('reads a closed fence with its language', () => {
    expect(parseMarkdown('Run:\n```bash\npnpm install\npnpm test\n```')).toEqual([
      { kind: 'paragraph', lines: ['Run:'] },
      { kind: 'code', lang: 'bash', code: 'pnpm install\npnpm test', open: false },
    ]);
  });

  it('marks a fence still streaming as open', () => {
    expect(parseMarkdown('```ts\nconst a = 1;')).toEqual([
      { kind: 'code', lang: 'ts', code: 'const a = 1;', open: true },
    ]);
  });

  it('reads bullet and numbered lists', () => {
    expect(parseMarkdown('- one\n- two\n\n1. first\n2. second')).toEqual([
      { kind: 'list', ordered: false, items: ['one', 'two'] },
      { kind: 'list', ordered: true, items: ['first', 'second'] },
    ]);
  });

  it('reads headings up to level 3', () => {
    expect(parseMarkdown('# Title\n#### Smaller')).toEqual([
      { kind: 'heading', level: 1, text: 'Title' },
      { kind: 'heading', level: 3, text: 'Smaller' },
    ]);
  });

  it('keeps raw HTML as plain text', () => {
    expect(parseMarkdown('<img src=x onerror=alert(1)>')).toEqual([
      { kind: 'paragraph', lines: ['<img src=x onerror=alert(1)>'] },
    ]);
  });

  it('returns nothing for empty text', () => {
    expect(parseMarkdown('')).toEqual([]);
  });
});

describe('parseInline', () => {
  it('splits inline code, bold and links', () => {
    expect(parseInline('Run `pnpm test` then **read** [the guide](https://majarra.app/docs)')).toEqual([
      { kind: 'text', text: 'Run ' },
      { kind: 'code', text: 'pnpm test' },
      { kind: 'text', text: ' then ' },
      { kind: 'strong', text: 'read' },
      { kind: 'text', text: ' ' },
      { kind: 'link', text: 'the guide', href: 'https://majarra.app/docs' },
    ]);
  });

  it('turns an unsafe link into its plain label', () => {
    expect(parseInline('[press](javascript:alert(1))')).toEqual([{ kind: 'text', text: 'press)' }]);
  });
});

describe('safeHref', () => {
  it('allows http and https only', () => {
    expect(safeHref('https://a.b/c')).toBe('https://a.b/c');
    expect(safeHref('http://a.b')).toBe('http://a.b');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('file:///C:/x')).toBeNull();
    expect(safeHref('data:text/html,x')).toBeNull();
  });
});
