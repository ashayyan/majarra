import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

describe('App shell', () => {
  it('renders the shell landmarks', () => {
    render(<App />);
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: en.galaxyNav });
    expect(within(nav).getByRole('region', { name: en.botsNav })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: en.wordmark })).toBeInTheDocument();
  });

  it('ignores a light theme saved by an older version', () => {
    localStorage.setItem('majarra.theme', 'light');
    render(<App />);
    expect(document.documentElement).not.toHaveAttribute('data-theme');
    expect(readFileSync(join(process.cwd(), 'src/styles/tokens.css'), 'utf8')).not.toMatch(/data-theme|prefers-color-scheme/);
    localStorage.removeItem('majarra.theme');
  });

  it('keeps bots and chats the person named in Arabic in the sidebar and the palette', async () => {
    const user = userEvent.setup();
    const threads = SAMPLE_THREADS.slice(0, 1).map((thread) => ({ ...thread, title: 'أوقف الحملة' }));
    const bots = SAMPLE_BOTS.slice(0, 1).map((bot) => ({ ...bot, name: 'الباحث' }));
    render(<App bridge={createMockBridge({ threads, bots })} />);
    const nav = screen.getByRole('navigation', { name: en.galaxyNav });
    expect(await within(nav).findByRole('button', { name: /أوقف الحملة/ })).toBeInTheDocument();
    expect((await within(nav).findAllByRole('button', { name: /الباحث/ })).length).toBeGreaterThan(0);
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByRole('combobox'), 'اوقف الحمله');
    expect(screen.getByRole('option', { name: /أوقف الحملة/ })).toBeInTheDocument();
  });

  it('shows the empty state with one primary action', () => {
    render(<App />);
    const main = screen.getByRole('main');
    expect(within(main).getByText(en.noBotsYet)).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: en.addFirstBot })).toBeInTheDocument();
  });

  it("shows today's cost in the header as one quiet chip, in the interface font", () => {
    render(<App />);
    const kpi = within(screen.getByRole('banner')).getByRole('group', { name: en.kpiToday });
    expect(within(kpi).getByText('$0.00')).toHaveClass('kpi-cost');
    expect(kpi.querySelector('.num-pixel')).toBeNull();
  });

  it('shows the thread list in the galaxy rail, read through the bridge', async () => {
    render(<App bridge={createMockBridge({ threads: SAMPLE_THREADS })} />);
    const region = screen.getByRole('region', { name: en.threadsNav });
    expect(region.closest('nav.rail')).not.toBeNull();
    const list = await within(region).findByRole('list', { name: en.threadsNav });
    expect(within(list).getAllByRole('listitem')).toHaveLength(SAMPLE_THREADS.length);
  });

  it('runs without the app bridge (plain Vite page)', () => {
    render(<App />);
    expect(screen.getByText(en.threadsUnavailable)).toBeInTheDocument();
  });
});

describe('Add first bot without the app bridge (bots live in main)', () => {
  it('is marked unavailable and says where bots are added, instead of doing nothing silently', () => {
    render(<App />);
    const btn = screen.getByRole('button', { name: en.addFirstBot });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAccessibleDescription(en.botsNeedApp);
    expect(screen.getByText(en.botsNeedApp)).toBeVisible();
  });
});

describe('App chat (P1-F1b)', () => {
  it('opens a new chat in the main area when the app bridge is there', () => {
    render(<App bridge={createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' })} />);
    const main = screen.getByRole('main');
    // P2-F1: a new chat with nothing sent is the galaxy home, the composer under it.
    expect(within(main).getByRole('heading', { level: 2 })).toHaveTextContent(en.galaxyHomeTitle);
    expect(within(main).getByRole('list', { name: en.galaxySkyLabel })).toBeInTheDocument();
    expect(within(main).getByRole('textbox', { name: en.chatPromptLabel })).toBeInTheDocument();
  });

  it('opens a thread picked in the sidebar and goes back to a new chat', async () => {
    const user = userEvent.setup();
    render(<App bridge={createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' })} />);
    const pick = await screen.findByRole('button', { name: /Fix CI on Windows runner/ });
    await user.click(pick);
    expect(pick).toHaveAttribute('aria-current', 'true');
    const main = screen.getByRole('main');
    expect(within(main).getByRole('heading', { level: 2 })).toHaveTextContent('Fix CI on Windows runner');
    await user.click(within(main).getByRole('button', { name: en.chatMore }));
    await user.click(within(main).getByText(en.chatNew));
    expect(within(main).getByRole('heading', { level: 2 })).toHaveTextContent(en.galaxyHomeTitle);
    expect(screen.getByRole('button', { name: /Fix CI on Windows runner/ })).not.toHaveAttribute('aria-current');
  });

  it('adds the thread its first prompt creates to the sidebar, marked as open', async () => {
    const user = userEvent.setup();
    render(<App bridge={createMockBridge({ reply: 'manual' })} />);
    await user.click(screen.getByRole('textbox', { name: en.chatPromptLabel }));
    await user.keyboard('Weekly plan{Enter}');
    const row = await screen.findByRole('button', { name: /Weekly plan/ });
    expect(row).toHaveAttribute('aria-current', 'true');
  });
});
