import { describe, expect, it, vi } from 'vitest';
import { createWindowOpenHandler, externalLink } from '../src/external-links.js';

describe('externalLink', () => {
  it('opens the pages Majarra itself names without a question', () => {
    for (const url of ['https://docs.claude.com/en/docs/claude-code/setup', 'https://developers.openai.com/codex/cli']) expect(externalLink(url)).toEqual({ href: url, ask: false });
  });

  it('asks about every other web page, with the address as it will open', () => {
    for (const [url, href] of [
      ['https://example.org/a?b=1#c', 'https://example.org/a?b=1#c'],
      ['http://localhost:5173', 'http://localhost:5173/'],
      ['http://docs.claude.com/', 'http://docs.claude.com/'],
      ['https://docs.claude.com:8443/', 'https://docs.claude.com:8443/'],
      ['https://docs.claude.com.evil.example/', 'https://docs.claude.com.evil.example/'],
      // A look-alike letter shows as what it is.
      ['https://\u0430pple.com/', 'https://xn--pple-43d.com/'],
    ] as const) {
      expect(externalLink(url)).toEqual({ href, ask: true });
    }
  });

  it('never opens anything else', () => {
    for (const url of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ms-settings:privacy', 'app://majarra/index.html', 'https://user:pass@docs.claude.com/', `https://example.org/${'a'.repeat(1000)}`, 'not a url', ''])
      expect(externalLink(url), url).toBeNull();
  });
});

describe('createWindowOpenHandler', () => {
  const made = (answer: () => Promise<boolean>) => {
    const open = vi.fn(() => Promise.resolve());
    const ask = vi.fn(answer);
    return { open, ask, press: createWindowOpenHandler({ open, ask }) };
  };
  const settled = () => new Promise((r) => setTimeout(r, 0));

  it('never opens an Electron window, and hands its own pages to the system browser', () => {
    const { open, ask, press } = made(() => Promise.resolve(false));
    expect(press({ url: 'https://docs.claude.com/en/docs/claude-code/setup' })).toEqual({ action: 'deny' });
    expect(open).toHaveBeenCalledExactlyOnceWith('https://docs.claude.com/en/docs/claude-code/setup');
    expect(ask).not.toHaveBeenCalled();
  });

  it('opens a page a bot found only after a yes to its whole address', async () => {
    const no = made(() => Promise.resolve(false));
    expect(no.press({ url: 'https://example.org/a?b=1' })).toEqual({ action: 'deny' });
    await settled();
    expect(no.ask).toHaveBeenCalledExactlyOnceWith('https://example.org/a?b=1');
    expect(no.open).not.toHaveBeenCalled();
    const yes = made(() => Promise.resolve(true));
    yes.press({ url: 'https://example.org/a?b=1' });
    await settled();
    expect(yes.open).toHaveBeenCalledExactlyOnceWith('https://example.org/a?b=1');
  });

  it('asks one question at a time, and again after an answer', async () => {
    let answer: (yes: boolean) => void = () => {};
    const { ask, press } = made(() => new Promise((done) => (answer = done)));
    press({ url: 'https://example.org/1' });
    press({ url: 'https://example.org/2' });
    expect(ask).toHaveBeenCalledTimes(1);
    answer(false);
    await settled();
    press({ url: 'https://example.org/2' });
    expect(ask).toHaveBeenLastCalledWith('https://example.org/2');
  });

  it('swallows a failing system browser or dialog', async () => {
    const press = createWindowOpenHandler({ open: () => Promise.reject(new Error('no browser')), ask: () => Promise.reject(new Error('no window')) });
    expect(press({ url: 'https://developers.openai.com/codex/cli' })).toEqual({ action: 'deny' });
    expect(press({ url: 'https://example.org/' })).toEqual({ action: 'deny' });
    await settled();
  });
});
