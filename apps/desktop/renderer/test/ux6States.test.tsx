import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import { ReducedMotionProvider } from '../src/sprites';
import { ThreadList } from '../src/ThreadList';
import { readSrc } from './sprites/helpers';

// UX-6: empty, loading and error states in Suhail's voice (docs/UX.md §4), both languages.

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const inLocale = (locale: Locale, ui: ReactNode) => <I18nProvider locale={locale}>{ui}</I18nProvider>;

const COPY = {
  ar: {
    empty: 'ما فيه رسائل بعد. اكتب أول رسالة تحت.',
    starters: 'أو ابدأ من هنا',
    box: 'رسالتك',
    loading: 'نجيب الرسائل…',
    loadError: 'ما قدرت أفتح هذي المحادثة.',
    retry: 'حاول مرة ثانية',
    runFailed: 'البوت وقف: انقطع الاتصال.',
    kept: 'اللي كتبه البوت قبل ما يوقف باقي فوق.',
    threadsEmpty: 'ما فيه محادثات بعد. أول رسالة تكتبها تبدأ وحدة.',
    threadsError: 'ما قدرت أجيب محادثاتك.',
  },
  en: {
    empty: 'Nothing here yet. Write the first message below.',
    starters: 'Or start from one of these',
    box: 'Your message',
    loading: 'Loading messages…',
    loadError: "I couldn't open this conversation.",
    retry: 'Try again',
    runFailed: 'The bot stopped: the connection dropped.',
    kept: 'What the bot wrote before it stopped is kept above.',
    threadsEmpty: 'No conversations yet. Your first message starts one.',
    threadsError: "I couldn't load your conversations.",
  },
} as const;

for (const locale of ['ar', 'en'] as const) {
  const c = COPY[locale];

  describe(`chat empty state (${locale})`, () => {
    it('greets with Suhail, one line in his voice and three starters', async () => {
      const bridge = createMockBridge({ reply: 'manual' });
      const { container } = render(inLocale(locale, <ChatView bridge={bridge} threadId={null} />));
      expect(screen.getByRole('heading', { level: 3, name: c.empty })).toBeInTheDocument();
      expect(container.querySelector('.chat-empty .sprite-suhail')).not.toBeNull();
      const starters = screen.getByRole('group', { name: c.starters });
      expect(within(starters).getAllByRole('button')).toHaveLength(3);
    });

    it('fills the composer from a starter without sending it', async () => {
      const bridge = createMockBridge({ reply: 'manual' });
      render(inLocale(locale, <ChatView bridge={bridge} threadId={null} />));
      const user = userEvent.setup();
      const starter = within(screen.getByRole('group', { name: c.starters })).getAllByRole('button')[1] as HTMLElement;
      await user.click(starter);
      const box = screen.getByRole('textbox', { name: c.box });
      expect(box).toHaveValue(starter.textContent);
      expect(box).toHaveFocus();
      expect(bridge.sent).toEqual([]);
    });
  });

  describe(`chat loading state (${locale})`, () => {
    it('shows stepped skeleton rows, says it is loading, and has no spinner', () => {
      const bridge = createMockBridge({ threads: SAMPLE_THREADS });
      const { container } = render(inLocale(locale, <ChatView bridge={bridge} threadId={THREAD.id} />));
      expect(screen.getByRole('status')).toHaveTextContent(c.loading);
      const skeleton = container.querySelector('.skeleton');
      expect(skeleton).toHaveAttribute('aria-hidden', 'true');
      expect(skeleton?.querySelectorAll('.skeleton-bar').length).toBeGreaterThanOrEqual(3);
      expect(container.querySelector('[class*="spinner"], [class*="spin"]')).toBeNull();
    });
  });

  describe(`chat error states (${locale})`, () => {
    it('explains a thread that would not load and retries it', async () => {
      const bridge = createMockBridge({ threads: SAMPLE_THREADS, fail: { 'thread.get': 'INTERNAL' } });
      render(inLocale(locale, <ChatView bridge={bridge} threadId={THREAD.id} />));
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(c.loadError);
      expect(alert.querySelector('.sprite-suhail')).not.toBeNull();
      expect(within(alert).getByRole('button', { name: c.retry })).toBeInTheDocument();
    });

    it('keeps the partial reply of a failed run and explains it without engine text', async () => {
      const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
      render(inLocale(locale, <ChatView bridge={bridge} threadId={THREAD.id} />));
      const user = userEvent.setup();
      const box = await screen.findByRole('textbox', { name: c.box });
      await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent(c.loading));
      await user.click(box);
      await user.keyboard('go{Enter}');
      await waitFor(() => expect(bridge.sent).toHaveLength(1));
      const emit = (event: Record<string, unknown>) =>
        act(() => (bridge as MockBridge).emit({ threadId: THREAD.id, event: { runId: 'r', ...event } }));
      emit({ type: 'text_delta', seq: 0, text: 'partial answer' });
      emit({ type: 'error', seq: 1, code: 'NETWORK', message: 'ECONNRESET socket hang up', retryable: true });
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(c.runFailed);
      expect(alert).toHaveTextContent(c.kept);
      expect(alert).not.toHaveTextContent('ECONNRESET');
      expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('partial answer');
    });
  });

  describe(`thread list states (${locale})`, () => {
    it('shows skeleton rows while loading', () => {
      const { container } = render(inLocale(locale, <ThreadList bridge={createMockBridge()} />));
      expect(container.querySelector('.skeleton')).toHaveAttribute('aria-hidden', 'true');
    });

    it('says what to do when there are no conversations', async () => {
      render(inLocale(locale, <ThreadList bridge={createMockBridge()} />));
      expect(await screen.findByText(c.threadsEmpty)).toBeInTheDocument();
    });

    it('explains a list that would not load', async () => {
      render(inLocale(locale, <ThreadList bridge={createMockBridge({ fail: { 'thread.list': 'INTERNAL' } })} />));
      expect(await screen.findByRole('alert')).toHaveTextContent(c.threadsError);
    });
  });
}

describe('skeleton motion', () => {
  it('shimmers in 4 stepped frames, never smoothly', () => {
    const css = readSrc('src/styles/states.css');
    const rule = css.match(/\.skeleton-bar\s*\{[^}]*\}/)?.[0] ?? '';
    expect(rule).toMatch(/animation:[^;]*steps\(1\)/);
    const frames = css.match(/@keyframes skeleton-step\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(frames.match(/%/g)).toHaveLength(5);
    expect(css).not.toMatch(/ease|linear|cubic-bezier/);
  });

  it('holds still under the in-app reduce motion setting', () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    const { container } = render(
      <ReducedMotionProvider reduced>
        <ChatView bridge={bridge} threadId={THREAD.id} />
      </ReducedMotionProvider>,
    );
    expect(container.querySelector('.skeleton')).toHaveAttribute('data-motion', 'still');
  });
});
