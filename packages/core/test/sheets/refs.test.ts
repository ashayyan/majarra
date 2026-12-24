/** Sheets Task 4: what a reference becomes when rows and columns are inserted, deleted, moved or filled. */
import { describe, expect, it } from 'vitest';
import { colName, colNumber, readFormula, shiftFormula, translateFormula, type Shift } from '../../src/index.js';

const HOME = 'Data';
const insert: Shift = { kind: 'insert', sheet: HOME, axis: 'row', at: 3, count: 2 };
const remove: Shift = { kind: 'delete', sheet: HOME, axis: 'row', at: 3, count: 2 };
/** Row 2 now stands in front of what was row 6. */
const move: Shift = { kind: 'move', sheet: HOME, axis: 'row', from: 2, count: 1, to: 6 };
const REF = '#REF!';

/** Formula, after inserting 2 rows at 3, after deleting rows 3 and 4, after moving row 2, filled 1 down and 1 right. */
const TABLE: [string, string, string, string, string][] = [
  ['A1', 'A1', 'A1', 'A1', 'B2'],
  ['A3', 'A5', REF, 'A2', 'B4'],
  ['$A$1', '$A$1', '$A$1', '$A$1', '$A$1'],
  ['$A$5', '$A$7', '$A$3', '$A$4', '$A$5'],
  ['$A5', '$A7', '$A3', '$A4', '$A6'],
  ['A$5', 'A$7', 'A$3', 'A$4', 'B$5'],
  ['a2', 'a2', 'a2', 'A5', 'B3'],
  ['A:A', 'A:A', 'A:A', 'A:A', 'B:B'],
  ['$A:C', '$A:C', '$A:C', '$A:C', '$A:D'],
  ['3:3', '5:5', REF, '2:2', '4:4'],
  ['$1:$2', '$1:$2', '$1:$2', '$1:$1', '$1:$2'],
  ['1:10', '1:12', '1:8', '1:10', '2:11'],
  ['A1:B2', 'A1:B2', 'A1:B2', 'A1:B1', 'B2:C3'],
  ['A2:B3', 'A2:B5', 'A2:B2', 'A2:B2', 'B3:C4'],
  ['A3:B4', 'A5:B6', REF, 'A2:B3', 'B4:C5'],
  ['A4:A9', 'A6:A11', 'A3:A7', 'A3:A9', 'B5:B10'],
  ['SUM(A1:A9)', 'SUM(A1:A11)', 'SUM(A1:A7)', 'SUM(A1:A9)', 'SUM(B2:B10)'],
  ['SUM(A2:A5)', 'SUM(A2:A7)', 'SUM(A2:A3)', 'SUM(A2:A5)', 'SUM(B3:B6)'],
  ['A1:B2 C3', 'A1:B2 C5', `A1:B2 ${REF}`, 'A1:B1 C2', 'B2:C3 D4'],
  ['SUM((A1,A5))', 'SUM((A1,A7))', 'SUM((A1,A3))', 'SUM((A1,A4))', 'SUM((B2,B6))'],
  ['Data!A5', 'Data!A7', 'Data!A3', 'Data!A4', 'Data!B6'],
  ['data!A3', 'data!A5', `data!${REF}`, 'data!A2', 'data!B4'],
  ["'My sheet'!B5", "'My sheet'!B5", "'My sheet'!B5", "'My sheet'!B5", "'My sheet'!C6"],
  ["'It''s'!B5:C9", "'It''s'!B5:C9", "'It''s'!B5:C9", "'It''s'!B5:C9", "'It''s'!C6:D10"],
  ['[1]Data!A5', '[1]Data!A5', '[1]Data!A5', '[1]Data!A5', '[1]Data!B6'],
  ["'[Book one.xlsx]Data'!A5", "'[Book one.xlsx]Data'!A5", "'[Book one.xlsx]Data'!A5", "'[Book one.xlsx]Data'!A5", "'[Book one.xlsx]Data'!B6"],
  ['"A5"&A5', '"A5"&A7', '"A5"&A3', '"A5"&A4', '"A5"&B6'],
  ['"say ""A5"""&A5', '"say ""A5"""&A7', '"say ""A5"""&A3', '"say ""A5"""&A4', '"say ""A5"""&B6'],
  ['LOG10(A5)', 'LOG10(A7)', 'LOG10(A3)', 'LOG10(A4)', 'LOG10(B6)'],
  ['ATAN2(A5,2)', 'ATAN2(A7,2)', 'ATAN2(A3,2)', 'ATAN2(A4,2)', 'ATAN2(B6,2)'],
  ['Rate_5*A5', 'Rate_5*A7', 'Rate_5*A3', 'Rate_5*A4', 'Rate_5*B6'],
  ['TAX2025*A5', 'TAX2025*A7', 'TAX2025*A3', 'TAX2025*A4', 'TAX2025*B6'],
  ['Sales[Total]+A5', 'Sales[Total]+A7', 'Sales[Total]+A3', 'Sales[Total]+A4', 'Sales[Total]+B6'],
  ["Sales[[#This Row],[A5']]]", "Sales[[#This Row],[A5']]]", "Sales[[#This Row],[A5']]]", "Sales[[#This Row],[A5']]]", "Sales[[#This Row],[A5']]]"],
  ['1.5E3+A5', '1.5E3+A7', '1.5E3+A3', '1.5E3+A4', '1.5E3+B6'],
  ['#REF!+A5', '#REF!+A7', '#REF!+A3', '#REF!+A4', '#REF!+B6'],
  ['IF(A5=#N/A,"x",TRUE)', 'IF(A7=#N/A,"x",TRUE)', 'IF(A3=#N/A,"x",TRUE)', 'IF(A4=#N/A,"x",TRUE)', 'IF(B6=#N/A,"x",TRUE)'],
  ['Jan:Mar!A5', 'Jan:Mar!A5', 'Jan:Mar!A5', 'Jan:Mar!A5', 'Jan:Mar!B6'],
  ['_xlfn.XLOOKUP(A5,B:B,C:C)', '_xlfn.XLOOKUP(A7,B:B,C:C)', '_xlfn.XLOOKUP(A3,B:B,C:C)', '_xlfn.XLOOKUP(A4,B:B,C:C)', '_xlfn.XLOOKUP(B6,C:C,D:D)'],
  ['A5#', 'A7#', 'A3#', 'A4#', 'B6#'],
  ['A5 + -A5%', 'A7 + -A7%', 'A3 + -A3%', 'A4 + -A4%', 'B6 + -B6%'],
];

const NAMES = new Set(['tax2025', 'rate_5']);

describe('formulas when lines move', () => {
  it.each(TABLE)('%s', (formula, inserted, deleted, moved, filled) => {
    expect(shiftFormula(formula, HOME, insert, NAMES)).toBe(inserted);
    expect(shiftFormula(formula, HOME, remove, NAMES)).toBe(deleted);
    expect(shiftFormula(formula, HOME, move, NAMES)).toBe(moved);
    expect(translateFormula(formula, 1, 1, NAMES)).toBe(filled);
    expect(readFormula(formula, NAMES).map((t) => t.text).join('')).toBe(formula);
  });

  it('TAX2025 is column TAX when the workbook has no such name', () => {
    expect(shiftFormula('TAX2025', HOME, insert)).toBe('TAX2027');
  });

  it('columns move the same way, and a change on another sheet leaves the formula alone', () => {
    const col: Shift = { kind: 'insert', sheet: HOME, axis: 'col', at: 2, count: 1 };
    expect(shiftFormula('A1+B1+$C$1+SUM(A:B)+SUM(1:1)', HOME, col)).toBe('A1+C1+$D$1+SUM(A:C)+SUM(1:1)');
    expect(shiftFormula('B1', 'Other', col)).toBe('B1');
    expect(shiftFormula('Data!B1', 'Other', col)).toBe('Data!C1');
    expect(shiftFormula('XFD1', HOME, col)).toBe(REF);
  });

  it('a moved row takes its single references along; a range that holds both places stays', () => {
    const up: Shift = { kind: 'move', sheet: HOME, axis: 'row', from: 5, count: 2, to: 2 };
    expect(shiftFormula('A5+A6+A2+A4+A7', HOME, up)).toBe('A2+A3+A4+A6+A7');
    expect(shiftFormula('SUM(A2:A6)+SUM(A5:A6)+SUM(A1:A9)', HOME, up)).toBe('SUM(A2:A6)+SUM(A2:A3)+SUM(A1:A9)');
    expect(shiftFormula('SUM(A3:A5)', HOME, up)).toBe('SUM(A5:A6)');
  });

  it('a copy that would leave the sheet points at nothing', () => {
    expect(translateFormula('A1+$A$1', -1, 0)).toBe('#REF!+$A$1');
    expect(translateFormula('Data!A1', 0, -1)).toBe('Data!#REF!');
  });

  it('follows a renamed sheet and loses a removed one', () => {
    const rename: Shift = { kind: 'rename', sheet: 'Data', name: "Bob's 2026" };
    expect(shiftFormula("Data!A1+A1+'data'!B2+Other!C3+Data!Rate+\"Data!A1\"", 'Other', rename)).toBe("'Bob''s 2026'!A1+A1+'Bob''s 2026'!B2+Other!C3+'Bob''s 2026'!Rate+\"Data!A1\"");
    expect(shiftFormula('Data!A1', 'Other', { kind: 'rename', sheet: 'Data', name: 'Q1' })).toBe("'Q1'!A1");
    expect(shiftFormula('SUM(Data!A1:B2)+1', 'Other', { kind: 'drop', sheet: 'Data' })).toBe('SUM(#REF!)+1');
  });

  it('counts columns as Excel does', () => {
    for (const [name, n] of [['A', 1], ['Z', 26], ['AA', 27], ['XFD', 16384]] as const) {
      expect(colNumber(name)).toBe(n);
      expect(colName(n)).toBe(name);
    }
  });
});
