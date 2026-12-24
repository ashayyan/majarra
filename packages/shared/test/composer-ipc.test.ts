import { describe, expect, it } from 'vitest';
import { composerRequestSchemas, composerResponseSchemas, FILE_VIEW_TEXT_MAX } from '../src/composer.js';

const uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('composer IPC schemas', () => {
  it('opens a file by attachment, by a path a reply named, from the library, under a named folder, or from the dialog, and nothing else', () => {
    const open = composerRequestSchemas['fileView.open'];
    expect(open.safeParse({ attachmentId: uuid }).success).toBe(true);
    expect(open.safeParse({ threadId: uuid, path: 'out/data.csv' }).success).toBe(true);
    expect(open.safeParse({ pick: true }).success).toBe(true);
    expect(open.safeParse({ libraryId: uuid }).success).toBe(true);
    expect(open.safeParse({ root: 'work', path: 'out/data.csv' }).success).toBe(true);
    expect(open.safeParse({ root: 'work', path: '' }).success).toBe(false);
    expect(open.safeParse({ root: '/etc', path: 'passwd' }).success).toBe(false);
    expect(open.safeParse({ path: '/etc/passwd' }).success).toBe(false);
    expect(open.safeParse({ attachmentId: uuid, extra: 1 }).success).toBe(false);
  });

  it('caps what the editor saves and what a visual may hold', () => {
    expect(composerRequestSchemas['fileView.save'].safeParse({ token: uuid, text: 'a,b' }).success).toBe(true);
    expect(composerRequestSchemas['fileView.save'].safeParse({ token: uuid, text: 'x'.repeat(FILE_VIEW_TEXT_MAX + 1) }).success).toBe(false);
    expect(composerRequestSchemas['viz.frame'].safeParse({ html: '' }).success).toBe(false);
  });

  it('accepts only frame addresses on the app origin', () => {
    const frame = composerResponseSchemas['viz.frame'];
    expect(frame.safeParse({ url: `app://majarra/frames/${uuid}` }).success).toBe(true);
    expect(frame.safeParse({ url: `https://example.com/frames/${uuid}` }).success).toBe(false);
    expect(frame.safeParse({ url: `app://majarra/frames/../index.html` }).success).toBe(false);
  });

  it('answers a problem from a closed list', () => {
    const open = composerResponseSchemas['fileView.open'];
    expect(open.safeParse({ ok: false, problem: 'outside' }).success).toBe(true);
    expect(open.safeParse({ ok: false, problem: 'boom' }).success).toBe(false);
  });
});
