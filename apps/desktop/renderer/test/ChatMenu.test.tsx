import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const THREAD = (SAMPLE_THREADS[0] as { id: string }).id;

function open(locale: Locale, onNewChat = vi.fn()) {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS });
  render(
    <I18nProvider locale={locale}>
      <ChatView bridge={bridge} threadId={THREAD} onNewChat={onNewChat} />
    </I18nProvider>,
  );
  return { onNewChat, words: locale === 'ar' ? ar : en, user: userEvent.setup() };
}

describe('chat header menu', () => {
  it.each(['ar', 'en'] as const)('holds start a job, the git copy and a new chat behind one button (%s)', async (locale) => {
    const { onNewChat, words, user } = open(locale);
    await screen.findByText(words.chatEmptyTitle);
    // One header button, not three.
    expect(screen.queryByRole('button', { name: words.jobStartOpen })).toBeNull();
    expect(screen.queryByRole('button', { name: words.chatNew })).toBeNull();
    const more = screen.getByRole('button', { name: words.chatMore });
    expect(more).toHaveAttribute('aria-haspopup', 'menu');
    expect(more).toHaveAttribute('aria-expanded', 'false');

    await user.click(more);
    const menu = screen.getByRole('menu', { name: words.chatMore });
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect([...menu.querySelectorAll('[role^="menuitem"]')].map((el) => el.textContent)).toEqual([words.jobStartOpen, words.cmdCode, words.godOpen, words.agentsHelpersOpen, words.chatNew]);
    expect(screen.getByText(words.jobStartOpen)).toHaveFocus();

    await user.keyboard('{End}');
    expect(screen.getByText(words.chatNew)).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByText(words.jobStartOpen)).toHaveFocus();
    await user.keyboard('{ArrowUp}{Enter}');
    expect(onNewChat).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('God mode… opens its full-screen warning, and Keep it off closes it (2026-12-17)', async () => {
    const { words, user } = open('en');
    await screen.findByText(words.chatEmptyTitle);
    await user.click(screen.getByRole('button', { name: words.chatMore }));
    await user.click(screen.getByText(words.godOpen));
    expect(screen.getByRole('dialog', { name: words.godTitle })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: words.godOn })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: words.godKeepOff }));
    expect(screen.queryByRole('dialog', { name: words.godTitle })).toBeNull();
  });

  it('Escape and a click outside close it; Escape gives focus back to the button', async () => {
    const { words, user } = open('en');
    await screen.findByText(words.chatEmptyTitle);
    const more = screen.getByRole('button', { name: words.chatMore });
    await user.click(more);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(more).toHaveFocus();

    await user.click(more);
    await user.click(screen.getByText(words.chatEmptyTitle));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('start a job is shown as checked while its form is open', async () => {
    const { words, user } = open('en');
    await screen.findByText(words.chatEmptyTitle);
    await user.click(screen.getByRole('button', { name: words.chatMore }));
    const item = screen.getByText(words.jobStartOpen);
    expect(item).toHaveAttribute('role', 'menuitemcheckbox');
    expect(item).toHaveAttribute('aria-checked', 'false');
    await user.click(item);
    expect(screen.getByRole('form', { name: words.jobStartTitle })).toBeVisible();
    await user.click(screen.getByRole('button', { name: words.chatMore }));
    expect(screen.getByText(words.jobStartOpen)).toHaveAttribute('aria-checked', 'true');
  });
});
