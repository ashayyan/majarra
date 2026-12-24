/** The spreadsheets' worker as the app builds it: one file with the calculator inside. */
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import { newWorkbook } from '@majarra/core';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SHEET_WORKER } from '../scripts/sheet-worker.mjs';
import { BooksLostError, createSheetWorker, type SheetTransport } from '../src/sheet-worker.js';

const bytes = newWorkbook([{ name: 'One', rows: [[1], [2], [3], [{ f: 'SUM(A1:A3)' }]] }]);
const rows = { sheet: 'One', view: null, from: 4, count: 1, col: 1, cols: 1 };
let code = '';
let made: SheetTransport | null = null;

beforeAll(async () => {
  const built = await build({ ...SHEET_WORKER, outdir: 'dist', write: false });
  expect(built.outputFiles).toHaveLength(1);
  code = built.outputFiles?.[0]?.text ?? '';
}, 60_000);
afterEach(() => made?.dispose());

describe('the worker of the spreadsheets', () => {
  it('opens a file and works its formulas out, from the one built file', async () => {
    made = createSheetWorker({ start: () => new Worker(code, { eval: true }) });
    expect(await made.run('open', 'a', { name: 'a.xlsx', bytes, draft: null })).toMatchObject({ ok: true });
    const now = await made.run('settle', 'a', undefined);
    expect(now.info.tabs[0]).toMatchObject({ name: 'One', rows: 4 });
    expect((await made.run('rows', 'a', rows))?.rows[0]?.cells[0]).toMatchObject({ t: '6', k: 'n' });
    await expect(made.run('bytes', 'b', undefined)).rejects.toThrow('no such book');
    expect(made.epoch).toBe(0);
  });

  it('is ended when it says nothing, and a new one takes the next step', async () => {
    let started = 0;
    made = createSheetWorker({ start: () => (++started === 1 ? new Worker('setInterval(() => {}, 1000)', { eval: true }) : new Worker(code, { eval: true })), silentMs: 1_500 });
    await expect(made.run('open', 'a', { name: 'a.xlsx', bytes, draft: null })).rejects.toBeInstanceOf(BooksLostError);
    expect(made.epoch).toBe(1);
    expect(await made.run('open', 'a', { name: 'a.xlsx', bytes, draft: null })).toMatchObject({ ok: true });
    expect(started).toBe(2);
  });

  it('answers every waiting step when it breaks', async () => {
    made = createSheetWorker({ start: () => new Worker('require("node:worker_threads").parentPort.on("message", () => { throw new Error("broken"); })', { eval: true }) });
    const both = await Promise.allSettled([made.run('bytes', 'a', undefined), made.run('bytes', 'b', undefined)]);
    expect(both.map((r) => r.status === 'rejected' && r.reason instanceof BooksLostError)).toEqual([true, true]);
  });
});
