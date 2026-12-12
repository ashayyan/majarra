/**
 * P12-O1: Word, PowerPoint and PDF files a job writes: they open (every part they need is there),
 * hold the words given, set Arabic right to left, and the `document` evidence checks them.
 */
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DocumentBlock } from '@majarra/shared';
import {
  crc32,
  documentHolds,
  DocumentTools,
  EvidenceChecker,
  inspectDocument,
  pdfUnsupported,
  readZip,
  writeDocx,
  writePdf,
  writePptx,
  writeZip,
  xmlText,
} from '../../src/index.js';

const BLOCKS: DocumentBlock[] = [
  { kind: 'heading', text: 'Summary', level: 1 },
  { kind: 'paragraph', text: 'Sales grew (a lot) in Q3 & Q4 — “nicely”.' },
  { kind: 'bullets', items: ['One', 'Two <b>'] },
  { kind: 'heading', text: 'Details', level: 2 },
];

describe('P12-O1 zip', () => {
  it('crc32 matches the standard check value', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });

  it('reads back what it writes, and refuses a cut file or one that opens too large', () => {
    const zip = writeZip([
      { name: 'a.txt', data: Buffer.from('hello') },
      { name: 'dir/b.xml', data: Buffer.from('<x/>'.repeat(1000)) },
    ]);
    const parts = readZip(zip, 1_000_000);
    expect(parts?.get('a.txt')?.toString()).toBe('hello');
    expect(parts?.get('dir/b.xml')?.length).toBe(4000);
    expect(readZip(zip.subarray(0, zip.length - 30), 1_000_000)).toBeNull();
    expect(readZip(zip, 100)).toBeNull();
    expect(readZip(Buffer.from('not a zip at all, just words'), 1000)).toBeNull();
  });
});

describe('P12-O1 writing', () => {
  it('a Word file opens and holds the title, headings, paragraphs and bullets', () => {
    const check = inspectDocument(writeDocx({ title: 'Quarterly report', blocks: BLOCKS }), 'docx');
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    for (const words of ['Quarterly report', 'Summary', 'Sales grew (a lot) in Q3 & Q4', 'Two <b>', 'Details']) expect(documentHolds(check.text, words)).toBe(true);
  });

  it('a Word file sets Arabic right to left', async () => {
    const parts = readZip(writeDocx({ title: 'تقرير', blocks: [{ kind: 'paragraph', text: 'هذا نص عربي' }] }), 1_000_000);
    const xml = parts?.get('word/document.xml')?.toString('utf8') ?? '';
    expect(xml).toContain('<w:bidi/>');
    expect(xml).toContain('<w:rtl/>');
    expect(xml).toContain('هذا نص عربي');
    await Promise.resolve();
  });

  it('a deck opens with one slide per entry and their words', () => {
    const bytes = writePptx({ title: 'Deck', slides: [{ title: 'Majarra', bullets: ['Any goal'] }, { title: 'Why', bullets: ['Fast', 'عربي'] }, { title: 'End' }] });
    const parts = readZip(bytes, 10_000_000);
    expect([...(parts?.keys() ?? [])].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(3);
    expect(parts?.get('ppt/slides/slide2.xml')?.toString('utf8')).toContain('rtl="1"');
    const check = inspectDocument(bytes, 'pptx');
    expect(check.ok && documentHolds(check.text, 'Majarra Any goal Why Fast')).toBe(true);
  });

  it('a PDF opens, holds its words, and runs onto more pages when long', () => {
    const long: DocumentBlock[] = [...BLOCKS, { kind: 'paragraph', text: 'word '.repeat(4000).trim() }];
    const bytes = writePdf({ title: 'Report (PDF)', blocks: long });
    expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    const check = inspectDocument(bytes, 'pdf');
    expect(check.ok && documentHolds(check.text, 'Sales grew (a lot) in Q3 & Q4')).toBe(true);
    expect((bytes.toString('latin1').match(/\/Type \/Page /g) ?? []).length).toBeGreaterThan(1);
  });

  it('a PDF takes Latin text only', () => {
    expect(pdfUnsupported('Café — “ok” • €5')).toEqual([]);
    expect(pdfUnsupported('مرحبا')).not.toEqual([]);
  });

  it('XML text is escaped and characters XML cannot hold are left out', () => {
    expect(xmlText('a & <b> "c" \u0001')).toBe('a &amp; &lt;b&gt; &quot;c&quot; ');
  });

  it('a file that is not what it says does not open', () => {
    expect(inspectDocument(Buffer.from('hello'), 'docx').ok).toBe(false);
    expect(inspectDocument(writeDocx({ title: 'x', blocks: BLOCKS }), 'pptx').ok).toBe(false);
    expect(inspectDocument(writeZip([{ name: 'word/document.xml', data: Buffer.from('<w:t>x</w:t>') }]), 'docx').ok).toBe(false);
    const pdf = writePdf({ title: 'x', blocks: BLOCKS });
    expect(inspectDocument(pdf.subarray(0, pdf.length - 40), 'pdf').ok).toBe(false);
    expect(inspectDocument(Buffer.from('%PDF-1.4 nothing'), 'pdf').ok).toBe(false);
  });
});

describe('P12-O1 documents__write and document evidence', () => {
  let work: string;
  let outside: string;
  beforeEach(async () => {
    work = await mkdtemp(path.join(tmpdir(), 'majarra-docs-'));
    outside = await mkdtemp(path.join(tmpdir(), 'majarra-out-'));
  });
  afterEach(async () => {
    await rm(work, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  const tools = () => new DocumentTools({ workspaceDir: work });

  it('writes a Word file in the workspace that the evidence counts, with its words', async () => {
    const result = await tools().call('documents__write', { path: 'out/report.docx', title: 'Report', blocks: BLOCKS });
    expect(result.isError).toBe(false);
    const checker = new EvidenceChecker({ workspaceDirs: [work] });
    expect((await checker.check({ kind: 'document', path: 'out/report.docx' })).ok).toBe(true);
    expect((await checker.check({ kind: 'document', path: 'out/report.docx', contains: 'Sales grew' })).ok).toBe(true);
    const missing = await checker.check({ kind: 'document', path: 'out/report.docx', contains: 'Revenue' });
    expect(missing).toMatchObject({ ok: false, detail: expect.stringContaining('does not say') });
  });

  it('the evidence refuses a file that does not open or is missing', async () => {
    await writeFile(path.join(work, 'fake.pptx'), 'not a deck');
    const checker = new EvidenceChecker({ workspaceDirs: [work] });
    expect(await checker.check({ kind: 'document', path: 'fake.pptx' })).toMatchObject({ ok: false, detail: expect.stringContaining('does not open') });
    expect(await checker.check({ kind: 'document', path: 'gone.pdf' })).toMatchObject({ ok: false, detail: expect.stringContaining('does not exist') });
    expect(await checker.check({ kind: 'document', path: '../x.pdf' })).toMatchObject({ ok: false, detail: expect.stringContaining('outside') });
  });

  it('writes a deck and a PDF', async () => {
    expect((await tools().call('documents__write', { path: 'deck.pptx', title: 'Deck', slides: [{ title: 'One', bullets: ['a'] }] })).isError).toBe(false);
    expect((await tools().call('documents__write', { path: 'r.pdf', title: 'R', blocks: BLOCKS })).isError).toBe(false);
    const checker = new EvidenceChecker({ workspaceDirs: [work] });
    expect((await checker.check({ kind: 'document', path: 'deck.pptx', contains: 'One' })).ok).toBe(true);
    expect((await checker.check({ kind: 'document', path: 'r.pdf', contains: 'Summary' })).ok).toBe(true);
  });

  it('refuses paths outside the workspace, the wrong shape, and Arabic in a PDF', async () => {
    const t = tools();
    expect((await t.call('documents__write', { path: '../x.docx', title: 'x', blocks: BLOCKS })).isError).toBe(true);
    expect((await t.call('documents__write', { path: '/etc/x.docx', title: 'x', blocks: BLOCKS })).isError).toBe(true);
    expect((await t.call('documents__write', { path: 'x.pptx', title: 'x', blocks: BLOCKS })).isError).toBe(true);
    expect((await t.call('documents__write', { path: 'x.txt', title: 'x', blocks: BLOCKS })).isError).toBe(true);
    const arabic = await t.call('documents__write', { path: 'x.pdf', title: 'تقرير', blocks: BLOCKS });
    expect(arabic).toMatchObject({ isError: true, text: expect.stringContaining('.docx') });
  });

  it('never writes over a file unless asked', async () => {
    await writeFile(path.join(work, 'keep.docx'), 'mine');
    const t = tools();
    expect((await t.call('documents__write', { path: 'keep.docx', title: 'x', blocks: BLOCKS })).isError).toBe(true);
    expect(await readFile(path.join(work, 'keep.docx'), 'utf8')).toBe('mine');
    expect((await t.call('documents__write', { path: 'keep.docx', title: 'x', blocks: BLOCKS, replace: true })).isError).toBe(false);
  });

  it('does not follow a folder link out of the workspace', async () => {
    await mkdir(path.join(work, 'sub'));
    try {
      await symlink(outside, path.join(work, 'sub', 'link'), 'dir');
    } catch {
      return; // No links on this system.
    }
    const result = await tools().call('documents__write', { path: 'sub/link/x.docx', title: 'x', blocks: BLOCKS });
    expect(result.isError).toBe(true);
  });

  it('offers one tool and marks it as one that writes', async () => {
    const t = tools();
    const listed = await t.list();
    expect(listed.map((x) => x.name)).toEqual(['documents__write']);
    expect(t.hints('mcp__majarra__documents__write')?.hints.readOnly).toBe(false);
  });
});
