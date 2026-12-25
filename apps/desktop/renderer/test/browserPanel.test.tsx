/**
 * P11-B9: a bot's own browser in its chat. The panel shows only while a page is open, reports
 * where the page should be drawn, shows who drives and the tabs, and passes control to and from
 * the person. Only while the person holds control does it send an address or a tab step, and main
 * judges it.
 */
import { Profiler } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readBrowserView, toPlace } from '../src/browser/api';
import { BROWSER_POLL_MS, BrowserPanel } from '../src/browser/BrowserPanel';
import type { BrowserView, MajarraBridge } from '../src/bridge';
import en from '../src/i18n/en.json';
import { createMockBridge } from '../src/mockBridge';
import { WorkPanel } from '../src/shell/WorkPanel';
import { createWorkPanelStore, WorkPanelContext } from '../src/shell/workPanelStore';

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

const BOT = '0b5f3a52-6f0e-4b5c-9a7e-1c2d3e4f5a6b';
const OPEN: BrowserView = {
  open: true,
  url: 'https://shop.example.com/cart',
  control: 'bot',
  step: null,
  botId: BOT,
  title: 'Your cart',
  tabs: [{ id: 1, url: 'https://shop.example.com/cart', title: 'Your cart', active: true }],
  canGoBack: false,
  canGoForward: false,
};

function show(browser?: BrowserView, botId: string | null = BOT) {
  const bridge = createMockBridge(browser ? { browser } : {});
  const view = render(
    <BrowserPanel bridge={bridge} botId={botId} />,
  );
  return { bridge, ...view };
}

const tabList = () => screen.getByRole('list', { name: en.botBrowserTabs });
const pages = () => within(tabList()).getAllByRole('listitem');
const closeNamed = (name: string) => en.botBrowserCloseNamed.replace('{name}', name);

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
    expect(readBrowserView({ ...OPEN, botId: 'not-a-bot' })).toBeNull();
    expect(readBrowserView({ ...OPEN, tabs: Array.from({ length: 9 }, (_, i) => ({ id: i + 1, url: '', title: '', active: false })) })).toBeNull();
    expect(readBrowserView({ ...OPEN, tabs: [{ id: 1, url: '', title: '', active: true, extra: 1 }] })).toBeNull();
    expect(readBrowserView({ ...OPEN, botId: null })).toMatchObject({ botId: null });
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

  it('shows the page address, its tabs and that the bot drives, and places the view', async () => {
    const { bridge } = show(OPEN);
    await settle();
    expect(screen.getByRole('region', { name: en.browserTitle })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: en.botBrowserAddress })).toHaveValue('https://shop.example.com/cart');
    expect(screen.getByRole('textbox', { name: en.botBrowserAddress })).toHaveAttribute('readonly');
    expect(pages()[0]).toHaveTextContent('Your cart');
    expect(pages()[0]).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText(en.botBrowserDriving)).toBeTruthy();
    expect(screen.getByText(en.botBrowserOwn)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain(en.browserBotHas);
    // While the bot drives, the person's bar does nothing.
    expect(screen.getByRole('button', { name: en.botBrowserBack })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Your cart' })).toBeNull();
    // With nothing to press in it, the strip itself takes the keyboard, so every tab can be scrolled to.
    expect(screen.getByRole('list', { name: en.botBrowserTabs })).toHaveAttribute('tabindex', '0');
    expect(screen.queryByRole('button', { name: en.botBrowserPaste })).toBeNull();
    expect(bridge.browserPlace()).toMatchObject({ visible: true });
  });

  it('take control, then hand back', async () => {
    const { bridge } = show(OPEN);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: en.browserTakeControl }));
    await settle();
    expect(bridge.browserState().control).toBe('person');
    expect(screen.getByRole('status').textContent).toContain(en.browserPersonHas);
    expect(screen.getByText(en.botBrowserYouHave)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.browserHandBack }));
    await settle();
    expect(bridge.browserState().control).toBe('bot');
    expect(screen.getByRole('button', { name: en.browserTakeControl })).toBeTruthy();
  });

  it('its page is drawn only while its tab is on screen, and the browser stays open meanwhile', async () => {
    const bridge = createMockBridge({ browser: OPEN });
    const store = createWorkPanelStore();
    render(
      <WorkPanelContext value={{ store, chat: 'c1', covered: false }}>
        <BrowserPanel bridge={bridge} botId={BOT} />
        <WorkPanel layout="wide" />
      </WorkPanelContext>,
    );
    await settle();
    expect(bridge.browserPlace()?.visible ?? false).toBe(false);
    act(() => store.show('c1', 'browser'));
    await settle();
    expect(bridge.browserPlace()).toMatchObject({ visible: true });
    act(() => store.close('c1'));
    await settle();
    expect(bridge.browserState().open).toBe(true);
    expect(bridge.browserPlace()).toMatchObject({ visible: false });
  });

  it('clears the browser only after the person says yes', async () => {
    const { bridge, container } = show(OPEN);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: en.botBrowserClear }));
    fireEvent.click(screen.getByRole('button', { name: en.botBrowserClearNo }));
    expect(bridge.browserState().open).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: en.botBrowserClear }));
    fireEvent.click(screen.getByRole('button', { name: en.botBrowserClearYes }));
    await settle();
    expect(bridge.browserState().open).toBe(false);
    expect(container.innerHTML).toBe('');
    expect(bridge.browserPlace()).toMatchObject({ visible: false });
  });

  it('asks before clearing with the focus on the way out, and gives it back', async () => {
    show(OPEN);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: en.botBrowserClear }));
    expect(screen.getByRole('button', { name: en.botBrowserClearNo })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: en.botBrowserClearNo }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(screen.getByRole('button', { name: en.botBrowserClear })).toHaveFocus();
  });

  it('draws its buttons as line icons with names, and the way back is the one filled button', async () => {
    const { container } = show({ ...OPEN, control: 'person' });
    await settle();
    expect(container.textContent).not.toMatch(/[←→↻×+·]/);
    for (const name of [en.botBrowserBack, en.botBrowserForward, en.botBrowserReload, en.botBrowserNewTab, closeNamed('Your cart')]) {
      expect(screen.getByRole('button', { name }).querySelector('svg')).not.toBeNull();
    }
    expect([...container.querySelectorAll('.btn-primary')].map((b) => b.textContent)).toEqual([en.browserHandBack]);
    // Nothing to open until the address is changed.
    expect(screen.queryByRole('button', { name: en.botBrowserGo })).toBeNull();
  });

  it('in the person\'s control: opens an address, opens, switches and closes tabs, and pastes', async () => {
    const { wrapped, calls } = recording(createMockBridge({ browser: { ...OPEN, control: 'person', step: 'Sign in' } }));
    render(
      <BrowserPanel bridge={wrapped} botId={BOT} />,
    );
    await settle();
    const address = screen.getByRole('textbox', { name: en.botBrowserAddress });
    expect(address).not.toHaveAttribute('readonly');
    fireEvent.focus(address);
    fireEvent.change(address, { target: { value: 'http://plain.example/' } });
    fireEvent.click(screen.getByRole('button', { name: en.botBrowserGo }));
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(en.botBrowserBadAddress);
    fireEvent.change(address, { target: { value: 'https://shop.example.com/login' } });
    fireEvent.click(screen.getByRole('button', { name: en.botBrowserGo }));
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: en.botBrowserNewTab }));
    await settle();
    expect(pages()).toHaveLength(2);
    expect(screen.getByRole('button', { name: en.botBrowserEmptyTab })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: 'Your cart' }));
    await settle();
    expect(screen.getByRole('button', { name: 'Your cart' })).toHaveAttribute('aria-current', 'page');
    // Each close button says which tab it closes, and the new tab button is outside the list.
    expect(within(tabList()).queryByRole('button', { name: en.botBrowserNewTab })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: closeNamed(en.botBrowserEmptyTab) }));
    await settle();
    expect(pages()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: en.botBrowserPaste }));
    await settle();
    const acts = calls.filter(([c]) => c === 'browser.act').map(([, p]) => p);
    expect(acts).toEqual([
      { botId: BOT, action: 'go', url: 'http://plain.example/' },
      { botId: BOT, action: 'go', url: 'https://shop.example.com/login' },
      { botId: BOT, action: 'newTab' },
      { botId: BOT, action: 'switchTab', tabId: 1 },
      { botId: BOT, action: 'closeTab', tabId: 2 },
      { botId: BOT, action: 'paste' },
    ]);
  });

  it('says when the tabs are full', async () => {
    const tabs = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, url: `https://s${i}.example/`, title: `Site ${i}`, active: i === 0 }));
    show({ ...OPEN, control: 'person', tabs });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: en.botBrowserNewTab }));
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(en.botBrowserTabLimit);
    expect(pages()).toHaveLength(8);
    expect(tabList()).not.toHaveAttribute('tabindex');
  });

  it('shows the shared browser for a chat with no bot, and names no bot in its calls', async () => {
    const { wrapped, calls } = recording(createMockBridge({ browser: { ...OPEN, botId: null } }));
    render(
      <BrowserPanel bridge={wrapped} />,
    );
    await settle();
    expect(screen.getByText(en.botBrowserShared)).toBeTruthy();
    for (const [channel, payload] of calls) if (channel === 'browser.get') expect(payload).toEqual({});
  });

  it('keeps reading the browser while shown, so a page the bot opens later appears', async () => {
    const { wrapped, calls } = recording(createMockBridge());
    render(
      <BrowserPanel bridge={wrapped} />,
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
        <BrowserPanel bridge={wrapped} />
      </Profiler>,
    );
    await settle();
    // The first read and the first poll may still be landing; after that nothing changes.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BROWSER_POLL_MS);
    });
    expect(screen.getByRole('textbox', { name: en.botBrowserAddress })).toHaveValue(OPEN.url);
    const before = commits;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BROWSER_POLL_MS * 3);
    });
    expect(commits).toBe(before);
  });

  it('shows the step the person was asked to do', async () => {
    show({ ...OPEN, control: 'person', step: 'Enter the card on the page' });
    await settle();
    const status = screen.getByRole('status').textContent ?? '';
    expect(status).toContain(en.browserPersonHas);
    expect(status).toContain('Enter the card on the page');
    expect(screen.getByRole('button', { name: en.browserHandBack })).toBeTruthy();
  });

  it('while the bot drives, every call names only the bot: no address or input', async () => {
    const { wrapped, calls } = recording(createMockBridge({ browser: OPEN }));
    render(
      <BrowserPanel bridge={wrapped} botId={BOT} />,
    );
    await settle();
    fireEvent.click(screen.getByRole('button', { name: en.browserTakeControl }));
    await settle();
    expect(calls.length).toBeGreaterThan(2);
    for (const [channel, payload] of calls) {
      if (channel === 'browser.place') expect(Object.keys(payload as object).sort()).toEqual(['botId', 'height', 'visible', 'width', 'x', 'y']);
      else expect(payload).toEqual({ botId: BOT });
    }
  });
});
