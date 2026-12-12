/** P12-O1: what documents__write takes, and the `document` evidence kind. */
import { describe, expect, it } from 'vitest';
import { documentFormatOf, documentSpecSchema, evidenceSchema } from '../src/index.js';

describe('P12-O1 document spec', () => {
  const blocks = [{ kind: 'paragraph', text: 'Hi' }];
  it('takes blocks for Word and PDF, slides for decks', () => {
    expect(documentSpecSchema.safeParse({ path: 'a.docx', title: 'T', blocks }).success).toBe(true);
    expect(documentSpecSchema.safeParse({ path: 'out/a.pdf', title: 'T', blocks }).success).toBe(true);
    expect(documentSpecSchema.safeParse({ path: 'a.pptx', title: 'T', slides: [{ title: 'S', bullets: ['x'] }] }).success).toBe(true);
    expect(documentSpecSchema.safeParse({ path: 'a.pptx', title: 'T', blocks }).success).toBe(false);
    expect(documentSpecSchema.safeParse({ path: 'a.docx', title: 'T', slides: [{ title: 'S' }] }).success).toBe(false);
  });

  it('keeps the path inside the workspace and to the three formats', () => {
    for (const path of ['../a.docx', '/a.docx', 'C:/a.docx', 'a/../../b.pdf', 'a.txt', 'a.docx.exe']) {
      expect(documentSpecSchema.safeParse({ path, title: 'T', blocks }).success, path).toBe(false);
    }
  });

  it('refuses anything more than it names', () => {
    expect(documentSpecSchema.safeParse({ path: 'a.docx', title: 'T', blocks, script: 'x' }).success).toBe(false);
    expect(documentSpecSchema.safeParse({ path: 'a.docx', title: 'T', blocks: [{ kind: 'image', url: 'x' }] }).success).toBe(false);
  });

  it('names the format from the extension', () => {
    expect(documentFormatOf('A.DOCX')).toBe('docx');
    expect(documentFormatOf('deck.pptx')).toBe('pptx');
    expect(documentFormatOf('x.pdf')).toBe('pdf');
    expect(documentFormatOf('x.doc')).toBeNull();
  });

  it('document evidence names a .docx, .pptx or .pdf and may say what it holds', () => {
    expect(evidenceSchema.safeParse({ kind: 'document', path: 'r.pdf', contains: 'Total' }).success).toBe(true);
    expect(evidenceSchema.safeParse({ kind: 'document', path: 'r.txt' }).success).toBe(false);
  });
});
