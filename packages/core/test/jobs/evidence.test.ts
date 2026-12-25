import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { evidenceSchema } from '@majarra/shared';
import { EvidenceChecker } from '../../src/jobs/evidence.js';
import { itemPrompt } from '../../src/jobs/job-protocol.js';
import { hand, rows } from '../sheets/helpers.js';

let work: string;
beforeEach(() => {
  work = mkdtempSync(path.join(tmpdir(), 'majarra-evidence-'));
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('a spreadsheet as proof of a step (2026-12-24)', () => {
  const sheet = '<row r="1"><c r="A1" t="inlineStr"><is><t>Rent for May</t></is></c><c r="B1"><v>1200</v></c></row>';
  const check = (file: string, contains?: string) => new EvidenceChecker({ workspaceDirs: [work] }).check({ kind: 'document', path: file, ...(contains !== undefined && { contains }) });

  it('a plan may name a workbook, and any other file is still no document', () => {
    for (const name of ['costs.xlsx', 'Costs.XLSM']) expect(evidenceSchema.safeParse({ kind: 'document', path: name }).success, name).toBe(true);
    for (const name of ['costs.xls', 'costs.csv', 'costs.xlsb']) expect(evidenceSchema.safeParse({ kind: 'document', path: name }).success, name).toBe(false);
  });

  it('passes when it opens and a cell holds the text', async () => {
    writeFileSync(path.join(work, 'costs.xlsx'), hand(rows(sheet)));
    expect(await check('costs.xlsx')).toEqual({ ok: true, detail: 'costs.xlsx opens as an Excel file' });
    expect(await check('costs.xlsx', 'rent for MAY')).toEqual({ ok: true, detail: 'costs.xlsx opens as an Excel file and says "rent for MAY"' });
    expect(await check('costs.xlsx', '1200')).toMatchObject({ ok: true });
  });

  it('fails when the text is not there, or the file only has the name of one', async () => {
    writeFileSync(path.join(work, 'costs.xlsx'), hand(rows(sheet)));
    writeFileSync(path.join(work, 'fake.xlsx'), 'Item,Price');
    expect(await check('costs.xlsx', 'Salary')).toEqual({ ok: false, detail: 'costs.xlsx opens but does not say "Salary"' });
    expect(await check('fake.xlsx')).toEqual({ ok: false, detail: 'fake.xlsx does not open: it is not a readable Excel file' });
    expect(await check('gone.xlsm')).toEqual({ ok: false, detail: 'gone.xlsm does not exist' });
  });

  it('the bot is told what counts', () => {
    const prompt = itemPrompt({ goal: 'g', title: 't', position: 0, total: 1, evidence: { kind: 'document', path: 'costs.xlsx', contains: 'Rent' } });
    expect(prompt).toContain('the document costs.xlsx opens as an Excel file and says "Rent"');
  });
});
