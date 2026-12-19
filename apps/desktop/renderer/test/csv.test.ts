import { describe, expect, it } from 'vitest';
import { compareCells, parseDelimited, serializeDelimited, sortRows, squared, toNumber } from '../src/fileview/csv';

describe('CSV and TSV for the file viewer', () => {
  it('reads quotes, commas, line breaks and Arabic text, and writes them back the same', () => {
    const text = 'الاسم,"المدينة, البلد",note\r\n"سهيل ""النجم""",الرياض,"line one\r\nline two"\r\nB,,\r\n';
    const doc = parseDelimited(text);
    expect(doc.rows).toEqual([
      ['الاسم', 'المدينة, البلد', 'note'],
      ['سهيل "النجم"', 'الرياض', 'line one\r\nline two'],
      ['B', '', ''],
    ]);
    expect(doc.newline).toBe('\r\n');
    expect(doc.trailingNewline).toBe(true);
    expect(serializeDelimited(doc)).toBe(text);
  });

  it('keeps a missing final line break, and reads TSV with tabs', () => {
    const tsv = 'a\tb\n1\t"x\ty"';
    const doc = parseDelimited(tsv, '\t');
    expect(doc.rows).toEqual([
      ['a', 'b'],
      ['1', 'x\ty'],
    ]);
    expect(doc.trailingNewline).toBe(false);
    expect(serializeDelimited(doc, '\t')).toBe(tsv);
  });

  it('round-trips any rows it writes', () => {
    const rows = [['a,b', 'c"d', ' lead'], ['مرحبا\nبكم', '', '٣']];
    const out = serializeDelimited({ rows, newline: '\n', trailingNewline: true });
    expect(parseDelimited(out).rows).toEqual(rows);
  });

  it('drops a byte order mark and squares ragged rows', () => {
    expect(parseDelimited('\uFEFFa,b\n1').rows).toEqual([['a', 'b'], ['1']]);
    expect(squared([['a', 'b'], ['1']])).toEqual([['a', 'b'], ['1', '']]);
  });

  it('sorts numbers as numbers, keeps the header first and empty cells last', () => {
    const rows = [['n'], ['10'], [''], ['9'], ['1,200']];
    expect(sortRows(rows, 0, 'asc', 'en', true).map((r) => r[0])).toEqual(['n', '9', '10', '1,200', '']);
    expect(sortRows(rows, 0, 'desc', 'en', true).map((r) => r[0])).toEqual(['n', '1,200', '10', '9', '']);
    expect(toNumber('4.5%')).toBe(4.5);
    expect(toNumber('abc')).toBeNull();
    expect(compareCells('ب', 'أ', 'ar')).toBeGreaterThan(0);
  });
});
