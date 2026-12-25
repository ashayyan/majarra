import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createChatSaver, type ChatSaverDeps } from '../src/chat-export.js';

const DOCUMENTS = path.join('/home', 'a', 'Documents');

function saver(filePath: string | null) {
  const deps = {
    showSaveDialog: vi.fn<ChatSaverDeps['showSaveDialog']>(async () => (filePath === null ? { canceled: true } : { canceled: false, filePath })),
    writeFile: vi.fn<ChatSaverDeps['writeFile']>(async () => undefined),
    printPdf: vi.fn<ChatSaverDeps['printPdf']>(async () => new Uint8Array([1, 2])),
    defaultDir: () => DOCUMENTS,
  };
  return { save: createChatSaver(deps), deps };
}

describe('createChatSaver', () => {
  it('writes Markdown where the person said, under a name made from the title', async () => {
    const { save, deps } = saver('/home/a/x.md');
    expect(await save({ title: 'Q3: plan / "notes"?', format: 'md', text: '# Q3' })).toBe(true);
    expect(deps.showSaveDialog).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: path.join(DOCUMENTS, 'Q3 plan notes.md'), filters: [{ name: 'Markdown file', extensions: ['md'] }] }));
    expect(deps.writeFile).toHaveBeenCalledWith('/home/a/x.md', '# Q3');
    expect(deps.printPdf).not.toHaveBeenCalled();
  });

  it('prints a PDF from the page', async () => {
    const { save, deps } = saver('/home/a/x.pdf');
    expect(await save({ title: 'Plan', format: 'pdf', text: '<html>' })).toBe(true);
    expect(deps.printPdf).toHaveBeenCalledWith('<html>');
    expect(deps.writeFile).toHaveBeenCalledWith('/home/a/x.pdf', new Uint8Array([1, 2]));
  });

  it('writes and prints nothing when the person closes the dialog', async () => {
    const { save, deps } = saver(null);
    expect(await save({ title: 'Plan', format: 'pdf', text: '<html>' })).toBe(false);
    expect(deps.printPdf).not.toHaveBeenCalled();
    expect(deps.writeFile).not.toHaveBeenCalled();
  });

  it.each([
    ['..', 'chat.md'],
    ['CON', 'chat.md'],
    ['nul.notes', 'chat.md'],
    ['  .hidden. ', 'hidden.md'],
    ['مرحبا', 'مرحبا.md'],
    ['a'.repeat(300), `${'a'.repeat(80)}.md`],
    ['..\\..\\x', 'x.md'],
  ])('names the file safely: %s', async (title, name) => {
    const { save, deps } = saver('/x');
    await save({ title, format: 'md', text: '' });
    expect(deps.showSaveDialog.mock.calls[0]?.[0].defaultPath).toBe(path.join(DOCUMENTS, name));
  });
});
