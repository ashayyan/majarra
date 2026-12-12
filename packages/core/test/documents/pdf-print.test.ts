/**
 * PDFs printed by Chromium (in the desktop app): the page they are printed from carries nothing
 * that runs or loads, the words of a real Chromium PDF read back in reading order (Arabic
 * included), and documents__write uses the printer for any script, falling back to the built-in
 * Latin writer only where that can show the words.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DocumentBlock } from '@majarra/shared';
import { documentHolds, documentHtml, DocumentTools, EvidenceChecker, htmlText, inspectDocument, pdfWords, writePdf } from '../../src/index.js';

const FIXTURE = new URL('../fixtures/documents/chromium-print.pdf', import.meta.url);

/** The words the fixture was printed from, through documentHtml and Electron's printToPDF. */
const FIXTURE_WORDS = {
  title: 'Quarterly report',
  blocks: [
    { kind: 'heading', text: 'Sales' },
    { kind: 'paragraph', text: 'Sales grew (a lot) in Q3 & Q4.' },
    { kind: 'paragraph', text: 'تقرير المبيعات الفصلي' },
    { kind: 'bullets', items: ['North region', 'المنطقة الشمالية'] },
  ] satisfies DocumentBlock[],
};

describe('the page a PDF is printed from', () => {
  it('escapes every word, so text that looks like markup is shown as text', () => {
    const html = documentHtml({
      title: 'A <script>alert(1)</script> title',
      blocks: [
        { kind: 'paragraph', text: '<img src="https://evil.example/x.png" onerror="x()"> & "quotes"' },
        { kind: 'bullets', items: ['<a href="https://evil.example">link</a>'] },
      ],
    });
    expect(html).not.toMatch(/<script|<img|<a |src="|href="|onerror="/i);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&amp; &quot;quotes&quot;');
  });

  it('loads and runs nothing, and lets each block take its own direction', () => {
    const html = documentHtml({ title: 'تقرير', blocks: [{ kind: 'heading', text: 'Summary', level: 2 }, { kind: 'paragraph', text: 'one\ntwo' }] });
    expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`);
    expect(html).not.toMatch(/url\(|@import|<link|<script/i);
    expect(html).toContain('<h1 dir="auto">تقرير</h1>');
    expect(html).toContain('<h3 dir="auto">Summary</h3>');
    expect(html).toContain('<p dir="auto">one<br>two</p>');
  });

  it('leaves out characters HTML cannot hold', () => {
    expect(htmlText('a\u0000b\u0007c\u007f￾')).toBe('abc');
  });
});

describe('reading a Chromium PDF back', () => {
  it('gives its words in reading order, Arabic included', async () => {
    const bytes = await readFile(FIXTURE);
    const check = inspectDocument(bytes, 'pdf');
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    for (const words of ['Quarterly report', 'Sales grew (a lot) in Q3 & Q4.', 'تقرير المبيعات الفصلي', 'North region', 'المنطقة الشمالية']) {
      expect(documentHolds(check.text, words)).toBe(true);
    }
    // Drawn right to left, read back the right way round.
    expect(documentHolds(check.text, 'الفصلي المبيعات تقرير')).toBe(false);
  });

  it('still reads the built-in writer\'s PDFs', () => {
    expect(pdfWords(writePdf({ title: 'Plain (one)', blocks: [{ kind: 'paragraph', text: 'Café \\ (5)' }] }), 1_000_000)).toBe('Plain (one) Café \\ (5)');
  });
});

describe('documents__write with a PDF printer', () => {
  let work: string;
  beforeEach(async () => {
    work = await mkdtemp(path.join(tmpdir(), 'majarra-print-'));
  });
  afterEach(async () => {
    await rm(work, { recursive: true, force: true });
  });

  it('prints any script, and the evidence finds the Arabic words', async () => {
    const pages: string[] = [];
    const fixture = await readFile(FIXTURE);
    const t = new DocumentTools({
      workspaceDir: work,
      printPdf: (html) => {
        pages.push(html);
        return Promise.resolve(new Uint8Array(fixture));
      },
    });
    expect((await t.list())[0]?.description).toContain('Arabic is set right to left in all three');
    const result = await t.call('documents__write', { path: 'out/report.pdf', ...FIXTURE_WORDS });
    expect(result.isError).toBe(false);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('تقرير المبيعات الفصلي');
    const checker = new EvidenceChecker({ workspaceDirs: [work] });
    expect((await checker.check({ kind: 'document', path: 'out/report.pdf', contains: 'المنطقة الشمالية' })).ok).toBe(true);
    // Word and PowerPoint files are written the same way as before, never printed.
    await t.call('documents__write', { path: 'r.docx', title: 'R', blocks: [{ kind: 'paragraph', text: 'x' }] });
    expect(pages).toHaveLength(1);
  });

  it('falls back to the built-in writer for Latin text when printing fails, and refuses other scripts', async () => {
    const t = new DocumentTools({ workspaceDir: work, printPdf: () => Promise.reject(new Error('no window')) });
    expect((await t.call('documents__write', { path: 'latin.pdf', title: 'Plain', blocks: [{ kind: 'paragraph', text: 'English only' }] })).isError).toBe(false);
    const check = inspectDocument(await readFile(path.join(work, 'latin.pdf')), 'pdf');
    expect(check.ok && documentHolds(check.text, 'English only')).toBe(true);
    const arabic = await t.call('documents__write', { path: 'arabic.pdf', ...FIXTURE_WORDS });
    expect(arabic).toMatchObject({ isError: true, text: expect.stringContaining('could not be printed') });
    await expect(readFile(path.join(work, 'arabic.pdf'))).rejects.toThrow();
  });

  it('does not keep a printed file that does not open as a PDF', async () => {
    const t = new DocumentTools({ workspaceDir: work, printPdf: () => Promise.resolve(new TextEncoder().encode('not a pdf')) });
    const result = await t.call('documents__write', { path: 'bad.pdf', ...FIXTURE_WORDS });
    expect(result).toMatchObject({ isError: true, text: expect.stringContaining('does not start like a PDF') });
    await expect(readFile(path.join(work, 'bad.pdf'))).rejects.toThrow();
  });

  it('lets the person keep Arabic edits to a printed PDF', async () => {
    const fixture = await readFile(FIXTURE);
    const t = new DocumentTools({ workspaceDir: work, printPdf: () => Promise.resolve(new Uint8Array(fixture)) });
    await t.call('documents__write', { path: 'a.pdf', title: 'Plain', blocks: [{ kind: 'paragraph', text: 'English only' }] });
    const [doc] = t.delivered();
    if (!doc) throw new Error('none');
    await expect(t.keep(doc.id, FIXTURE_WORDS)).resolves.toMatchObject({ document: { kept: true } });
  });
});
