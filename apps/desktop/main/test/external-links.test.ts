import { describe, expect, it, vi } from 'vitest';
import { createWindowOpenHandler, isAllowedExternalUrl } from '../src/external-links.js';

describe('isAllowedExternalUrl', () => {
  it('allows the engine install pages over https', () => {
    expect(isAllowedExternalUrl('https://docs.claude.com/en/docs/claude-code/setup')).toBe(true);
    expect(isAllowedExternalUrl('https://developers.openai.com/codex/cli')).toBe(true);
  });

  it('rejects other schemes, hosts, credentials, ports and junk', () => {
    for (const url of [
      'http://docs.claude.com/en/docs/claude-code/setup',
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'ms-settings:privacy',
      'app://majarra/index.html',
      'https://evil.example/',
      'https://docs.claude.com.evil.example/',
      'https://evildocs.claude.com/',
      'https://user:pass@docs.claude.com/',
      'https://docs.claude.com:8443/',
      'not a url',
      '',
    ]) {
      expect(isAllowedExternalUrl(url)).toBe(false);
    }
  });
});

describe('createWindowOpenHandler', () => {
  it('never opens an Electron window, and hands allowed links to the system browser', () => {
    const open = vi.fn(() => Promise.resolve());
    const handler = createWindowOpenHandler(open);
    expect(handler({ url: 'https://docs.claude.com/en/docs/claude-code/setup' })).toEqual({ action: 'deny' });
    expect(open).toHaveBeenCalledExactlyOnceWith('https://docs.claude.com/en/docs/claude-code/setup');
  });

  it('drops links outside the allowlist', () => {
    const open = vi.fn(() => Promise.resolve());
    const handler = createWindowOpenHandler(open);
    expect(handler({ url: 'https://evil.example/' })).toEqual({ action: 'deny' });
    expect(open).not.toHaveBeenCalled();
  });

  it('swallows a failing system browser', async () => {
    const handler = createWindowOpenHandler(() => Promise.reject(new Error('no browser')));
    expect(handler({ url: 'https://developers.openai.com/codex/cli' })).toEqual({ action: 'deny' });
    await new Promise((r) => setTimeout(r, 0));
  });
});
