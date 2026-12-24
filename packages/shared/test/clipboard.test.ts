import { describe, expect, it } from 'vitest';
import { CLIPBOARD_WRITE_CHANNEL, IPC_CHANNEL_NAMES, MAX_CLIPBOARD_TEXT } from '../src/channels.js';
import { parseClipboardWrite } from '../src/ipc.js';

describe('clipboard write channel', () => {
  it('is its own channel, outside the invoke allowlist', () => {
    expect(CLIPBOARD_WRITE_CHANNEL).toBe('clipboard.writeText');
    expect(IPC_CHANNEL_NAMES as readonly string[]).not.toContain(CLIPBOARD_WRITE_CHANNEL);
  });

  it('caps copied text at a million characters', () => {
    expect(MAX_CLIPBOARD_TEXT).toBe(1_000_000);
  });
});

describe('parseClipboardWrite', () => {
  it('accepts a plain string', () => {
    expect(parseClipboardWrite({ text: 'claude login' })).toEqual({ ok: true, text: 'claude login' });
    expect(parseClipboardWrite({ text: 'x'.repeat(MAX_CLIPBOARD_TEXT) })).toMatchObject({ ok: true });
  });

  it.each([
    ['empty text', { text: '' }],
    ['oversized text', { text: 'x'.repeat(MAX_CLIPBOARD_TEXT + 1) }],
    ['a non-string', { text: 42 }],
    ['extra keys', { text: 'a', html: '<b>a</b>' }],
    ['no object', 'claude login'],
    ['null', null],
  ])('refuses %s with INVALID_PAYLOAD and no input values', (_label, payload) => {
    const r = parseClipboardWrite(payload);
    expect(r).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    expect(JSON.stringify(r)).not.toContain('xxxxxxxx');
  });
});
