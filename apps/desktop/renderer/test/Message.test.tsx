import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '../src/i18n';
import { Message } from '../src/messages/Message';
import { applyTextDelta, emptyStream, type TextDeltaEvent } from '../src/messages/stream';

const renderMsg = (props: Parameters<typeof Message>[0]) =>
  render(
    <I18nProvider locale="ar">
      <Message {...props} />
    </I18nProvider>,
  );

const delta = (seq: number, text: string, runId = 'run-1'): TextDeltaEvent => ({
  type: 'text_delta',
  runId,
  seq,
  text,
});

describe('Message', () => {
  it('names the bot reply and the user message in Arabic', () => {
    renderMsg({ role: 'assistant', text: 'هلا' });
    expect(screen.getByRole('article', { name: 'رد البوت' })).toBeInTheDocument();
    renderMsg({ role: 'user', text: 'هلا' });
    expect(screen.getByRole('article', { name: 'رسالتك' })).toBeInTheDocument();
  });

  it('renders fenced code left to right with its language', () => {
    const { container } = renderMsg({ role: 'assistant', text: 'شغل:\n```bash\npnpm install\n```' });
    const pre = container.querySelector('pre') as HTMLElement;
    expect(pre).toHaveAttribute('dir', 'ltr');
    expect(pre).toHaveTextContent('pnpm install');
    expect(pre.parentElement).toHaveTextContent('bash');
  });

  it('renders inline code ltr, bold, and safe links only', () => {
    const { container } = renderMsg({
      role: 'assistant',
      text: 'شغل `pnpm test` و **راجع** [الدليل](https://majarra.app/docs) [خطر](javascript:alert(1))',
    });
    expect(container.querySelector('p code')).toHaveAttribute('dir', 'ltr');
    expect(container.querySelector('strong')).toHaveTextContent('راجع');
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://majarra.app/docs');
    expect(links[0]).toHaveAttribute('rel', 'noreferrer noopener');
  });

  it('gives each line its own direction', () => {
    const { container } = renderMsg({ role: 'assistant', text: 'هلا والله\nCan you check the Arabic text?' });
    const lines = [...container.querySelectorAll('[data-line]')];
    expect(lines.map((l) => l.getAttribute('dir'))).toEqual(['rtl', 'ltr']);
  });

  it('isolates a Windows path inside an Arabic line', () => {
    const { container } = renderMsg({ role: 'assistant', text: 'الملف في C:\\Users\\Ahmad\\notes.txt تمام' });
    const bdi = container.querySelector('[data-line] bdi') as HTMLElement;
    expect(bdi).toHaveAttribute('dir', 'ltr');
    expect(bdi).toHaveTextContent('C:\\Users\\Ahmad\\notes.txt');
  });

  it('keeps an English name in one isolate when only part of it is bold (#14)', () => {
    const { container } = renderMsg({ role: 'assistant', text: 'قال **Visual** Studio ممتاز' });
    const line = container.querySelector('[data-line]') as HTMLElement;
    expect(line).toHaveAttribute('dir', 'rtl');
    const bdis = [...line.querySelectorAll('bdi')];
    expect(bdis.map((b) => [b.textContent, b.getAttribute('dir')])).toEqual([['Visual Studio', 'ltr']]);
    expect(bdis[0]?.querySelector('strong')).toHaveTextContent('Visual');
    expect(line.textContent).toBe('قال Visual Studio ممتاز');
  });

  it('isolates a link and plain English that form one phrase', () => {
    const { container } = renderMsg({
      role: 'assistant',
      text: 'افتح [Visual](https://code.visualstudio.com) Studio الحين',
    });
    const bdis = [...container.querySelectorAll('[data-line] bdi')];
    expect(bdis.map((b) => b.textContent)).toEqual(['Visual Studio']);
    expect(bdis[0]?.querySelector('a')).toHaveAttribute('href', 'https://code.visualstudio.com');
  });

  it('keeps inline code as its own ltr token inside an English run', () => {
    const { container } = renderMsg({ role: 'assistant', text: 'شغل run `pnpm test` now يا شيخ' });
    const code = container.querySelector('[data-line] code') as HTMLElement;
    expect(code).toHaveAttribute('dir', 'ltr');
    expect(code).toHaveTextContent('pnpm test');
    expect(container.querySelector('[data-line]')?.textContent).toBe('شغل run pnpm test now يا شيخ');
  });

  it('keeps earlier blocks in place while streaming and marks busy', () => {
    const { container, rerender } = renderMsg({ role: 'assistant', text: 'فقرة أولى\n\nثا', streaming: true });
    const article = screen.getByRole('article');
    expect(article).toHaveAttribute('aria-busy', 'true');
    const first = container.querySelector('[data-block="0"]');
    rerender(
      <I18nProvider locale="ar">
        <Message role="assistant" text={'فقرة أولى\n\nثانية\n\n```ts\nconst a'} streaming />
      </I18nProvider>,
    );
    expect(container.querySelector('[data-block="0"]')).toBe(first);
    expect(container.querySelector('pre')).toHaveAttribute('data-open', 'true');
    rerender(
      <I18nProvider locale="ar">
        <Message role="assistant" text={'فقرة أولى\n\nثانية'} />
      </I18nProvider>,
    );
    expect(screen.getByRole('article')).toHaveAttribute('aria-busy', 'false');
    expect(container.querySelector('.msg-caret')).toBeNull();
  });
});

describe('applyTextDelta', () => {
  it('appends deltas in seq order and buffers early ones', () => {
    let s = emptyStream('run-1');
    s = applyTextDelta(s, delta(0, 'هلا '));
    s = applyTextDelta(s, delta(2, 'الله'));
    expect(s.text).toBe('هلا ');
    s = applyTextDelta(s, delta(1, 'و'));
    expect(s.text).toBe('هلا والله');
    expect(s.nextSeq).toBe(3);
  });

  it('returns the same object for duplicates and other runs', () => {
    const s = applyTextDelta(emptyStream('run-1'), delta(0, 'a'));
    expect(applyTextDelta(s, delta(0, 'a'))).toBe(s);
    expect(applyTextDelta(s, delta(1, 'b', 'run-2'))).toBe(s);
    const early = applyTextDelta(s, delta(3, 'x'));
    expect(applyTextDelta(early, delta(3, 'x'))).toBe(early);
  });
});

describe('messages.css', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/messages.css'), 'utf8');

  it('scrolls code sideways instead of the page', () => {
    expect(css).toMatch(/\.msg-code pre\s*\{[^}]*overflow-x:\s*auto/u);
  });

  it('wraps long words and lets the bubble shrink at 360px', () => {
    expect(css).toMatch(/\.msg\s*\{[^}]*overflow-wrap:\s*anywhere/u);
    expect(css).toMatch(/\.msg\s*\{[^}]*min-inline-size:\s*0/u);
  });

  it('uses tokens only, so dark and light both work', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/iu);
  });

  it('keeps the caret out of the text flow', () => {
    expect(css).toMatch(/\.msg-caret\s*\{[^}]*position:\s*absolute/u);
  });
});
