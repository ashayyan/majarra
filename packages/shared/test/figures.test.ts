import { describe, expect, it } from 'vitest';
import {
  FIGURES_MAX,
  checkFigures,
  extractFigures,
  factCheckInstructions,
  normaliseDigits,
} from '../src/figures.js';

const ITEM = [
  'Q3 summary from the vendor',
  'Invoice total 1,250.50 SAR',
  'Delivery fee 40 SAR',
  'Discount rate 12%',
  'Signed in 2025',
].join('\n');

const SHEET = { name: 'Q3 report.xlsx', text: 'Item,Amount\nInvoice total,1250.5\nDelivery fee,45\n' };
const MAIL = { name: 'mail from Sara, 3 Dec', text: 'Hi, the invoice total is 1,250.50 SAR as agreed.\nThanks' };
const NOTES = { name: 'notes.md', text: 'Nothing about money here.' };

describe('extractFigures (P12-B6)', () => {
  it('reads each figure with its label and unit, and skips a bare year', () => {
    expect(extractFigures(ITEM)).toEqual([
      { label: 'invoice total', value: 1250.5, raw: '1,250.50', unit: 'SAR' },
      { label: 'delivery fee', value: 40, raw: '40', unit: 'SAR' },
      { label: 'discount rate', value: 12, raw: '12', unit: '%' },
    ]);
  });

  it('reads Arabic-Indic digits and Arabic marks', () => {
    expect(normaliseDigits('المجموع ١٬٢٥٠٫٥')).toBe('المجموع 1,250.5');
    const [figure] = extractFigures('المجموع الكلي ١٬٢٥٠٫٥ ر.س');
    expect(figure).toMatchObject({ label: 'المجموع الكلي', value: 1250.5 });
  });

  it('stops at FIGURES_MAX', () => {
    const many = Array.from({ length: FIGURES_MAX + 5 }, (_, i) => `line ${i} cost ${i + 3}`).join('\n');
    expect(extractFigures(many)).toHaveLength(FIGURES_MAX);
  });
});

describe('checkFigures (P12-B6)', () => {
  const [total, fee, rate] = extractFigures(ITEM);
  if (total === undefined || fee === undefined || rate === undefined) throw new Error('fixture');

  it('reports a match with the source that agrees', () => {
    const [check] = checkFigures([total], [SHEET, MAIL]);
    expect(check?.findings).toEqual([
      { source: 'Q3 report.xlsx', verdict: 'match' },
      { source: 'mail from Sara, 3 Dec', verdict: 'match' },
    ]);
  });

  it('reports a mismatch with what the source says', () => {
    const [check] = checkFigures([fee], [SHEET]);
    expect(check?.findings).toEqual([{ source: 'Q3 report.xlsx', verdict: 'differ', found: '45' }]);
  });

  it('reports a figure the source does not mention as not found', () => {
    const checks = checkFigures([rate, total], [NOTES]);
    expect(checks.map((c) => c.findings)).toEqual([
      [{ source: 'notes.md', verdict: 'not_found' }],
      [{ source: 'notes.md', verdict: 'not_found' }],
    ]);
  });

  it('cannot look up a figure without a label', () => {
    const [bare] = extractFigures('42 SAR');
    if (bare === undefined) throw new Error('fixture');
    expect(checkFigures([bare], [{ name: 'a', text: '42 SAR' }])[0]?.findings[0]?.verdict).toBe('not_found');
  });
});

describe('factCheckInstructions (P12-B6)', () => {
  it('lists the figures and asks for one line per figure and source, changing nothing', () => {
    const text = factCheckInstructions(extractFigures(ITEM));
    expect(text).toContain('1. invoice total: 1,250.50 SAR');
    expect(text).toContain('3. discount rate: 12 %');
    expect(text).toContain('match, differ');
    expect(text).toContain('Change nothing and send nothing.');
  });
});
