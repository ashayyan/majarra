import { describe, expect, it } from 'vitest';
import { attachedFileSchema, attachmentRequestSchemas, attachmentResponseSchemas } from '../src/attachments.js';

const ID = '11111111-1111-4111-8111-111111111111';

describe('attachment schemas (composer audit)', () => {
  it('attach.pick takes nothing or folder: true, and nothing else', () => {
    expect(attachmentRequestSchemas['attach.pick'].safeParse({}).success).toBe(true);
    expect(attachmentRequestSchemas['attach.pick'].safeParse({ folder: true }).success).toBe(true);
    expect(attachmentRequestSchemas['attach.pick'].safeParse({ folder: false }).success).toBe(false);
    expect(attachmentRequestSchemas['attach.pick'].safeParse({ path: '/etc' }).success).toBe(false);
  });

  it('attach.url takes one address within the limit', () => {
    expect(attachmentRequestSchemas['attach.url'].safeParse({ url: 'https://example.com' }).success).toBe(true);
    expect(attachmentRequestSchemas['attach.url'].safeParse({ url: '' }).success).toBe(false);
    expect(attachmentRequestSchemas['attach.url'].safeParse({ url: `https://a.com/${'x'.repeat(2100)}` }).success).toBe(false);
  });

  it('attach.drop takes relative paths only, with bytes as Uint8Array', () => {
    const drop = attachmentRequestSchemas['attach.drop'];
    expect(drop.safeParse({ entries: [{ path: 'notes/a.md', size: 3, bytes: new Uint8Array([1, 2, 3]) }] }).success).toBe(true);
    expect(drop.safeParse({ entries: [{ path: 'big.bin', size: 99 }] }).success).toBe(true);
    for (const path of ['/etc/passwd', '../x', 'a/../b', 'a//b', 'a\\b', './a']) {
      expect(drop.safeParse({ entries: [{ path, size: 1 }] }).success, path).toBe(false);
    }
    expect(drop.safeParse({ entries: [{ path: 'a', size: 1, bytes: 'aGk=' }] }).success).toBe(false);
    expect(drop.safeParse({ entries: [] }).success).toBe(false);
  });

  it('an attached item may name its kind and carry a png or jpeg thumbnail only', () => {
    expect(attachedFileSchema.safeParse({ id: ID, name: 'cat.png', kind: 'image', thumb: 'data:image/png;base64,iVBORw0KGgo=' }).success).toBe(true);
    expect(attachedFileSchema.safeParse({ id: ID, name: 'x', thumb: 'data:image/svg+xml;base64,PHN2Zz4=' }).success).toBe(false);
    expect(attachedFileSchema.safeParse({ id: ID, name: 'x', thumb: 'https://example.com/a.png' }).success).toBe(false);
    expect(attachedFileSchema.safeParse({ id: ID, name: 'x', kind: 'script' }).success).toBe(false);
  });

  it('every answer is files and refusals, with the new reasons', () => {
    for (const channel of ['attach.pick', 'attach.url', 'attach.drop'] as const) {
      expect(attachmentResponseSchemas[channel].safeParse({ files: [], refused: [{ name: 'x', reason: 'not_public' }] }).success).toBe(true);
    }
  });
});
