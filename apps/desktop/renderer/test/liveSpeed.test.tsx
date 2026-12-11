/** P11-F4: live writing speed while a reply streams, and the finished reply's own rate. */
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatReducer, initialChat, type ChatState, type RunEvent } from '../src/chat/chatState';
import { LIVE_SPEED_TICK_MS, LiveSpeed } from '../src/chat/LiveSpeed';
import { replyChips } from '../src/chat/replyMeta';
import { SPEED_MIN_MS, estimateTokens, formatRate, liveTokensPerSecond, tokensPerSecond } from '../src/chat/speed';
import { I18nProvider } from '../src/i18n';
import en from '../src/i18n/en.json';
import ar from '../src/i18n/ar.json';

const RUN = 'run-1';
const delta = (seq: number, text: string): RunEvent => ({ type: 'text_delta', runId: RUN, seq, text });
const usage = (seq: number, outputTokens: number): RunEvent => ({ type: 'usage', runId: RUN, seq, inputTokens: 100, outputTokens });
const end = (seq: number, status: 'completed' | 'cancelled' = 'completed'): RunEvent => ({ type: 'result', runId: RUN, seq, status });

function sending(at?: number): ChatState {
  const s = chatReducer(initialChat(null), { type: 'loaded', messages: [] });
  return chatReducer(s, { type: 'submit', localId: 'local-1', text: 'go', ...(at === undefined ? {} : { at }) });
}
const feed = (s: ChatState, at: number | undefined, ...events: RunEvent[]) =>
  chatReducer(s, { type: 'events', events, ...(at === undefined ? {} : { at }) });

describe('speed helpers', () => {
  it('estimates tokens from text: about four Latin characters, two of another script, per token', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('a'.repeat(40))).toBe(10);
    expect(estimateTokens('مرحبا')).toBe(3);
  });

  it('gives no rate for too short a time, no tokens, or a number that is not finite', () => {
    expect(tokensPerSecond(100, SPEED_MIN_MS - 1)).toBeNull();
    expect(tokensPerSecond(0, 2000)).toBeNull();
    expect(tokensPerSecond(Number.NaN, 2000)).toBeNull();
    expect(tokensPerSecond(100, 2000)).toBe(50);
    expect(liveTokensPerSecond('a'.repeat(400), null, 5000)).toBeNull();
    expect(liveTokensPerSecond('a'.repeat(400), 1000, 3000)).toBe(50);
  });

  it('formats a rate with one decimal under 10 and whole above', () => {
    expect(formatRate(7.26)).toBe('7.3');
    expect(formatRate(42.6)).toBe('43');
  });
});

describe('the finished reply carries its writing speed', () => {
  it('output tokens over the time from the first text to the end', () => {
    let s = feed(sending(0), 1000, delta(0, 'Hello'));
    s = feed(s, 2000, delta(1, ' world'), usage(2, 120));
    s = feed(s, 4000, end(3));
    expect(s.messages.at(-1)?.meta).toMatchObject({ ms: 4000, tokensPerSecond: 40 });
  });

  it('no speed when the engine reports no output tokens, the reply came in one burst, or it was cancelled', () => {
    const noUsage = feed(feed(sending(0), 1000, delta(0, 'Hi')), 3000, end(1));
    expect(noUsage.messages.at(-1)?.meta?.tokensPerSecond).toBeUndefined();
    const burst = feed(sending(0), 1000, delta(0, 'Hi'), usage(1, 50), end(2));
    expect(burst.messages.at(-1)?.meta?.tokensPerSecond).toBeUndefined();
    const cancelled = feed(feed(sending(0), 1000, delta(0, 'Hi'), usage(1, 50)), 3000, end(2, 'cancelled'));
    expect(cancelled.messages.at(-1)?.meta?.tokensPerSecond).toBeUndefined();
  });

  it('shows as a chip in both languages', () => {
    expect(replyChips({ tokensPerSecond: 42.4 }, 'en')).toEqual([{ kind: 'speed', text: '42 tok/s', label: en.chipSpeedLabel }]);
    expect(replyChips({ tokensPerSecond: 8.04 }, 'ar')[0]?.text).toBe('8.0 توكن/ث');
    expect(replyChips({ tokensPerSecond: 0 }, 'en')).toEqual([]);
  });
});

describe('<LiveSpeed>', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] }));
  afterEach(() => vi.useRealTimers());

  it('shows nothing at first, then an estimate (≈) that moves with the clock, and stops ticking when it unmounts', () => {
    const start = performance.now();
    const text = 'a'.repeat(400);
    const view = render(
      <I18nProvider locale="en">
        <LiveSpeed text={text} firstTextAt={start} />
      </I18nProvider>,
    );
    expect(view.container).toBeEmptyDOMElement();
    act(() => vi.advanceTimersByTime(LIVE_SPEED_TICK_MS * 4));
    expect(screen.getByText('≈50 tok/s')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(LIVE_SPEED_TICK_MS * 4));
    expect(screen.getByText('≈25 tok/s')).toBeInTheDocument();
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reads in Arabic and stays out of the screen reader', () => {
    const start = performance.now();
    const view = render(
      <I18nProvider locale="ar">
        <LiveSpeed text={'a'.repeat(400)} firstTextAt={start} />
      </I18nProvider>,
    );
    act(() => vi.advanceTimersByTime(LIVE_SPEED_TICK_MS * 4));
    const meter = view.container.querySelector('.live-speed');
    expect(meter).toHaveTextContent('≈50 توكن/ث');
    expect(meter).toHaveAttribute('aria-hidden', 'true');
    expect(meter).toHaveAttribute('title', ar.liveSpeedLabel);
  });
});
