/**
 * P11-B9: Majarra's own browser in the chat. The panel shows only while a page is open, reports
 * where the page should be drawn, and passes control to and from the person; it never sends an
 * address or input for the page.
 */
import { Profiler } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readBrowserView, toPlace } from '../src/browser/api';
import { BROWSER_POLL_MS, BrowserPanel } from '../src/browser/BrowserPanel';
import type { BrowserView, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';
import { createMockBridge } from '../src/mockBridge';

/** The mock is frozen, so record its calls through a copy. */
function recording(bridge: MajarraBridge) {
  const calls: [string, unknown][] = [];
  const wrapped: MajarraBridge = {
    ...bridge,
    invoke: ((channel: string, payload: unknown) => {
      calls.push([channel, payload]);
      return (bridge.invoke as (c: string, p: unknown) => Promise<unknown>)(channel, payload);
    }) as MajarraBridge['invoke'],
  };
  return { wrapped, calls };
}

const OPEN: BrowserView = { open: true, url: 'https://shop.example.com/cart', control: 'bot', step: null };

function show(browser?: BrowserView, locale: Locale = 'en') {
  const bridge = createMockBridge(browser ? { browser } : {});
  const view = render(
    <I18nProvider locale={locale}>
      <BrowserPanel bridge={bridge} />
    </I18nProvider>,
  );
  return { bridge, ...view };
}

const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('readBrowserView', () => {
  it('takes only the exact shape main sends', () => {
    expect(readBrowserView(OPEN)).toEqual(OPEN);
    expect(readBrowserView({ ...OPEN, control: 'person', step: 'Sign in' })).toMatchObject({ step: 'Sign in' });
    expect(readBrowserView({ ...OPEN, extra: 1 })).toBeNull();
    expect(readBrowserView({ ...OPEN, control: 'admin' })).toBeNull();
    expect(readBrowserView({ ...OPEN, url: 'x'.repeat(3000) })).toBeNull();
    expect(readBrowserView({ ...OPEN, step: 5 })).toBeNull();
    expect(readBrowserView(null)).toBeNull();
  });
});

describe('toPlace', () => {
  it('rounds and clamps to whole pixels main takes', () => {
    expect(toPlace({ left: 10.4, top: -3, width: 800.6, height: 1e9 }, true)).toEqual({ visible: true, x: 10, y: 0, width: 801, height: 10_000 });
    expect(toPlace({ left: Number.NaN, top: 0, width: 0, height: 0 }, false)).toEqual({ visible: false, x: 0, y: 0, width: 0, height: 0 });
  });
});

describe('BrowserPanel', () => {
  it('shows nothing while no page is open', async () => {
    const { container } = show();
    await settle();
    expect(container.innerHTML).toBe('');
  });

  it('shows the page address and that a bot has it, and places the view', async () => {
    const { bridge } = show(OPEN);
    await settle();
    expect(screen.getByRole('region', { name: en.browserTitle })).toBeTruthy();
    expect(screen.getByText('https://shop.example.com/cart')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain(en.browserBotHas);
    expect(bridge.browserPlace()).toMatchObject({ visible: true });
  });

  it('take control, then hand back', async () => {
    const { bridge } = show(OPEN);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: en.browserTakeControl }));
    await settle();
    expect(bridge.browserState().control).toBe('person');
    expect(screen.getByRole('status').textContent).toContain(en.browserPersonHas);
    fireEvent.click(screen.getByRole('button', { name: en.browserHandBack }));
    await settle();
    expect(bridge.browserState().control).toBe('bot');
    expect(screen.getByRole('button', { name: en.browserTakeControl })).toBeTruthy();
  });

  it('close hides the panel and the view', async () => {
    const { bridge, container } = show(OPEN);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: en.browserClose }));
    await settle();
    expect(bridge.browserState().open).toBe(false);
    expect(container.innerHTML).toBe('');
    expect(bridge.browserPlace()).toMatchObject({ visible: false });
  });

  it('keeps reading the browser while shown, so a page the bot opens later appears', async () => {
    const { wrapped, calls } = recording(createMockBridge());
    render(
      <I18nProvider locale="en">
        <BrowserPanel bridge={wrapped} />
      </I18nProvider>,
    );
    await settle();
    const reads = () => calls.filter(([c]) => c === 'browser.get').length;
    const first = reads();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BROWSER_POLL_MS * 2);
    });
    expect(reads()).toBe(first + 2);
  });

  it('does not redraw when a read brings the same state (the chat around it stays still)', async () => {
    const { wrapped } = recording(createMockBridge({ browser: OPEN }));
    let commits = 0;
    render(
      <Profiler id="panel" onRender={() => commits++}>
        <I18nProvider locale="en">
          <BrowserPanel bridge={wrapped} />
        </I18nProvider>
      </Profiler>,
    );
    await settle();
    // The first read and the first poll may still be landing; after that nothing changes.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BROWSER_POLL_MS);
    });
    expect(screen.getByText(OPEN.url)).toBeInTheDocument();
    const before = commits;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BROWSER_POLL_MS * 3);
    });
    expect(commits).toBe(before);
  });

  it('shows the step the person was asked to do, in Arabic too', async () => {
    show({ ...OPEN, control: 'person', step: 'Enter the card on the page' }, 'ar');
    await settle();
    const status = screen.getByRole('status').textContent ?? '';
    expect(status).toContain(ar.browserPersonHas);
    expect(status).toContain('Enter the card on the page');
    expect(screen.getByRole('button', { name: ar.browserHandBack })).toBeTruthy();
  });

  it('every browser call it makes carries no address or input', async () => {
    const { wrapped, calls } = recording(createMockBridge({ browser: OPEN }));
    render(
      <I18nProvider locale="en">
        <BrowserPanel bridge={wrapped} />
      </I18nProvider>,
    );
    await settle();
    fireEvent.click(screen.getByRole('button', { name: en.browserTakeControl }));
    await settle();
    expect(calls.length).toBeGreaterThan(2);
    for (const [channel, payload] of calls) {
      if (channel === 'browser.place') expect(Object.keys(payload as object).sort()).toEqual(['height', 'visible', 'width', 'x', 'y']);
      else expect(payload).toEqual({});
    }
  });
});
