import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown, safeHref } from '../src/messages/markdown';

describe('parseMarkdown', () => {
  it('groups lines into paragraphs split by blank lines', () => {
    expect(parseMarkdown('سطر أول\nسطر ثاني\n\nفقرة')).toEqual([
      { kind: 'paragraph', lines: ['سطر أول', 'سطر ثاني'] },
      { kind: 'paragraph', lines: ['فقرة'] },
    ]);
  });

  it('reads a closed fence with its language', () => {
    expect(parseMarkdown('شغل:\n```bash\npnpm install\npnpm test\n```')).toEqual([
      { kind: 'paragraph', lines: ['شغل:'] },
      { kind: 'code', lang: 'bash', code: 'pnpm install\npnpm test', open: false },
    ]);
  });

  it('marks a fence still streaming as open', () => {
    expect(parseMarkdown('```ts\nconst a = 1;')).toEqual([
      { kind: 'code', lang: 'ts', code: 'const a = 1;', open: true },
    ]);
  });

  it('reads bullet and numbered lists', () => {
    expect(parseMarkdown('- واحد\n- اثنين\n\n1. first\n2. second')).toEqual([
      { kind: 'list', ordered: false, items: ['واحد', 'اثنين'] },
      { kind: 'list', ordered: true, items: ['first', 'second'] },
    ]);
  });

  it('reads headings up to level 3', () => {
    expect(parseMarkdown('# عنوان\n#### أصغر')).toEqual([
      { kind: 'heading', level: 1, text: 'عنوان' },
      { kind: 'heading', level: 3, text: 'أصغر' },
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
    expect(parseInline('شغل `pnpm test` ثم **راجع** [الدليل](https://majarra.app/docs)')).toEqual([
      { kind: 'text', text: 'شغل ' },
      { kind: 'code', text: 'pnpm test' },
      { kind: 'text', text: ' ثم ' },
      { kind: 'strong', text: 'راجع' },
      { kind: 'text', text: ' ' },
      { kind: 'link', text: 'الدليل', href: 'https://majarra.app/docs' },
    ]);
  });

  it('turns an unsafe link into its plain label', () => {
    expect(parseInline('[اضغط](javascript:alert(1))')).toEqual([{ kind: 'text', text: 'اضغط)' }]);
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
