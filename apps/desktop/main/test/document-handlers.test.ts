import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DocumentTools } from '@majarra/core';
import { documentResponseSchemas } from '@majarra/shared';
import { createDefaultHandlers, NotFoundError, NotImplementedError } from '../src/handlers.js';

// P12-O3b: the person reviews and edits what a bot delivered. Edits change the file only.

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function setup() {
  const workspaceDir = mkdtempSync(path.join(tmpdir(), 'majarra-doc-ipc-'));
  roots.push(workspaceDir);
  const tools = new DocumentTools({ workspaceDir, newId: () => '00000000-0000-4000-8000-000000000001' });
  const handlers = createDefaultHandlers({ appVersion: '0.0.0', documents: tools });
  return { tools, handlers, workspaceDir };
}

describe('documents.* (P12-O3b)', () => {
  it('lists names only, reads the words, keeps edits, then discards', async () => {
    const { tools, handlers, workspaceDir } = setup();
    await tools.call('documents__write', { path: 'out/report.docx', title: 'Report', blocks: [{ kind: 'paragraph', text: 'Old' }] });
    const { documents } = await handlers['documents.list']({});
    expect(documents).toHaveLength(1);
    expect(JSON.stringify(documents)).not.toContain(workspaceDir);
    const id = documents[0]?.id ?? '';
    expect((await handlers['documents.get']({ id })).words).toEqual({ title: 'Report', blocks: [{ kind: 'paragraph', text: 'Old' }] });
    const kept = await handlers['documents.keep']({ id, words: { title: 'Report', blocks: [{ kind: 'paragraph', text: 'New' }] } });
    expect(kept).toMatchObject({ document: { name: 'report.docx', kept: true } });
    await expect(handlers['documents.keep']({ id, words: { title: 'Deck', slides: [{ title: 'Wrong shape' }] } })).resolves.toEqual({ problem: 'not_written' });
    await handlers['documents.discard']({ id });
    await expect(handlers['documents.get']({ id })).rejects.toBeInstanceOf(NotFoundError);
    await expect(handlers['documents.discard']({ id })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('a table and the look of a document cross as they were written', async () => {
    const { tools, handlers } = setup();
    const words = { title: 'Costs', look: 'blue', blocks: [{ kind: 'table', header: ['City', 'Nights'], rows: [['Rome', '3']] }] };
    await tools.call('documents__write', { path: 'costs.docx', ...words });
    const { documents } = documentResponseSchemas['documents.list'].parse(await handlers['documents.list']({}));
    const got = documentResponseSchemas['documents.get'].parse(await handlers['documents.get']({ id: documents[0]?.id ?? '' }));
    expect(got.words).toEqual(words);
  });

  it('answers NOT_FOUND for an id it never delivered', async () => {
    const { handlers } = setup();
    await expect(handlers['documents.get']({ id: '00000000-0000-4000-8000-000000000009' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('without document tools, documents.* are not implemented', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['documents.list']({})).rejects.toBeInstanceOf(NotImplementedError);
  });
});
