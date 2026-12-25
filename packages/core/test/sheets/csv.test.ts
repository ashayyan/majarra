/** Sheets Task 3: CSV text as it stands in the file. */
import { describe, expect, it } from 'vitest';
import { csvField, csvFields, csvNumber, csvText, encodeCsv, readCsv, writeCsv } from '../../src/sheets/csv.js';

const back = (bytes: Buffer): Buffer | null => {
  const file = readCsv(bytes, 'csv');
  return file && writeCsv(file, file.lines.map((l) => l.raw + l.end).join(''));
};
const fields = (text: string, kind: 'csv' | 'tsv' = 'csv') => {
  const file = readCsv(Buffer.from(text), kind);
  return file?.lines.map((l) => csvFields(l.raw, file.separator).map(csvText));
};

describe('csv', () => {
  it('goes back byte for byte: quotes, line breaks in quotes, Windows-1252, a mark, mixed line ends', () => {
    const files = [
      Buffer.from('name;note\r\n"a;b";"one\r\ntwo"\r\ncafé;x\r\n', 'latin1'),
      Buffer.from([0x80, 0x2c, 0x81, 0x2c, 0x9f, 0x0a]),
      Buffer.from('\ufeffa,b\n1,2\r\n3,4\r5,6'),
      Buffer.from('a,b\n"open,2\n3,4'),
      Buffer.from('sep=;\r\na;b\r\n'),
      Buffer.from('a\t"b"\n\n\n'),
      Buffer.from(''),
    ];
    for (const bytes of files) expect(back(bytes)?.equals(bytes)).toBe(true);
  });

  it('finds the separator, the fields and the text in quotes', () => {
    expect(fields('name;note\r\n"a;b";"one\r\ntwo"\r\n')).toEqual([['name', 'note'], ['a;b', 'one\r\ntwo']]);
    expect(fields('a,b\n1;x,2\n')).toEqual([['a', 'b'], ['1;x', '2']]);
    expect(fields('1,5;2,5\n3,5;4,5\n')).toEqual([['1,5', '2,5'], ['3,5', '4,5']]);
    expect(fields('a,b\tc', 'tsv')).toEqual([['a,b', 'c']]);
    expect(fields('sep=|\na|b,c')).toEqual([['a', 'b,c']]);
    expect(fields('5" pipe,"say ""hi""",x"y')).toEqual([['5" pipe', 'say "hi"', 'x"y']]);
  });

  it('reads a byte that is not UTF-8 as Windows-1252, and refuses UTF-16', () => {
    const file = readCsv(Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x2c, 0x80]), 'csv');
    expect(file?.encoding).toBe('windows-1252');
    expect(file?.lines[0]?.raw).toBe('café,€');
    expect(readCsv(Buffer.from('\ufeffa,b', 'utf16le'), 'csv')).toBeNull();
  });

  it('quotes only what needs it, and says when a character does not fit', () => {
    expect([csvField('a,b', ','), csvField('a,b', ';'), csvField('x"y', ','), csvField('a\nb', ',')]).toEqual(['"a,b"', 'a,b', '"x""y"', '"a\nb"']);
    expect(encodeCsv('é€', 'windows-1252')).toEqual(Buffer.from([0xe9, 0x80]));
    expect(encodeCsv('ع', 'windows-1252')).toBeNull();
  });

  it('counts only plain numbers as numbers', () => {
    expect(['12', '-1.50', '0.5', '007', '1,234', '4111111111111111', '1e5', ''].map((t) => csvNumber(t, ','))).toEqual([12, -1.5, 0.5, null, null, null, null, null]);
    expect(csvNumber('1234,50', ';')).toBe(1234.5);
  });
});
