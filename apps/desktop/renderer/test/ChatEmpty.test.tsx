import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatEmpty } from '../src/chat/ChatEmpty';
import en from '../src/i18n/en.json';

const ideas = () => within(screen.getByRole('group', { name: en.chatStartersLabel })).getAllByRole('button').map((b) => b.textContent);

describe('what an empty chat offers', () => {
  it('everyday things to ask, the first the same as the welcome', async () => {
    const onPick = vi.fn();
    render(<ChatEmpty onPick={onPick} />);
    expect(ideas()).toEqual([en.onbStarter, en.chatStarter2, en.chatStarter3]);
    await userEvent.click(screen.getByRole('button', { name: en.onbStarter }));
    expect(onPick).toHaveBeenCalledWith(en.onbStarter);
  });

  it('things about code only where the chat has a git copy', () => {
    render(<ChatEmpty code onPick={() => undefined} />);
    expect(ideas()).toEqual([en.chatStarterCode1, en.chatStarterCode2, en.chatStarterCode3]);
  });
});
