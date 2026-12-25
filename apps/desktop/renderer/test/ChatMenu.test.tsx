import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

/** How full the sample chat is. */
const ROOM_LEFT = en.chatRoomIn.replace('{percent}', '32%');
const THREAD = (SAMPLE_THREADS[1] as { id: string }).id;

function open(onNewChat = vi.fn()) {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS });
  render(
    <ChatView bridge={bridge} threadId={THREAD} onNewChat={onNewChat} />,
  );
  return { onNewChat, user: userEvent.setup() };
}

describe('chat header menu', () => {
  it('holds start a job, the git copy and a new chat behind one button', async () => {
    const { onNewChat, user } = open();
    await screen.findByText(en.chatEmptyTitle);
    // One header button, not three.
    expect(screen.queryByRole('button', { name: en.jobStartOpen })).toBeNull();
    expect(screen.queryByRole('button', { name: en.chatNew })).toBeNull();
    const more = screen.getByRole('button', { name: en.chatMore });
    expect(more).toHaveAttribute('aria-haspopup', 'menu');
    expect(more).toHaveAttribute('aria-expanded', 'false');

    await user.click(more);
    const menu = screen.getByRole('menu', { name: en.chatMore });
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect([...menu.querySelectorAll('[role^="menuitem"]')].map((el) => el.textContent)).toEqual([en.jobStartOpen, en.cmdCode, en.godOpen, en.agentsHelpersOpen, ROOM_LEFT, en.chatNew]);
    expect(screen.getByText(en.jobStartOpen)).toHaveFocus();

    await user.keyboard('{End}');
    expect(screen.getByText(en.chatNew)).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByText(en.jobStartOpen)).toHaveFocus();
    await user.keyboard('{ArrowUp}{Enter}');
    expect(onNewChat).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('God mode… opens its full-screen warning, and Keep it off closes it (2026-12-17)', async () => {
    const { user } = open();
    await screen.findByText(en.chatEmptyTitle);
    await user.click(screen.getByRole('button', { name: en.chatMore }));
    await user.click(screen.getByText(en.godOpen));
    expect(screen.getByRole('dialog', { name: en.godTitle })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.godOn })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: en.godKeepOff }));
    expect(screen.queryByRole('dialog', { name: en.godTitle })).toBeNull();
  });

  it('Escape and a click outside close it; Escape gives focus back to the button', async () => {
    const { user } = open();
    await screen.findByText(en.chatEmptyTitle);
    const more = screen.getByRole('button', { name: en.chatMore });
    await user.click(more);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(more).toHaveFocus();

    await user.click(more);
    await user.click(screen.getByText(en.chatEmptyTitle));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('start a job is shown as checked while its form is open', async () => {
    const { user } = open();
    await screen.findByText(en.chatEmptyTitle);
    await user.click(screen.getByRole('button', { name: en.chatMore }));
    const item = screen.getByText(en.jobStartOpen);
    expect(item).toHaveAttribute('role', 'menuitemcheckbox');
    expect(item).toHaveAttribute('aria-checked', 'false');
    await user.click(item);
    expect(screen.getByRole('form', { name: en.jobStartTitle })).toBeVisible();
    await user.click(screen.getByRole('button', { name: en.chatMore }));
    expect(screen.getByText(en.jobStartOpen)).toHaveAttribute('aria-checked', 'true');
  });
});
