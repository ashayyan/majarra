import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { App } from '../src/App';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { one } from './sprites/helpers';
import ar from '../src/i18n/ar.json';

// Rail order: newest first (thread.list sorts by updatedAt).
const RAIL = ['مراجعة تصميم Suhail', 'خطة إطلاق النسخة الأولى', 'Fix CI on Windows runner'] as const;

function Shell(props: {
  onStopAll?: () => void;
  onCancelRun?: (threadId: string | null) => void;
  start?: Locale;
  bridge?: boolean;
}) {
  const [locale, setLocale] = useState<Locale>(props.start ?? 'ar');
  const [bridge] = useState(() => (props.bridge === false ? null : createMockBridge({ threads: SAMPLE_THREADS })));
  return (
    <I18nProvider locale={locale} onLocaleChange={setLocale}>
      <App
        bridge={bridge}
        {...(props.onStopAll ? { onStopAll: props.onStopAll } : {})}
        {...(props.onCancelRun ? { onCancelRun: props.onCancelRun } : {})}
      />
    </I18nProvider>
  );
}

async function renderShell(props: Parameters<typeof Shell>[0] = {}) {
  const user = userEvent.setup();
  render(<Shell {...props} />);
  if (props.bridge !== false) {
    await screen.findByRole('button', { name: new RegExp(RAIL[0]) });
    // P2-F2: the rail's bots come from bot.list; the palette offers them once they are there.
    await within(screen.getByRole('navigation')).findByRole('button', { name: /^General/ });
  }
  return user;
}

const chatTitle = () => screen.getByRole('main').querySelector('.chat-title');
const ctrlK = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'k', code: 'KeyK', ctrlKey: true });

describe('UX-5 header button', () => {
  it('is enabled, opens the palette, names its shortcut, and gets focus back on close', async () => {
    const user = await renderShell();
    // The chat header also reads as a banner in jsdom: take the app header by its class.
    const button = within(one<HTMLElement>(document, 'header.topbar')).getByRole('button', { name: /الأوامر/ });
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+K');
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(button);
    expect(screen.getByRole('dialog', { name: 'الأوامر' })).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
  });
});

describe('UX-5 keymap wired into the shell', () => {
  it('Ctrl+K opens the palette from anywhere, even from the composer', async () => {
    await renderShell();
    const box = screen.getByRole('textbox', { name: 'رسالتك' });
    box.focus();
    ctrlK();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByRole('combobox')).toHaveFocus();
  });

  it('Ctrl+K on the Arabic layout (key ن) opens it too', async () => {
    await renderShell();
    fireEvent.keyDown(document.body, { key: 'ن', code: 'KeyK', ctrlKey: true });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('Ctrl+2 opens the second thread in the rail and puts the cursor in the composer', async () => {
    await renderShell();
    fireEvent.keyDown(document.body, { key: '2', code: 'Digit2', ctrlKey: true });
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[1]));
    expect(screen.getByRole('button', { name: new RegExp(RAIL[1]) })).toHaveAttribute('aria-current', 'true');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'رسالتك' })).toHaveFocus());
  });

  it('Ctrl+9 past the end of the list does nothing', async () => {
    await renderShell();
    fireEvent.keyDown(document.body, { key: '9', code: 'Digit9', ctrlKey: true });
    // P2-F1: no thread open is the galaxy home.
    expect(chatTitle()).toHaveTextContent(ar.galaxyHomeTitle);
  });

  it('Ctrl+N starts a new chat', async () => {
    const user = await renderShell();
    await user.click(screen.getByRole('button', { name: new RegExp(RAIL[2]) }));
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[2]));
    fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN', ctrlKey: true });
    await waitFor(() => expect(chatTitle()).toHaveTextContent(ar.galaxyHomeTitle));
  });

  it('Ctrl+Shift+. stops all bots, also while the palette is open', async () => {
    const onStopAll = vi.fn();
    await renderShell({ onStopAll });
    fireEvent.keyDown(document.body, { key: '>', code: 'Period', ctrlKey: true, shiftKey: true });
    expect(onStopAll).toHaveBeenCalledTimes(1);
    ctrlK();
    fireEvent.keyDown(within(screen.getByRole('dialog')).getByRole('combobox'), { key: '>', code: 'Period', ctrlKey: true, shiftKey: true });
    expect(onStopAll).toHaveBeenCalledTimes(2);
  });

  it('Esc in the composer cancels the running turn of the open thread', async () => {
    const onCancelRun = vi.fn();
    const user = await renderShell({ onCancelRun });
    await user.click(screen.getByRole('button', { name: new RegExp(RAIL[0]) }));
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[0]));
    const box = screen.getByRole('textbox', { name: 'رسالتك' });
    box.focus();
    await user.keyboard('{Escape}');
    expect(onCancelRun).toHaveBeenCalledTimes(1);
    expect(onCancelRun).toHaveBeenCalledWith(SAMPLE_THREADS[2]?.id);
  });

  it('Esc outside the thread, or closing the palette, does not cancel', async () => {
    const onCancelRun = vi.fn();
    const user = await renderShell({ onCancelRun });
    screen.getByRole('button', { name: 'أوقف كل البوتات' }).focus();
    await user.keyboard('{Escape}');
    screen.getByRole('textbox', { name: 'رسالتك' }).focus();
    ctrlK();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'رسالتك' })).toHaveFocus();
    expect(onCancelRun).not.toHaveBeenCalled();
  });

  it('typing plain keys in the composer is never taken over', async () => {
    const onCancelRun = vi.fn();
    const user = await renderShell({ onCancelRun });
    const box = screen.getByRole('textbox', { name: 'رسالتك' });
    await user.type(box, 'k1.n');
    expect(box).toHaveValue('k1.n');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('UX-5 palette commands in the shell', () => {
  async function run(user: ReturnType<typeof userEvent.setup>, query: string) {
    ctrlK();
    await user.type(within(screen.getByRole('dialog')).getByRole('combobox'), query);
    await user.keyboard('{Enter}');
  }

  it('lists the commands with shortcuts, recent threads in rail order', async () => {
    await renderShell({ start: 'en' });
    ctrlK();
    const labels = (group: string) =>
      within(screen.getByRole('group', { name: group }))
        .getAllByRole('option')
        .map((o) => o.querySelector('.palette-label')?.textContent);
    expect(labels('New')).toEqual(['New chat', 'New pipeline', 'Model team', 'New bot', 'New room', 'New routine']);
    expect(labels('Go to')).toEqual([
      'Go to the message box',
      'Galaxy',
      'Memory: what Majarra remembers',
      'Open usage',
      'Open the logbook',
      'Open connected apps',
      'Open settings',
      'Review documents',
      'Open skills',
      'Meetings',
      'Trophies and season',
    ]);
    const actions = within(screen.getByRole('group', { name: 'Actions' })).getAllByRole('option');
    expect(actions.map((o) => o.querySelector('.palette-label')?.textContent)).toEqual([
      'Switch to light mode',
      'Switch language to العربية',
      'Keyboard shortcuts',
      'Show the welcome again',
      'Stop all bots',
    ]);
    const threads = within(screen.getByRole('group', { name: 'Conversations' })).getAllByRole('option');
    expect(threads.map((o) => o.querySelector('bdi')?.textContent)).toEqual(RAIL);
    expect(threads.map((o) => o.getAttribute('aria-keyshortcuts'))).toEqual(['Control+1', 'Control+2', 'Control+3']);
  });

  it('jumps to a thread found by an Arabic query', async () => {
    const user = await renderShell();
    await run(user, 'خطه اطلاق');
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[1]));
  });

  it('switches the language both ways', async () => {
    const user = await renderShell();
    await run(user, 'english');
    expect(document.documentElement).toHaveAttribute('lang', 'en');
    await run(user, 'عربي');
    expect(document.documentElement).toHaveAttribute('lang', 'ar');
  });

  it('toggles the theme and gives focus back to where it was', async () => {
    const user = await renderShell({ start: 'en' });
    const button = screen.getByRole('button', { name: /Commands/ });
    await user.click(button);
    await user.type(within(screen.getByRole('dialog')).getByRole('combobox'), 'light');
    await user.keyboard('{Enter}');
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(button).toHaveFocus();
  });

  it('focuses the composer', async () => {
    const user = await renderShell({ start: 'en' });
    await run(user, 'message box');
    expect(screen.getByRole('textbox', { name: 'Your message' })).toHaveFocus();
  });

  it('stops all bots, with no confirmation step', async () => {
    const onStopAll = vi.fn();
    const user = await renderShell({ onStopAll, start: 'en' });
    await run(user, 'stop');
    expect(onStopAll).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('without the app bridge, offers only what works: theme, language, shortcuts, stop all', async () => {
    await renderShell({ bridge: false, start: 'en' });
    ctrlK();
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.querySelector('.palette-label')?.textContent)).toEqual([
      'Switch to light mode',
      'Switch language to العربية',
      'Keyboard shortcuts',
      'Stop all bots',
    ]);
    fireEvent.keyDown(within(screen.getByRole('dialog')).getByRole('combobox'), { key: 'Escape', code: 'Escape' });
    fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN', ctrlKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
