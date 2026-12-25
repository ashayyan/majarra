/** Sheets Task 3: open a workbook, change a cell, save it, and lose nothing. */
import { describe, expect, it } from 'vitest';
import { applyOp, newWorkbook, openWorkbook, writeZip, type Workbook } from '../../src/index.js';
import { apply, bytesOf, cell, fixtureNames as names, hand, libreOffice, NS, open, partsOf, partText, rows, set, shown, SOFFICE } from './helpers.js';

describe('files saved by Excel', () => {
  it.each(names)('%s: no edit gives the same bytes', (name) => {
    const bytes = bytesOf(name);
    expect(Buffer.from(open(bytes, name).toBytes()).equals(bytes)).toBe(true);
  });

  it.each(names)('%s: one edited cell changes only its sheet and the calculation chain', (name) => {
    const bytes = bytesOf(name);
    const book = open(bytes, name);
    const sheet = book.sheets[0];
    if (!sheet) throw new Error('no sheet');
    const { cols } = sheet.size;
    const at = { r: 2, c: Math.max(cols, 1) + 1 };
    const name2 = `${String.fromCharCode(64 + (at.c > 26 ? 1 : 0)).replace('@', '')}${String.fromCharCode(65 + ((at.c - 1) % 26))}2`;
    const first = sheet.row(sheet.size.rows)?.cells[0];
    expect(first).toBeDefined();
    const saved = apply(book, set(sheet.name, { [name2]: 'Größe & <Maß>' })).toBytes();
    const before = partsOf(bytes);
    const after = partsOf(saved);
    expect([...after.keys()]).toEqual([...before.keys()]);
    expect([...before].filter(([n, data]) => !after.get(n)?.equals(data)).map(([n]) => n)).toEqual([sheet.part]);
    const again = open(saved, name);
    expect(shown(again, sheet.name, name2)).toBe('Größe & <Maß>');
    expect(again.sheets.map((s) => s.size.rows)).toEqual(book.sheets.map((s) => Math.max(s.size.rows, s === sheet ? 2 : 0)));
    // Rows nobody touched are in the file letter for letter.
    const old = before.get(sheet.part)?.toString() ?? '';
    const now = after.get(sheet.part)?.toString() ?? '';
    for (const [row] of old.matchAll(/<row [^>]*?(?:\/>|>.*?<\/row>)/gs)) if (!row.startsWith('<row r="2"')) expect(now).toContain(row);
  });

  it.each(names)('%s: a removed formula takes the calculation chain with it', (name) => {
    const bytes = bytesOf(name);
    const book = open(bytes, name);
    for (const sheet of book.sheets) {
      let at = '';
      sheet.rows.each((row, n) => {
        const found = row.cells.find((c) => c.f !== null && c.spill === null);
        if (found && !at) at = `${String.fromCharCode(64 + found.c)}${String(n)}`;
      });
      if (!at || !/^[A-Z]\d+$/.test(at)) continue;
      const after = partsOf(apply(book, set(sheet.name, { [at]: 41 })).toBytes());
      const before = partsOf(bytes);
      const changed = new Set([...before].filter(([n, data]) => !after.get(n)?.equals(data)).map(([n]) => n));
      const allowed = new Set([sheet.part, 'xl/calcChain.xml', '[Content_Types].xml', 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml']);
      expect([...changed].filter((n) => !allowed.has(n))).toEqual([]);
      expect(after.has('xl/calcChain.xml')).toBe(false);
      expect(after.get('[Content_Types].xml')?.toString()).not.toContain('calcChain');
      expect(after.get('xl/_rels/workbook.xml.rels')?.toString()).not.toContain('calcChain');
      expect(after.get('xl/workbook.xml')?.toString()).toContain('fullCalcOnLoad="1"');
      return;
    }
  });

  it('a shared formula is written out before one of its cells changes', () => {
    const book = open(bytesOf('shared_formulas.xlsx'));
    const sheet = book.sheets[0]?.name ?? '';
    expect(cell(book, sheet, 'A3')?.f).toBe('B3');
    const saved = open(apply(book, set(sheet, { A2: 'mine' })).toBytes());
    expect(shown(saved, sheet, 'A2')).toBe('mine');
    expect([3, 20, 41].map((n) => cell(saved, sheet, `A${String(n)}`)?.f)).toEqual(['B3', 'B20', 'B41']);
    expect(partsOf(saved.toBytes()).get('xl/worksheets/sheet1.xml')?.toString()).not.toContain('t="shared"');
  });

  it.runIf(SOFFICE)('LibreOffice reads the edited files', () => {
    for (const name of names) {
      const book = open(bytesOf(name), name);
      const sheet = book.sheets[0]?.name ?? '';
      const edited = apply(book, set(sheet, { AZ1: 'patched', AZ2: 12.5, AZ3: true, AZ4: { f: 'AZ2*2' } }));
      const table = libreOffice(edited.toBytes(), name.endsWith('m') ? 'xlsm' : 'xlsx');
const manual = partsOf(bytesOf(name)).get('xl/workbook.xml')?.includes('calcMode="manual"');
      const got = [0, 1, 2, 3].map((r) => table[r]?.[51]);
      // LibreOffice shows booleans and new formulas as 0 while a file asks it not to calculate.
      expect(manual ? got.slice(0, 2) : got, name).toEqual(manual ? ['patched', '12.5'] : ['patched', '12.5', 'TRUE', '25']);
    }
  }, 120_000);
});

describe('what a cell keeps', () => {
  const book = () =>
    open(
      hand(rows('<row r="1" ht="30" customHeight="1"><c r="A1" s="1" ph="1"><v>1</v></c><c r="B1"><f ca="1">A1+1</f><v>2</v></c></row><row r="3"><c r="C3" t="inlineStr"><is><r><t>rich </t></r><r><t>text</t></r></is></c></row>'), {
        rels: '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
        parts: { 'xl/styles.xml': `<styleSheet ${NS}><fonts count="1"><font><sz val="11"/></font></fonts><cellXfs count="2"><xf numFmtId="0" fontId="0"/><xf numFmtId="14" fontId="0" applyNumberFormat="1"/></cellXfs></styleSheet>` },
      }),
    );
  const xml = (b: Workbook) => partsOf(b.toBytes()).get('xl/worksheets/sheet1.xml')?.toString() ?? '';

  it('its look, unknown attributes and its row', () => {
    const next = xml(apply(book(), set('One', { A1: 'x' })));
    expect(next).toContain('<row r="1" ht="30" customHeight="1"><c s="1" ph="1" r="A1" t="inlineStr"><is><t xml:space="preserve">x</t></is></c><c r="B1"><f ca="1">A1+1</f><v>2</v></c></row>'.replace('<c s="1" ph="1" r="A1"', '<c r="A1" s="1" ph="1"'));
    expect(next).toContain('<row r="3"><c r="C3" t="inlineStr"><is><r><t>rich </t></r><r><t>text</t></r></is></c></row>');
  });

  it('an emptied cell keeps its look, and one without a look goes', () => {
    const next = apply(book(), set('One', { A1: null, C3: null }));
    expect(xml(next)).toContain('<c r="A1" s="1" ph="1"/>');
    expect(xml(next)).not.toContain('C3');
    expect(next.tabs()[0]).toMatchObject({ rows: 1, cols: 2 });
  });

  it('writes text, numbers, booleans and formulas so that they come back the same', () => {
    const odd = 'a\tb\nc\r <&> "q" _x0041_ \u0007 é 😀  ';
    const next = open(apply(book(), set('One', { D1: odd, D2: -0.1, D3: false, D4: { f: 'sum(a1:b1)&"<x>"' }, D5: '=1+1', D6: '1-2', D7: 1e-7, D8: '007' })).toBytes());
    expect(shown(next, 'One', 'D1')).toBe(odd);
    expect([2, 3, 5, 6, 7, 8].map((n) => cell(next, 'One', `D${String(n)}`)?.v)).toEqual([-0.1, false, '=1+1', '1-2', 1e-7, '007']);
    expect(cell(next, 'One', 'D4')?.f).toBe('SUM(A1:B1)&"<x>"');
  });

  it('marks newer functions, LET names and whole-range formulas the way Excel does', () => {
    const next = open(apply(book(), set('One', { D1: { f: 'xlookup(1,A:A,B:B)' }, D2: { f: 'LET(x,2,X*3)' }, D3: { f: 'SUM(A1:A3*B1:B3)' }, D4: { f: 'SUM(A1:A3)' }, D5: { f: 'SORT(A1:A3)' } })).toBytes());
    expect([1, 2, 3, 4, 5].map((n) => cell(next, 'One', `D${String(n)}`)?.f)).toEqual(['_xlfn.XLOOKUP(1,A:A,B:B)', '_xlfn.LET(_xlpm.x,2,_xlpm.X*3)', 'SUM(A1:A3*B1:B3)', 'SUM(A1:A3)', '_xlfn._xlws.SORT(A1:A3)']);
    expect([3, 4].map((n) => cell(next, 'One', `D${String(n)}`)?.spill)).toEqual(['D3', null]);
  });

  it('writes a function nobody knows the way it was typed, not as an array formula', () => {
    const cells = { D1: { f: 'SUMM(A1:A3)' }, D2: { f: 'summ(A1:A3*B1:B3)' }, D3: { f: 'SUMM({1,2})' }, D4: { f: 'ABS(A1:A3)' }, D5: { f: 'LET(f,LAMBDA(x,x*2),f(A1:A3))' } };
    const next = apply(book(), set('One', cells));
    expect(['D1', 'D2', 'D3', 'D4', 'D5'].map((at) => cell(next, 'One', at)?.spill)).toEqual([null, null, null, 'D4', 'D5']);
    expect(xml(next)).toContain('<f>SUMM(A1:A3)</f>');
  });

  it('adds a format at the end of the looks and leaves the others', () => {
    const next = apply(apply(book(), { op: 'format', sheet: 'One', range: 'A1:B1', format: 'money', currency: 'EUR', bold: true }), { op: 'width', sheet: 'One', col: 2, px: 140 });
    const saved = open(next.toBytes());
    expect(shown(saved, 'One', 'A1')).toBe('€ 1.00');
    expect(saved.styles.look(cell(saved, 'One', 'A1')?.s ?? 0).bold).toBe(true);
    expect(saved.styles.look(1).code).toBe('m/d/yyyy');
    expect(saved.tabs()[0]?.widths).toEqual({ 2: 140 });
    expect(cell(saved, 'One', 'B1')?.f).toBe('A1+1');
  });
});

describe('a fill', () => {
  const errors = '<c r="A1" t="e"><v>#N/A</v></c><c r="B1" t="str"><v>#N/A</v></c><c r="C1"><v>5</v></c>';

  it('copies an error as an error, and the same words as words', () => {
    const start = open(hand(rows(`<row r="1">${errors}</row><row r="2"><c r="A2" t="inlineStr"><is><t>old</t></is></c></row>`)));
    const book = open(apply(start, { op: 'fill', sheet: 'One', from: 'A1:B1', to: 'A1:B3' }).toBytes());
    for (const at of ['A2', 'A3']) expect(cell(book, 'One', at)).toMatchObject({ k: 'e', v: '#N/A', f: null });
    expect(cell(book, 'One', 'B2')).toMatchObject({ k: 's', v: '#N/A' });
  });

  it('keeps the heading of a table as words', () => {
    const file = hand(rows('<row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c><c r="B1" t="e"><v>#N/A</v></c></row><row r="2"><c r="A2"><v>1</v></c></row>', '<tableParts xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" count="1"><tablePart r:id="rId1"/></tableParts>'), {
      parts: {
        'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/></Relationships>',
        'xl/tables/table1.xml': `<table ${NS} id="1" name="T" displayName="T" ref="A1:A2"><tableColumns count="1"><tableColumn id="1" name="Name"/></tableColumns></table>`,
      },
    });
    const book = apply(open(file), { op: 'fill', sheet: 'One', from: 'B1:B1', to: 'A1:B1' });
    expect(cell(book, 'One', 'A1')).toMatchObject({ k: 's', v: '#N/A' });
    expect(partText(book, 'xl/tables/table1.xml')).toContain('name="#N/A"');
  });
});

describe('reading', () => {
  it('knows the four problems', () => {
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600)]);
    const problem = (bytes: Uint8Array, name = 'a.xlsx') => {
      const opened = openWorkbook(bytes, name);
      return opened.ok ? 'opened' : opened.problem;
    };
    expect(problem(Buffer.concat([ole, Buffer.from('EncryptedPackage', 'utf16le')]))).toBe('locked_file');
    expect(problem(ole)).toBe('not_supported');
    expect(problem(writeZip([{ name: 'mimetype', data: Buffer.from('application/vnd.oasis.opendocument.spreadsheet') }]))).toBe('not_supported');
    expect(problem(Buffer.from('hello'))).toBe('unreadable');
    expect(problem(hand('<worksheet><sheetData><row r="1">'))).toBe('unreadable');
    expect(problem(hand(`<!DOCTYPE x [<!ENTITY a "b">]>${rows('<row r="1"><c r="A1"><v>1</v></c></row>')}`))).toBe('unreadable');
    expect(problem(hand(rows('<row r="2"/><row r="1"/>')))).toBe('unreadable');
  });

  it('refuses a sheet that opens to more than 300 MB and one with 1,000,001 cells', () => {
    const big = hand(rows('')).subarray();
    const parts = [...partsOf(big)].map(([name, data]) => ({ name, data: name.includes('sheet1.xml') && !name.includes('rels') ? Buffer.alloc(301 * 1024 * 1024, 32) : data }));
    const large = openWorkbook(writeZip(parts), 'a.xlsx');
    expect(large).toEqual({ ok: false, problem: 'too_large' });
    const line = (n: number) => `<row r="${String(n)}">${'<c><v>1</v></c>'.repeat(1000)}</row>`;
    const many = Array.from({ length: 1000 }, (_, i) => line(i + 1)).join('');
    expect(openWorkbook(hand(rows(`${many}<row r="1001"><c><v>1</v></c></row>`)), 'a.xlsx')).toEqual({ ok: false, problem: 'too_large' });
    expect(openWorkbook(hand(rows(many)), 'a.xlsx').ok).toBe(true);
  }, 60_000);

  it('reads prefixes, missing addresses, comments, CDATA, single quotes and line breaks in tags', () => {
    const odd = open(
      hand(
        `<?xml version="1.0"?>\n<x:worksheet xmlns:x='http://schemas.openxmlformats.org/spreadsheetml/2006/main'><!-- <x:row r="9"/> --><x:sheetData><x:row><x:c><x:v>1</x:v></x:c><x:c\n t='str'><x:f>A1&amp;"x"</x:f><x:v>1x</x:v></x:c></x:row><x:row r='4'><x:c r='B4' t='inlineStr'><x:is><x:t><![CDATA[<b>]]></x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>`,
      ),
    );
    expect([shown(odd, 'One', 'A1'), shown(odd, 'One', 'B1'), cell(odd, 'One', 'B1')?.f, shown(odd, 'One', 'B4')]).toEqual(['1', '1x', 'A1&"x"', '<b>']);
    const saved = open(apply(odd, set('One', { A2: 5, B4: 'c' })).toBytes());
    expect(['A1', 'B1', 'A2', 'B4'].map((at) => shown(saved, 'One', at))).toEqual(['1', '1x', '5', 'c']);
  });

  it('shows dates before March 1900 and dates of a 1904 workbook as Excel does', () => {
    const styles = {
      rels: '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
      parts: { 'xl/styles.xml': `<styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="170" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="1"><font/></fonts><cellXfs count="1"><xf numFmtId="170" fontId="0"/></cellXfs></styleSheet>` },
    };
    const data = rows('<row r="1"><c r="A1"><v>60</v></c><c r="B1"><v>1</v></c><c r="C1" t="d"><v>2026-01-05T12:00:00Z</v></c></row>');
    const usual = open(hand(data, styles));
    expect(['A1', 'B1', 'C1'].map((at) => shown(usual, 'One', at))).toEqual(['1900-02-29', '1900-01-01', '2026-01-05']);
    const workbook = `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="1"/><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>`;
    const old = open(hand(data, { ...styles, workbook }));
    expect(['A1', 'B1', 'C1'].map((at) => shown(old, 'One', at))).toEqual(['1904-03-01', '1904-01-02', '2026-01-05']);
  });

  it('gives its words a row a line, without hidden sheets', () => {
    const workbook = `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="One" sheetId="1" r:id="rId1"/><sheet name="Two" sheetId="2" state="hidden" r:id="rId1"/></sheets></workbook>`;
    const book = open(hand(rows('<row r="1"><c r="A1"><v>1</v></c><c r="C1" t="b"><v>1</v></c></row><row r="3"><c r="B3" t="str"><v>two\nlines</v></c></row>'), { workbook }));
    expect(book.tabs().map((t) => t.name)).toEqual(['One']);
    expect(book.text(1000)).toBe('One\n1\t\tTRUE\n\ttwo lines\n');
    expect(book.text(5)).toBe('One\n1');
  });
});

describe('tables', () => {
  it('a new row under a table makes the table longer and copies its worked-out column', () => {
    const book = open(bytesOf('ExcelTables.xlsx'));
    const sheet = book.sheets[0]?.name ?? '';
    const next = apply(book, set(sheet, { G5: 'New', H5: 57 }));
    const saved = open(next.toBytes());
    expect(partsOf(saved.toBytes()).get('xl/tables/table1.xml')?.toString()).toContain('ref="G1:I5" totalsRowShown="0"><autoFilter ref="G1:I5"');
    expect(cell(saved, sheet, 'I5')?.f).toBe('INT(H5/10)');
    expect(partsOf(apply(book, set(sheet, { G7: 'Far' })).toBytes()).get('xl/tables/table1.xml')?.toString()).toContain('ref="G1:I4"');
  });

  it('a new heading renames the column, and an empty or doubled one is refused', () => {
    const book = open(bytesOf('ExcelTables.xlsx'));
    const sheet = book.sheets[0]?.name ?? '';
    expect(partsOf(apply(book, set(sheet, { H1: 'Years' })).toBytes()).get('xl/tables/table1.xml')?.toString()).toContain('<tableColumn id="2" name="Years"/>');
    expect(applyOp(book, set(sheet, { H1: null }))).toMatchObject({ ok: false, problem: 'bad_op' });
    expect(applyOp(book, set(sheet, { H1: 'name' }))).toMatchObject({ ok: false, problem: 'bad_op' });
  });
});

describe('csv', () => {
  const csv = Buffer.from('name;amount\r\n"a;b";12,5\r\n"line\r\nbreak";caf\xe9\r\n', 'latin1');

  it('no edit gives the same bytes, and an edit leaves the other lines as they were', () => {
    const book = open(csv, 'list.csv');
    expect(Buffer.from(book.toBytes()).equals(csv)).toBe(true);
    expect(book.tabs()[0]).toMatchObject({ name: 'list', rows: 3, cols: 2 });
    expect([shown(book, 'list', 'A2'), cell(book, 'list', 'B2')?.v]).toEqual(['a;b', 12.5]);
    const next = apply(apply(book, set('list', { B2: 13.25 })), { op: 'append', sheet: 'list', rows: [['x;y', 1, true]] });
    expect(Buffer.from(next.toBytes()).toString('latin1')).toBe('name;amount\r\n"a;b";13,25\r\n"line\r\nbreak";caf\xe9\r\n"x;y";1;TRUE\r\n');
  });

  it('a formula is refused with what to do, = is text, and a character that does not fit is refused', () => {
    const book = open(csv, 'list.csv');
    expect(applyOp(book, set('list', { A1: { f: '1+1' } }))).toMatchObject({ ok: false, problem: 'bad_op', detail: 'A CSV file holds no formulas. Save it as an Excel file to use formulas.' });
    expect(shown(apply(book, set('list', { A1: '=1+1' })), 'list', 'A1')).toBe('=1+1');
    expect(applyOp(book, set('list', { A1: 'ع' }))).toMatchObject({ ok: false, problem: 'bad_op' });
  });

  it('keeps a missing last line break and fills the lines up to a far row', () => {
    const book = open(Buffer.from('a,b\n1,2'), 'x.csv');
    expect(Buffer.from(apply(book, set('x', { A4: 'z' })).toBytes()).toString()).toBe('a,b\n1,2\n\nz');
  });
});

describe('newWorkbook', () => {
  it('makes a file that opens, with headings, looks and widths', () => {
    const bytes = newWorkbook([
      { name: 'Costs', header: ['Item', 'Price', 'When'], rows: [['Oak', 12.5, 46027], ['Pine', { f: 'B2*2' }, null]], columns: [{ width: 120 }, { format: 'money', currency: 'USD' }, { format: 'date' }] },
      { name: "Bob's", rows: [[true, '=text']] },
    ]);
    const book = open(bytes);
    expect(book.tabs()).toMatchObject([{ name: 'Costs', rows: 3, cols: 3, frozenRows: 1, widths: { 1: 120 } }, { name: "Bob's", rows: 1 }]);
    expect(['A1', 'B2', 'C2'].map((at) => shown(book, 'Costs', at))).toEqual(['Item', '$12.50', '2026-01-05']);
    expect(cell(book, 'Costs', 'B3')?.f).toBe('B2*2');
    expect(cell(book, "Bob's", 'B1')?.v).toBe('=text');
    if (SOFFICE) expect(libreOffice(bytes, 'xlsx').slice(0, 3)).toEqual([['Item', 'Price', 'When'], ['Oak', '$12.50', '2026-01-05'], ['Pine', '$25.00', '']]);
  }, 60_000);
});
