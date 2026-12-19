import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { THEME_KEY } from '../src/theme';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';

describe('App shell', () => {
  it('renders the Arabic shell landmarks', () => {
    render(<App />);
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'المجرة' });
    expect(within(nav).getByRole('region', { name: 'البوتات' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: /مجرة/ })).toBeInTheDocument();
  });

  it('shows the empty state with one primary action', () => {
    render(<App />);
    const main = screen.getByRole('main');
    expect(within(main).getByText(ar.noBotsYet)).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'أضف أول بوت' })).toBeInTheDocument();
  });

  it('sets dark theme on the root by default', () => {
    render(<App />);
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    // DESIGN.md F3: the theme lives in Settings and the palette, not the title bar.
    expect(screen.queryByRole('button', { name: ar.lightMode })).toBeNull();
  });

  it('switches to light theme from the palette and remembers it, then back from the keyboard', async () => {
    const user = userEvent.setup();
    render(<App />);
    const run = async (label: string) => {
      await user.click(screen.getByRole('button', { name: new RegExp(ar.paletteOpen) }));
      await user.keyboard(label);
      await user.keyboard('{Enter}');
    };
    await run(ar.cmdThemeLight);
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(localStorage.getItem(THEME_KEY)).toBe('light');
    await run(ar.cmdThemeDark);
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  });

  it('starts in the saved theme', () => {
    localStorage.setItem(THEME_KEY, 'light');
    render(<App />);
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
  });

  it("shows today's cost in the header as one quiet chip, in the interface font", () => {
    render(<App />);
    const kpi = within(screen.getByRole('banner')).getByRole('group', { name: 'اليوم' });
    expect(within(kpi).getByText('$0.00')).toHaveClass('kpi-cost');
    expect(kpi.querySelector('.num-display')).toBeNull();
  });

  it('shows the thread list in the galaxy rail, read through the bridge', async () => {
    render(<App bridge={createMockBridge({ threads: SAMPLE_THREADS })} />);
    const region = screen.getByRole('region', { name: 'المحادثات' });
    expect(region.closest('nav.rail')).not.toBeNull();
    const list = await within(region).findByRole('list', { name: 'المحادثات' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(SAMPLE_THREADS.length);
  });

  it('runs without the app bridge (plain Vite page)', () => {
    render(<App />);
    expect(screen.getByText(ar.threadsUnavailable)).toBeInTheDocument();
  });
});

describe('Add first bot without the app bridge (bots live in main)', () => {
  it('is marked unavailable and says where bots are added, instead of doing nothing silently', () => {
    render(<App />);
    const btn = screen.getByRole('button', { name: 'أضف أول بوت' });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAccessibleDescription(ar.botsNeedApp);
    expect(screen.getByText(ar.botsNeedApp)).toBeVisible();
  });
});

describe('App chat (P1-F1b)', () => {
  it('opens a new chat in the main area when the app bridge is there', () => {
    render(<App bridge={createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' })} />);
    const main = screen.getByRole('main');
    // P2-F1: a new chat with nothing sent is the galaxy home, the composer under it.
    expect(within(main).getByRole('heading', { level: 2 })).toHaveTextContent(ar.galaxyHomeTitle);
    expect(within(main).getByRole('list', { name: ar.galaxySkyLabel })).toBeInTheDocument();
    expect(within(main).getByRole('textbox', { name: 'رسالتك' })).toBeInTheDocument();
  });

  it('opens a thread picked in the sidebar and goes back to a new chat', async () => {
    const user = userEvent.setup();
    render(<App bridge={createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' })} />);
    const pick = await screen.findByRole('button', { name: /Fix CI on Windows runner/ });
    await user.click(pick);
    expect(pick).toHaveAttribute('aria-current', 'true');
    const main = screen.getByRole('main');
    expect(within(main).getByRole('heading', { level: 2 })).toHaveTextContent('Fix CI on Windows runner');
    await user.click(within(main).getByRole('button', { name: ar.chatMore }));
    await user.click(within(main).getByText(ar.chatNew));
    expect(within(main).getByRole('heading', { level: 2 })).toHaveTextContent(ar.galaxyHomeTitle);
    expect(screen.getByRole('button', { name: /Fix CI on Windows runner/ })).not.toHaveAttribute('aria-current');
  });

  it('adds the thread its first prompt creates to the sidebar, marked as open', async () => {
    const user = userEvent.setup();
    render(<App bridge={createMockBridge({ reply: 'manual' })} />);
    await user.click(screen.getByRole('textbox', { name: 'رسالتك' }));
    await user.keyboard('خطة الأسبوع{Enter}');
    const row = await screen.findByRole('button', { name: /خطة الأسبوع/ });
    expect(row).toHaveAttribute('aria-current', 'true');
  });
});
