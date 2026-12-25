/** Sheets Task 4: rows, columns and sheets move, and everything that points at them follows. */
import { describe, expect, it } from 'vitest';
import type { SheetOp } from '@majarra/shared';
import { applyOp, boxName, cellName, lockOf, parseBox, parseCell, type Workbook, writeZip } from '../../src/index.js';
import { apply, calculator, cell, fixture, fixtureNames, hand, libreOffice, made, NS, open, partsOf, partText, rows, seeded, set, shown, SOFFICE } from './helpers.js';

const MADE = ['openpyxl.xlsx', 'libreoffice.xlsx'];
const COSTS = 'Costs 2026';
const lines = (op: 'insert' | 'delete', axis: 'row' | 'col', at: number, count = 1, sheet = COSTS): SheetOp => ({ op, sheet, axis, at, count });
const move = (axis: 'row' | 'col', from: number, count: number, to: number, sheet = COSTS): SheetOp => ({ op: 'move', sheet, axis, from, count, to });
const formulas = (book: Workbook, sheet: string, cells: string[]) => cells.map((at) => cell(book, sheet, at)?.f?.replace('FALSE()', 'FALSE'));
const refused = (book: Workbook, op: SheetOp) => {
  const applied = applyOp(book, op);
  return applied.ok ? 'done' : (applied.lock ?? applied.detail);
};
const frame = (book: Workbook, sheet = COSTS) => book.sheet(sheet)?.frame ?? '';
const charts = (book: Workbook) => [...partText(book, 'xl/charts/chart1.xml').matchAll(/<(?:c:)?f>([^<]*)</g)].map((m) => (m[1] ?? '').replaceAll('&apos;', "'"));
const nameOf = (book: Workbook, name: string) => book.names.find((n) => n.name === name)?.formula;

describe.each(MADE)('%s: everything follows', (file) => {
  it('an inserted row', () => {
    const book = apply(fixture(file), lines('insert', 'row', 3, 2));
    expect(formulas(book, COSTS, ['D2', 'D5', 'D10', 'D11'])).toEqual(['B2*C2', 'B5*C5', 'SUM(D2:D8)', 'D10*TAX2025']);
    expect(formulas(book, 'Plan', ['B2', 'B3'])).toEqual(["'Costs 2026'!D2+10", "VLOOKUP(A3,'Costs 2026'!A2:D8,4,FALSE)"]);
    expect(frame(book)).toContain('<mergeCell ref="A13:B13"/>');
    expect(frame(book)).toMatch(/<conditionalFormatting sqref="B2:B8">.*<formula>\$B\$10</);
    expect(frame(book)).toMatch(/<conditionalFormatting sqref="A2:E8">.*<formula>\$C2&gt;5</);
    expect(frame(book)).toMatch(/<dataValidation [^>]*sqref="A2:A8"/);
    expect(frame(book)).toMatch(/<hyperlink [^>]*ref="A14"/);
    expect(frame(book)).toContain('<autoFilter ref="A1:E8"');
    expect(nameOf(book, '_xlnm._FilterDatabase')).toBe("'Costs 2026'!$A$1:$E$8");
    expect(charts(book)).toEqual(["'Costs 2026'!D1", "'Costs 2026'!$A$2:$A$8", "'Costs 2026'!$D$2:$D$8"]);
    // The new rows look like the one they push down.
    expect(cell(book, COSTS, 'E3')).toMatchObject({ k: 'z', s: cell(book, COSTS, 'E5')?.s });
    // The high row is still the row of the birch.
    expect(partText(book, 'xl/worksheets/sheet1.xml')).toMatch(/<row r="6"[^>]* ht="30"/);
  });

  it('a deleted row', () => {
    const book = apply(fixture(file), lines('delete', 'row', 2));
    expect(formulas(book, COSTS, ['D2', 'D7'])).toEqual(['B2*C2', 'SUM(D2:D5)']);
    expect(formulas(book, 'Plan', ['B2'])).toEqual(["'Costs 2026'!#REF!+10"]);
    // The rule is read from the row that is first now.
    expect(frame(book)).toMatch(/<conditionalFormatting sqref="A2:E5">.*<formula>\$C2&gt;5</);
    expect(charts(book)[1]).toBe("'Costs 2026'!$A$2:$A$5");
    const none = apply(fixture(file), lines('delete', 'row', 2, 11));
    expect(frame(none)).not.toMatch(/mergeCell|conditionalFormatting|dataValidation|hyperlink/);
  });

  it('a moved row', () => {
    const book = apply(fixture(file), move('row', 2, 1, 5));
    expect(['A2', 'A3', 'A4', 'A5', 'A6'].map((at) => shown(book, COSTS, at))).toEqual(['Pine', 'Birch', 'Oak', 'Ash', 'Elm']);
    expect(formulas(book, COSTS, ['D2', 'D3', 'D4', 'D8'])).toEqual(['B2*C2', 'B3*C3', 'B4*C4', 'SUM(D2:D6)']);
    expect(formulas(book, 'Plan', ['B2'])).toEqual(["'Costs 2026'!D4+10"]);
    expect(refused(fixture(file), move('row', 1, 1, 4))).toBe('This would take the headings away from the filter.');
  });

  it('inserted, deleted and moved columns', () => {
    const wider = apply(fixture(file), lines('insert', 'col', 2));
    expect(formulas(wider, COSTS, ['E2', 'E8'])).toEqual(['C2*D2', 'SUM(E2:E6)']);
    expect(wider.tabs()[0]?.widths[1]).toBe(168);
    expect(wider.tabs()[0]?.widths[4]).toBe(77);
    expect(frame(wider)).toContain('<mergeCell ref="A11:C11"/>');
    expect(formulas(wider, 'Plan', ['B3'])).toEqual(["VLOOKUP(A3,'Costs 2026'!A2:E6,4,FALSE)"]);
    const swapped = apply(fixture(file), move('col', 3, 1, 5));
    expect(formulas(swapped, COSTS, ['C2'])).toEqual(['B2*D2']);
    expect(swapped.tabs()[0]?.widths[4]).toBe(77);
    const less = apply(fixture(file), lines('delete', 'col', 3));
    expect(formulas(less, COSTS, ['C2', 'C8'])).toEqual(['B2*#REF!', 'SUM(C2:C6)']);
    expect(frame(less)).toMatch(/<formula>#REF!&gt;5</);
    expect(refused(fixture(file), move('col', 2, 1, 1))).toBe('This would pull the merged cells A11:B11 apart.');
  });

  it('a renamed sheet', () => {
    const book = apply(fixture(file), { op: 'renameSheet', sheet: COSTS, name: "Bob's costs" });
    const again = open(book.toBytes());
    expect(again.tabs().map((t) => t.name)).toEqual(["Bob's costs", 'Plan']);
    expect(formulas(again, 'Plan', ['B2'])).toEqual(["'Bob''s costs'!D2+10"]);
    expect(charts(again)[0]).toBe("'Bob''s costs'!D1");
    expect(nameOf(again, '_xlnm._FilterDatabase')).toBe("'Bob''s costs'!$A$1:$E$6");
    const plan = open(apply(fixture(file), { op: 'renameSheet', sheet: 'plan', name: 'Next' }).toBytes());
    expect(frame(plan)).toContain('<formula1>Next!$A$2:$A$4</formula1>');
    expect(nameOf(plan, 'TAX2025')).toBe('Next!$F$1');
    expect(frame(plan) + (partsOf(plan.toBytes()).get('xl/worksheets/_rels/sheet1.xml.rels')?.toString() ?? '')).toMatch(/(?:Target="#|location=")Next!B3"/);
    expect(refused(fixture(file), { op: 'renameSheet', sheet: COSTS, name: 'PLAN' })).toBe('There is already a sheet named PLAN.');
    expect(refused(fixture(file), { op: 'renameSheet', sheet: COSTS, name: 'a/b' })).toContain('cannot have');
  });

  it('a deleted sheet and all that only it used', () => {
    const book = apply(fixture(file), { op: 'deleteSheet', sheet: 'Plan' });
    const parts = partsOf(book.toBytes());
    expect([...parts.keys()].filter((n) => /table|sheet2/.test(n))).toEqual([]);
    expect(parts.get('[Content_Types].xml')?.toString()).not.toMatch(/table1|sheet2/);
    const again = open(book.toBytes());
    expect(again.tabs().map((t) => t.name)).toEqual([COSTS]);
    expect(nameOf(again, 'TAX2025')).toBe('#REF!');
    expect(refused(book, { op: 'deleteSheet', sheet: COSTS })).toBe('A file keeps at least one sheet.');
    const other = open(apply(fixture(file), { op: 'deleteSheet', sheet: COSTS }).toBytes());
    expect(formulas(other, 'Plan', ['B2', 'D2'])).toEqual(['#REF!+10', cell(fixture(file), 'Plan', 'D2')?.f]);
    expect([...partsOf(other.toBytes()).keys()].filter((n) => /chart|drawing/.test(n))).toEqual([]);
    expect(other.names.map((n) => n.name)).toEqual(['TAX2025']);
  });

  it.runIf(SOFFICE)('LibreOffice shows a total that is wrong, whatever result the file has for it', () => {
    const right = apply(fixture(file), lines('insert', 'row', 3, 2)).toBytes();
    const wrong = writeZip([...partsOf(right)].map(([name, data]) => ({ name, data: Buffer.from(data.toString('latin1').replace('SUM(D2:D8)', 'SUM(D2:D3)'), 'latin1') })));
    expect(libreOffice(wrong, 'xlsx').find((l) => l[0] === 'Sum')?.[3]).toBe('50');
  }, 60_000);

  it.runIf(SOFFICE)('LibreOffice opens each result and finds the same totals', () => {
    const at = (book: Workbook, name: string, row: number, col: number) => libreOffice(book.toBytes(), 'xlsx').find((l) => l[0] === name)?.[col] ?? `no ${name} in ${String(row)}`;
    for (const op of [lines('insert', 'row', 3, 2), move('row', 2, 1, 5), { op: 'renameSheet', sheet: 'Plan', name: "it's" } as const]) expect(at(apply(fixture(file), op), 'Sum', 0, 3)).toBe('241.75');
    expect(at(apply(fixture(file), move('col', 3, 1, 5)), 'Sum', 0, 2)).toBe('241.75');
  }, 60_000);

  it('a table grows with rows put in it and keeps its headings', () => {
    const book = apply(fixture(file), lines('insert', 'row', 3, 1, 'Plan'));
    expect(partText(book, 'xl/tables/table1.xml')).toMatch(/ref="A1:B5".*<autoFilter ref="A1:B5"/s);
    expect(refused(fixture(file), lines('delete', 'row', 1, 1, 'Plan'))).toBe("This would take away a table's headings or its total row.");
    expect(refused(fixture(file), lines('delete', 'row', 2, 3, 'Plan'))).toBe('A table keeps its headings and at least one row.');
    expect(refused(fixture(file), lines('insert', 'col', 2, 1, 'Plan'))).toBe('table_columns');
    expect(partText(apply(fixture(file), lines('insert', 'col', 1, 1, 'Plan')), 'xl/tables/table1.xml')).toContain('ref="B1:C4"');
  });
});

describe('sheets that stay as they are', () => {
  it('each says why', () => {
    const locks = Object.fromEntries(fixtureNames.map((name) => [name, fixture(name).sheets.map((s) => lockOf(fixture(name), s))]));
    expect(locks['comments.xlsx']?.[0]).toBe('comments');
    expect(locks['ExcelPivotTableSample.xlsx']).toContain('pivot');
    expect(locks['openpyxl.xlsx']).toEqual([null, null]);
    expect(locks['libreoffice.xlsx']).toEqual([null, null]);
    expect(locks['WithThreeCharts.xlsx']).toEqual([null, null, null]);
    expect(locks['WithConditionalFormatting.xlsx']?.every((l) => l === null)).toBe(true);
    const book = fixture('comments.xlsx');
    const applied = applyOp(book, lines('insert', 'row', 1, 1, book.sheets[0]?.name));
    expect(applied).toEqual({ ok: false, problem: 'sheet_locked', lock: 'comments' });
  });

  it('protected sheets, array formulas and parts nobody here knows', () => {
    const lockFor = (after: string, data = '<row r="1"><c r="A1"><v>1</v></c></row>') => {
      const book = open(hand(rows(data, after)));
      return refused(book, lines('insert', 'row', 1, 1, 'One'));
    };
    expect(lockFor('<sheetProtection sheet="1"/>')).toBe('protected');
    expect(lockFor('', '<row r="1"><c r="A1"><f t="array" ref="A1:A2">B1:B2</f><v>1</v></c></row>')).toBe('array_formula');
    expect(lockFor('<cellWatches><cellWatch r="A1"/></cellWatches>')).toBe('unknown_part');
    expect(lockFor('<newThing sqref="A1"/>')).toBe('unknown_part');
    expect(lockFor('<newThing color="red"/>')).toBe('done');
  });

  it('a reference through several sheets, and a name that depends on where it is used', () => {
    const plan = (names: string) =>
      `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets><definedNames>${names}</definedNames></workbook>`;
    const at = (workbook: string, data: string) => refused(open(hand(rows(data), { workbook })), lines('insert', 'row', 1, 1, 'One'));
    expect(at(plan('<definedName name="here">One!A1</definedName>'), '<row r="1"/>')).toBe('unknown_part');
    expect(at(plan('<definedName name="here">One!$A$1</definedName>'), '<row r="1"/>')).toBe('done');
    expect(at(plan('<definedName name="x">1</definedName>'), '<row r="1"><c r="A1"><f>SUM(One:One!B1)</f></c></row>')).toBe('unknown_part');
  });
});

describe('the newer parts of a sheet', () => {
  const X14 = 'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';
  const ext =
    `<extLst><ext uri="{1}" ${X14}><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="expression" id="{a}"><xm:f>A2&gt;$C$1</xm:f></x14:cfRule><xm:sqref>A2:A4 C2</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext>` +
    `<ext uri="{2}" ${X14}><x14:sparklineGroups><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>One!A2:A4</xm:f><xm:sqref>B3</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>`;
  const book = () => open(hand(rows('<row r="1"><c r="A1"><v>1</v></c></row><row r="6"><c r="A6"><v>1</v></c></row>', `<rowBreaks count="1" manualBreakCount="1"><brk id="3" max="16383" man="1"/></rowBreaks><ignoredErrors><ignoredError sqref="A2 A4" numberStoredAsText="1"/></ignoredErrors>${ext}`)));

  it('rules, small charts, page breaks and ignored warnings follow', () => {
    const next = frame(apply(book(), lines('insert', 'row', 3, 1, 'One')), 'One');
    expect(next).toContain('<xm:f>A2&gt;$C$1</xm:f></x14:cfRule><xm:sqref>A2:A5 C2</xm:sqref>');
    expect(next).toContain('<xm:f>One!A2:A5</xm:f><xm:sqref>B4</xm:sqref>');
    expect(next).toContain('<brk id="4"');
    expect(next).toContain('sqref="A2 A5"');
  });

  it('what loses all its cells goes, with the list it was the last of', () => {
    const next = frame(apply(book(), lines('delete', 'row', 2, 4, 'One')), 'One');
    expect(next).not.toMatch(/x14:|extLst|ignoredError|A2|brk/);
  });
});

describe('charts and pictures on a sheet', () => {
  const place = (book: Workbook) => [...partText(book, 'xl/drawings/drawing1.xml').matchAll(/<(?:xdr:)?(col|row)>(\d+)</g)].map((m) => Number(m[2]));

  it('stay with the cells they stand on', () => {
    const book = fixture('libreoffice.xlsx');
    expect(place(book)).toEqual([6, 1, 14, 14]);
    expect(place(apply(book, lines('insert', 'row', 1, 2)))).toEqual([6, 3, 14, 16]);
    expect(place(apply(book, lines('insert', 'row', 20)))).toEqual([6, 1, 14, 14]);
    expect(place(apply(book, lines('delete', 'col', 7, 2)))).toEqual([6, 1, 14, 14]);
    expect(place(apply(book, lines('delete', 'col', 1)))).toEqual([5, 1, 13, 14]);
  });
});

describe('every fixture', () => {
  it.each(fixtureNames)('%s: lines go in and out of each sheet that allows it', (name) => {
    const book = fixture(name);
    for (const sheet of book.sheets) {
      if (lockOf(book, sheet)) continue;
      for (const op of [lines('insert', 'row', 2, 1, sheet.name), lines('delete', 'row', 3, 1, sheet.name), lines('insert', 'col', 1, 1, sheet.name), move('row', 3, 1, 5, sheet.name)]) {
        const applied = applyOp(book, op);
        if (!applied.ok) {
          expect(applied.detail ?? applied.lock).toMatch(/table|filter|merged/);
          continue;
        }
        expect(said(open(applied.book.toBytes(), name)), `${sheet.name} ${JSON.stringify(op)}`).toEqual(said(applied.book));
      }
    }
  });
});

describe('sort', () => {
  it('moves whole rows, with their formulas as if copied, and leaves the headings', () => {
    const sorted = open(apply(fixture('openpyxl.xlsx'), { op: 'sort', sheet: COSTS, col: 2, dir: 'desc', header: true }).toBytes());
    expect([1, 2, 3, 4, 5, 6].map((n) => shown(sorted, COSTS, `A${String(n)}`))).toEqual(['Item', 'Ash', 'Oak', 'Elm', 'Birch', 'Pine']);
    expect(formulas(sorted, COSTS, ['D2', 'D3', 'D6'])).toEqual(['B2*C2', 'B3*C3', 'B6*C6']);
    expect(partText(sorted, 'xl/worksheets/sheet1.xml')).toMatch(/<row r="5"[^>]* ht="30"/);
    // The totals, the merged note and the links under the list stay, and the other sheet still reads the oak.
    expect(formulas(sorted, COSTS, ['D8', 'D9'])).toEqual(['SUM(D2:D6)', 'D8*TAX2025']);
    expect(['A8', 'A9', 'A11', 'A12'].map((at) => shown(sorted, COSTS, at))).toEqual(['Sum', 'Tax', 'A note over two columns', 'Our site']);
    expect(formulas(sorted, 'Plan', ['B2', 'B3'])).toEqual(["'Costs 2026'!D3+10", "VLOOKUP(A3,'Costs 2026'!A2:D6,4,FALSE)"]);
    expect(nameOf(sorted, '_xlnm._FilterDatabase')).toBe("'Costs 2026'!$A$1:$E$6");
  });

  const LIST = [['Item', 'Price'], ['Oak', 30], ['Ash', 10], ['Elm', 20]] as const;
  const byPrice: SheetOp = { op: 'sort', sheet: 'One', col: 2, dir: 'asc', header: true };
  const column = (book: Workbook, letter: string, to: number) => Array.from({ length: to }, (_, i) => cell(book, 'One', `${letter}${String(i + 1)}`)).map((c) => (c?.f != null ? `=${c.f}` : (c?.v ?? null)));
  const results = (book: Workbook) => {
    const calc = calculator();
    calc.use(book);
    return (at: string) => {
      const { r, c } = parseCell(at) ?? { r: 0, c: 0 };
      return calc.value('One', r, c)?.v;
    };
  };

  it.each([
    ['a total', [['Total', '=SUM(B2:B4)']]],
    ['a total after an empty row, with a tax and a note', [[null], ['Total', '=SUM(B2:B4)'], ['Tax', 0.2, '=B6*B7'], ['With tax', '=B6+C7'], ['Prices of May']]],
    ['an average, and a total of each price on its own', [['Average', '=AVERAGE(B2:B4)'], ['Total', '=B2+B3+B4']]],
    ['a total of the whole column', [['Total', null, '=SUM(B:B)']]],
  ] as const)('%s under the list stays where it is', (_, under) => {
    const book = made([...LIST, ...under]);
    const sorted = open(apply(book, byPrice).toBytes());
    expect(column(sorted, 'A', 4)).toEqual(['Item', 'Ash', 'Elm', 'Oak']);
    const [was, is] = [results(book), results(sorted)];
    for (const [i, line] of under.entries()) {
      expect(shown(sorted, 'One', `A${String(i + 5)}`)).toBe(line[0] ?? '');
      for (const letter of ['B', 'C']) expect(is(`${letter}${String(i + 5)}`)).toEqual(was(`${letter}${String(i + 5)}`));
    }
    expect(JSON.stringify(column(sorted, 'B', 10))).not.toContain('#REF!');
  });

  it('formulas go on reading the rows they read, wherever these went', () => {
    const book = made([
      ['Item', 'Price', 'Balance', 'Share', 1.2, 'Rate'],
      ['Oak', 30, '=B2', '=B2/SUM(B$2:B$4)', '=B2*E1'],
      ['Ash', 10, '=C2+B3', '=B3/SUM(B$2:B$4)', '=B3*E1'],
      ['Elm', 20, '=C3+B4', '=B4/SUM(B$2:B$4)', '=B4*$E$1'],
    ], { workbook: `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="Elm">One!$B$4</definedName></definedNames></workbook>` });
    const sorted = open(apply(book, byPrice).toBytes());
    expect(column(sorted, 'C', 4)).toEqual(['Balance', '=C4+B2', '=C2+B3', '=B4']);
    expect(column(sorted, 'E', 4)).toEqual([1.2, '=B2*E1', '=B3*$E$1', '=B4*E1']);
    expect(nameOf(sorted, 'Elm')).toBe('One!$B$3');
    const [was, is] = [results(book), results(sorted)];
    for (const [old, now] of [[2, 4], [3, 2], [4, 3]]) for (const letter of ['B', 'C', 'D', 'E']) expect(is(`${letter}${String(now)}`)).toEqual(was(`${letter}${String(old)}`));
  });

  it('a formula that several rows share is written out in each of them', () => {
    const shared = '<row r="1"><c r="A1"><v>3</v></c><c r="B1"><f t="shared" ref="B1:B3" si="0">A1*2</f></c></row><row r="2"><c r="A2"><v>2</v></c><c r="B2"><f t="shared" si="0"/></c></row><row r="3"><c r="A3"><v>1</v></c><c r="B3"><f t="shared" si="0"/></c></row>';
    const sorted = open(apply(open(hand(rows(shared))), { op: 'sort', sheet: 'One', col: 1, dir: 'asc', header: false }).toBytes());
    expect(column(sorted, 'B', 3)).toEqual(['=A1*2', '=A2*2', '=A3*2']);
  });

  it.each([
    ['a total of some rows', [...LIST, ['First two', '=SUM(B2:B3)']], 'B5 uses B2:B3'],
    ['a running total', [['Item', 'Price', 'So far'], ['Oak', 30, '=SUM(B$2:B2)'], ['Ash', 10, '=SUM(B$2:B3)'], ['Elm', 20, '=SUM(B$2:B4)']], 'C3 uses B$2:B3'],
    ['totals between the rows', [...LIST, ['Trees', '=SUM(B2:B4)'], ['Rose', 5], ['Lily', 4], ['Flowers', '=SUM(B6:B7)']], 'B5 uses B2:B4'],
    ['a total beside the list', [['Item', 'Price', 'Oak and ash'], ['Oak', 30, '=SUM(B2:B3)'], ['Ash', 10], ['Elm', 20]], 'C2 uses B2:B3'],
    ['a range that starts at a row', [...LIST, [null, null, '=SUM(B3:INDEX(B:B,4))']], 'C5 uses B3'],
  ] as const)('is refused, with the reason, for %s', (_, table, why) => {
    expect(refused(made(table), byPrice)).toBe(`${why}, which is only part of the rows to sort. Its result would change, so nothing was sorted.`);
  });

  it('is refused for a name or another sheet that reads some of the rows, and for merged cells among them', () => {
    const plan = apply(fixture('openpyxl.xlsx'), set('Plan', { B4: { f: "SUM('Costs 2026'!B2:B4)" } }));
    expect(refused(plan, { op: 'sort', sheet: COSTS, col: 2, dir: 'asc', header: true })).toMatch(/^Plan!B4 uses 'Costs 2026'!B2:B4, /);
    const named = made(LIST, { workbook: `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="Best">One!$B$2:$B$3</definedName></definedNames></workbook>` });
    expect(refused(named, byPrice)).toMatch(/^The name Best uses One!\$B\$2:\$B\$3, /);
    expect(refused(made(LIST, {}, '<mergeCells count="1"><mergeCell ref="A3:A4"/></mergeCells>'), byPrice)).toBe('Rows with merged cells cannot be sorted.');
  });

  it('a table keeps its total row, and is refused when the rows go on after it', () => {
    const table = (ref: string, totals: string) => ({
      parts: {
        'xl/tables/table1.xml': `<table ${NS} id="1" name="Prices" displayName="Prices" ref="${ref}"${totals}><tableColumns count="2"><tableColumn id="1" name="Item"/><tableColumn id="2" name="Price"/></tableColumns></table>`,
        'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/></Relationships>',
      },
    });
    const sorted = apply(made([...LIST, ['Total', '=SUBTOTAL(109,Prices[Price])'], [null, '=MAX(Prices[Price])']], table('A1:B5', ' totalsRowCount="1"')), byPrice);
    expect(column(sorted, 'A', 5)).toEqual(['Item', 'Ash', 'Elm', 'Oak', 'Total']);
    expect(column(sorted, 'B', 6).slice(4)).toEqual(['=SUBTOTAL(109,Prices[Price])', '=MAX(Prices[Price])']);
    expect(refused(made(LIST, table('A1:B3', '')), byPrice)).toBe('A table covers only some of these rows, so they cannot be sorted together.');
  });

  it('puts numbers before text and empty cells last, both ways, and keeps equal rows in order', () => {
    const csv = open(Buffer.from('k,n\nb,1\n,2\n10,3\nB,4\n9,5\na,6\n'), 'x.csv');
    const order = (dir: 'asc' | 'desc') => Buffer.from(apply(csv, { op: 'sort', sheet: 'x', col: 1, dir, header: true }).toBytes()).toString();
    expect(order('asc')).toBe('k,n\n9,5\n10,3\na,6\nb,1\nB,4\n,2\n');
    expect(order('desc')).toBe('k,n\nb,1\nB,4\na,6\n10,3\n9,5\n,2\n');
  });

  it('goes by the results it is given for formulas', () => {
    const book = open(hand(rows('<row r="1"><c r="A1"><f>B1</f><v>1</v></c><c r="B1"><v>1</v></c></row><row r="2"><c r="A2"><f>B2</f><v>2</v></c><c r="B2"><v>2</v></c></row>')));
    const next = apply(book, { op: 'sort', sheet: 'One', col: 1, dir: 'asc', header: false }, (_s, r) => ({ k: 'n', v: -r }));
    expect([shown(next, 'One', 'B1'), shown(next, 'One', 'B2'), ...formulas(next, 'One', ['A1', 'A2'])]).toEqual(['2', '1', 'B1', 'B2']);
  });
});

describe('sort, for every fixture', () => {
  it.each(fixtureNames)('%s: each formula still comes to the same, or nothing is sorted', (name) => {
    const book = fixture(name);
    const all = (of: Workbook): string[] => {
      const calc = calculator();
      calc.use(of);
      const out: string[] = [];
      for (const s of of.sheets) s.rows.each((row, n) => row.cells.forEach((c) => c.f !== null && !/\b(?:ROW|CELL|OFFSET|INDIRECT|RAND|RANDBETWEEN|NOW)\(/i.test(c.f) && out.push(`${s.name} ${JSON.stringify(calc.value(s.name, n, c.c)?.v ?? null)}`)));
      return out.sort();
    };
    const before = all(book);
    const outside = (of: Workbook, sheet: string, range: string): string[] => {
      const box = parseBox(range);
      const out: string[] = [];
      of.sheet(sheet)?.rows.each((row, n) => row.cells.forEach((c) => box && !(n >= box.r1 && n <= box.r2 && c.c >= box.c1 && c.c <= box.c2) && out.push(`${cellName(n, c.c)} ${c.k} ${String(c.s)} ${c.f === null ? String(c.v) : ''}`)));
      return out;
    };
    const no = /table|merged|only part of the rows|more than one list: |^There are fewer than two rows to sort |^There is no list around /;
    for (const s of book.sheets.filter((one) => !lockOf(book, one))) {
      const { name: sheet, size } = s;
      const ways = [[1, 'desc'], [2, 'asc']] as const;
      const some = [Math.ceil(size.rows / 2), size.rows].filter((n) => n > 0);
      for (const [col, dir] of ways) for (const where of [{ header: true }, ...new Set(some)].map((x) => (typeof x === 'number' ? { row: x } : x))) {
        const applied = applyOp(book, { op: 'sort', sheet, col, dir, ...where });
        if (!applied.ok) {
          expect(applied.detail).toMatch(no);
          continue;
        }
        expect(all(applied.book), `${sheet} ${String(col)} ${JSON.stringify(where)}`).toEqual(before);
        // What it does not name stays where it was.
        const [area] = applied.touched;
        if (area) expect(outside(applied.book, sheet, applied.sorted?.range ?? boxName(area))).toEqual(outside(book, sheet, applied.sorted?.range ?? boxName(area)));
      }
    }
  });
});

describe('csv lines and columns', () => {
  it('move without touching the others', () => {
    const csv = open(Buffer.from('a,"b",c\r\n1,2,3\r\n4,"5",6'), 'x.csv');
    const after = (op: SheetOp) => Buffer.from(apply(csv, op).toBytes()).toString();
    expect(after(lines('insert', 'row', 2, 1, 'x'))).toBe('a,"b",c\r\n,,\r\n1,2,3\r\n4,"5",6');
    expect(after(lines('delete', 'row', 3, 1, 'x'))).toBe('a,"b",c\r\n1,2,3');
    expect(after(lines('insert', 'col', 2, 1, 'x'))).toBe('a,,"b",c\r\n1,,2,3\r\n4,,"5",6');
    expect(after(lines('delete', 'col', 1, 1, 'x'))).toBe('"b",c\r\n2,3\r\n"5",6');
    expect(after(move('row', 3, 1, 1, 'x'))).toBe('4,"5",6\r\na,"b",c\r\n1,2,3');
    expect(refused(csv, { op: 'renameSheet', sheet: 'x', name: 'y' })).toBe('A CSV file is one sheet, named after the file.');
  });
});

/** What a workbook says, cell by cell and part by part, whatever way it is written. */
function said(book: Workbook): unknown {
  return {
    sheets: book.sheets.map((sheet) => {
      const cells: string[] = [];
      sheet.rows.each((row, n) => {
        for (const c of row.cells) if (c.k !== 'z' || c.f !== null || c.s !== 0) cells.push(`${cellName(n, c.c)} ${c.k} ${String(c.v)} ${String(c.f)} ${String(c.s)}`);
      });
      return { cells, name: sheet.name, frame: sheet.frame.replace(/<dimension [^>]*>/, '').replaceAll('&apos;', "'") };
    }),
    names: book.names,
    parts: book.parts.names().filter((n) => /chart|table/.test(n)).map((n) => book.parts.text(n)?.replaceAll('&apos;', "'")),
  };
}

describe('500 random edits', () => {
  it.each(MADE)('%s: an inserted or moved block taken back gives the same workbook', (file) => {
    const random = seeded(7);
    const book = fixture(file);
    const before = said(book);
    let done = 0;
    for (let i = 0; i < 250; i++) {
      const sheet = book.sheets[random(2)]?.name ?? '';
      const axis = random(2) ? 'row' : 'col';
      const [at, count] = [1 + random(14), 1 + random(3)];
      let [there, back] = [lines('insert', axis, at, count, sheet), lines('delete', axis, at, count, sheet)];
      if (random(2)) {
        // Inside the list of costs, where no range takes in lines it did not have.
        const [from, to] = [2 + random(5), 2 + random(6)];
        if (to === from || to === from + 1) continue;
        [there, back] = [move('row', from, 1, to), to > from ? move('row', to - 1, 1, from) : move('row', to, 1, from + 1)];
      }
      const applied = applyOp(book, there);
      if (!applied.ok) continue;
      expect(said(apply(applied.book, back)), JSON.stringify(there)).toEqual(before);
      done++;
    }
    expect(done).toBeGreaterThan(80);
  });

  it('on one book, each version still gives its own file, and the first one its first bytes', () => {
    const random = seeded(11);
    const first = fixture('openpyxl.xlsx');
    const versions = [first];
    let kinds = 0;
    for (let i = 0; i < 500; i++) {
      const book = versions.at(-1) ?? first;
      const sheet = book.sheets[random(book.sheets.length)]?.name ?? '';
      const at = cellName(1 + random(20), 1 + random(7));
      const axis = random(2) ? 'row' : 'col';
      const ops: SheetOp[] = [
        set(sheet, { [at]: random(1000) }),
        set(sheet, { [at]: { f: `SUM(A1:${at})+Plan!B2` } }),
        lines('insert', axis, 1 + random(12), 1 + random(2), sheet),
        lines('delete', axis, 1 + random(12), 1, sheet),
        move(axis, 1 + random(10), 1 + random(2), 1 + random(12), sheet),
        { op: 'format', sheet, range: at, format: 'money', currency: 'EUR', bold: random(2) === 1 },
        { op: 'fill', sheet, from: at, to: at.replace(/\d+$/, (n) => String(Number(n) + 3)) },
        { op: 'width', sheet, col: 1 + random(8), px: 60 + random(100) },
        { op: 'append', sheet, rows: [[1, 'x', null, true]] },
        { op: 'sort', sheet, col: 1 + random(4), dir: 'asc', header: true },
      ];
      const op = ops[random(ops.length)] ?? ops[0];
      const applied = op && applyOp(book, op);
      if (!applied?.ok) continue;
      versions.push(applied.book);
      kinds++;
    }
    expect(kinds).toBeGreaterThan(300);
    for (const book of versions.filter((_, i) => i % 40 === 1 || i === versions.length - 1)) expect(said(open(book.toBytes()))).toEqual(said(book));
    expect(Buffer.from(first.toBytes()).equals(Buffer.from(fixture('openpyxl.xlsx').toBytes()))).toBe(true);
    if (SOFFICE) expect(libreOffice(versions.at(-1)?.toBytes() ?? new Uint8Array(), 'xlsx').length).toBeGreaterThan(5);
  }, 60_000);
});
