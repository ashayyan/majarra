import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Message } from '../src/messages/Message';
import { applyTextDelta, emptyStream, type TextDeltaEvent } from '../src/messages/stream';
import en from '../src/i18n/en.json';

const renderMsg = (props: Parameters<typeof Message>[0]) =>
  render(
    <Message {...props} />,
  );

const delta = (seq: number, text: string, runId = 'run-1'): TextDeltaEvent => ({
  type: 'text_delta',
  runId,
  seq,
  text,
});

describe('Message', () => {
  it('names the bot reply and the user message', () => {
    renderMsg({ role: 'assistant', text: 'Hello' });
    expect(screen.getByRole('article', { name: en.msgFromBot })).toBeInTheDocument();
    renderMsg({ role: 'user', text: 'Hello' });
    expect(screen.getByRole('article', { name: en.msgFromYou })).toBeInTheDocument();
  });

  it('copies a block of code as it was written, and says so', async () => {
    const user = userEvent.setup();
    renderMsg({ role: 'assistant', text: '```ts\nconst a = 1;\n\nrun(a); // now\n```' });
    await user.click(screen.getByRole('button', { name: en.chatCopyCode }));
    expect(await screen.findByText(en.chatCopied)).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe('const a = 1;\n\nrun(a); // now');
  });

  it('colours the words of code', () => {
    const { container } = renderMsg({ role: 'assistant', text: '```ts\nconst a = 1; // now\n```' });
    expect(container.querySelector("[data-code='keyword']")).toHaveTextContent('const');
    expect(container.querySelector('pre')).toHaveTextContent('const a = 1; // now');
  });

  it('renders fenced code with its language', () => {
    const { container } = renderMsg({ role: 'assistant', text: 'Run:\n```bash\npnpm install\n```' });
    const pre = container.querySelector('pre') as HTMLElement;
    expect(pre).toHaveTextContent('pnpm install');
    expect(pre.parentElement).toHaveTextContent('bash');
  });

  it('renders inline code ltr, bold, and safe links only', () => {
    const { container } = renderMsg({
      role: 'assistant',
      text: 'Run `pnpm test` and **read** [the guide](https://majarra.app/docs) [danger](javascript:alert(1))',
    });
    expect(container.querySelector('p code')).toHaveAttribute('dir', 'ltr');
    expect(container.querySelector('strong')).toHaveTextContent('read');
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://majarra.app/docs');
    expect(links[0]).toHaveAttribute('rel', 'noreferrer noopener');
  });

  it('keeps earlier blocks in place while streaming and marks busy', () => {
    const { container, rerender } = renderMsg({ role: 'assistant', text: 'First paragraph\n\nSec', streaming: true });
    const article = screen.getByRole('article');
    expect(article).toHaveAttribute('aria-busy', 'true');
    const first = container.querySelector('[data-block="0"]');
    rerender(
      <Message role="assistant" text={'First paragraph\n\nSecond\n\n```ts\nconst a'} streaming />,
    );
    expect(container.querySelector('[data-block="0"]')).toBe(first);
    expect(container.querySelector('pre')).toHaveAttribute('data-open', 'true');
    rerender(
      <Message role="assistant" text={'First paragraph\n\nSecond'} />,
    );
    expect(screen.getByRole('article')).toHaveAttribute('aria-busy', 'false');
    expect(container.querySelector('.msg-caret')).toBeNull();
  });
});

describe('applyTextDelta', () => {
  it('appends deltas in seq order and buffers early ones', () => {
    let s = emptyStream('run-1');
    s = applyTextDelta(s, delta(0, 'Good '));
    s = applyTextDelta(s, delta(2, 'ning'));
    expect(s.text).toBe('Good ');
    s = applyTextDelta(s, delta(1, 'mor'));
    expect(s.text).toBe('Good morning');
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

  it('uses tokens only', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/iu);
  });

  it('keeps the caret out of the text flow', () => {
    expect(css).toMatch(/\.msg-caret\s*\{[^}]*position:\s*absolute/u);
  });
});
