/**
 * PDFs printed by Chromium (in the desktop app): the page they are printed from carries nothing
 * that runs or loads, the words of a real Chromium PDF read back in reading order (Arabic
 * included), and documents__write uses the printer for any script, falling back to the built-in
 * Latin writer only where that can show the words.
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

  it('reads a page whose text holds the words endobj and endstream', () => {
    const pdf = writePdf({ title: 'Keywords', blocks: [{ kind: 'paragraph', text: 'The endobj keyword ends an object, endstream a stream.' }] });
    expect(pdfWords(pdf, 1_000_000)).toBe('Keywords The endobj keyword ends an object, endstream a stream.');
  });

  it('reads the first page when the title has a line ending in the word stream', () => {
    const pdf = writePdf({ title: 'Revenue stream\nQuarterly report', blocks: [{ kind: 'paragraph', text: 'Sales grew this quarter.' }] });
    expect(pdfWords(pdf, 1_000_000)).toContain('Sales grew this quarter.');
  });

  it('steps over strings and comments that hold the words stream and endobj', () => {
    const content = 'BT /F1 12 Tf 72 720 Td (Shown text.) Tj ET';
    const pdf = Buffer.from(
      [
        '%PDF-1.4',
        '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
        '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
        '3 0 obj << /Type /Page /Parent 2 0 R /Contents 5 0 R >> endobj',
        '4 0 obj << /Title (a (nested) stream\n) /Note <656e646f626a> % endobj stream',
        '/Subject (endobj) >> endobj',
        `5 0 obj << /Length ${String(content.length)} >> stream\n${content}\nendstream endobj`,
        'trailer << /Root 1 0 R >>',
        '%%EOF',
      ].join('\n'),
      'latin1',
    );
    expect(pdfWords(pdf, 1_000_000)).toBe('Shown text.');
  });

  it('reads a page that names a resource /stream at the end of a line', () => {
    const content = 'BT /F1 12 Tf 72 720 Td (Named stream text.) Tj ET';
    const pdf = Buffer.from(
      [
        '%PDF-1.4',
        '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
        '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
        '3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 6 0 R /stream',
        '5 0 R >> >> >> endobj',
        `4 0 obj << /Length ${String(content.length)} >> stream\n${content}\nendstream endobj`,
        'trailer << /Root 1 0 R >>',
        '%%EOF',
      ].join('\n'),
      'latin1',
    );
    expect(pdfWords(pdf, 1_000_000)).toBe('Named stream text.');
  });

  it('reads a page whose objects are padded with NUL bytes after endobj', () => {
    const content = 'BT /F1 12 Tf 72 720 Td (Padded text.) Tj ET';
    const pdf = Buffer.from(
      [
        '%PDF-1.4',
        '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
        '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
        '3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\0\0\0',
        `4 0 obj << /Length ${String(content.length)} >> stream\n${content}\nendstream endobj`,
        'trailer << /Root 1 0 R >>',
        '%%EOF',
      ].join('\n'),
      'latin1',
    );
    expect(pdfWords(pdf, 1_000_000)).toBe('Padded text.');
  });

  it('reads a stream whose length is kept in another object, with a number of more than one digit', () => {
    const content = 'BT /F1 12 Tf 72 720 Td (Here is some text.) Tj ET';
    const pdf = Buffer.from(
      [
        '%PDF-1.4',
        '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
        '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
        '3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj',
        `4 0 obj << /Length 10 0 R >> stream\n${content}\nendstream endobj`,
        `10 0 obj ${String(content.length + 1)} endobj`,
        'trailer << /Root 1 0 R >>',
        '%%EOF',
      ].join('\n'),
      'latin1',
    );
    expect(pdfWords(pdf, 1_000_000)).toBe('Here is some text.');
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
    expect((await t.list())[0]?.description).toContain('Right-to-left text is set right to left in all three');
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

  it('never writes over a file another write made while this one was printing, unless told to replace', async () => {
    const fixture = await readFile(FIXTURE);
    // Each print is let go by its own title, since the two may reach the printer in either order.
    const waiting: Array<{ title: string; go: () => void }> = [];
    const t = new DocumentTools({
      workspaceDir: work,
      printPdf: (html) =>
        new Promise((resolve) =>
          waiting.push({ title: html.includes('Second') ? 'Second' : 'First', go: () => resolve(new Uint8Array(fixture)) }),
        ),
    });
    const release = (title: string): void => waiting.find((w) => w.title === title)?.go();
    const first = t.call('documents__write', { path: 'summary.pdf', ...FIXTURE_WORDS });
    const second = t.call('documents__write', { path: 'summary.pdf', ...FIXTURE_WORDS, title: 'Second' });
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    release('First');
    expect((await first).isError).toBe(false);
    const kept = await readFile(path.join(work, 'summary.pdf'));
    release('Second');
    expect(await second).toMatchObject({ isError: true, text: expect.stringContaining('already exists') });
    expect((await readFile(path.join(work, 'summary.pdf'))).equals(kept)).toBe(true);
    // No temp file is left behind.
    expect((await readdir(work)).sort()).toEqual(['summary.pdf']);
    // With replace, the later write does go over it.
    const replaced = t.call('documents__write', { path: 'summary.pdf', ...FIXTURE_WORDS, replace: true });
    await vi.waitFor(() => expect(waiting).toHaveLength(3));
    waiting[2]?.go();
    expect((await replaced).isError).toBe(false);
  });

  it("saves a document whose name is near the file system's length limit", async () => {
    const fixture = await readFile(FIXTURE);
    const t = new DocumentTools({ workspaceDir: work, printPdf: () => Promise.resolve(new Uint8Array(fixture)) });
    const name = `${'r'.repeat(250)}.pdf`;
    expect((await t.call('documents__write', { path: name, ...FIXTURE_WORDS })).isError).toBe(false);
    expect(await readdir(work)).toEqual([name]);
  });

  it('writes nothing for a call stopped while its PDF waited to print, not even a replacement', async () => {
    await writeFile(path.join(work, 'report.pdf'), 'the old report');
    const fixture = await readFile(FIXTURE);
    let release: (() => void) | undefined;
    const signals: (AbortSignal | undefined)[] = [];
    const t = new DocumentTools({
      workspaceDir: work,
      printPdf: (_html, signal) => {
        signals.push(signal);
        return new Promise((resolve) => (release = () => resolve(new Uint8Array(fixture))));
      },
    });
    const stop = new AbortController();
    const call = t.call('documents__write', { path: 'report.pdf', ...FIXTURE_WORDS, replace: true }, stop.signal);
    await vi.waitFor(() => expect(release).toBeDefined());
    expect(signals[0]).toBe(stop.signal);
    stop.abort();
    release?.();
    expect(await call).toMatchObject({ isError: true, text: 'The call was cancelled.' });
    expect(await readFile(path.join(work, 'report.pdf'), 'utf8')).toBe('the old report');
    expect(t.delivered()).toEqual([]);
    // A Latin PDF whose print was stopped does not fall back to the built-in writer either.
    const stopped = new AbortController();
    const latin = new DocumentTools({
      workspaceDir: work,
      printPdf: () => {
        stopped.abort();
        return Promise.reject(new Error('The print was stopped'));
      },
    });
    const later = latin.call('documents__write', { path: 'latin.pdf', title: 'Plain', blocks: [{ kind: 'paragraph', text: 'English only' }] }, stopped.signal);
    expect(await later).toMatchObject({ isError: true, text: 'The call was cancelled.' });
    expect((await readdir(work)).sort()).toEqual(['report.pdf']);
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
