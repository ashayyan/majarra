import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

describe('slash command list in the message box (composer audit)', () => {
  async function open(extra: Partial<Parameters<typeof ChatView>[0]> = {}) {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    const props = { onNewChat: vi.fn(), onOpenHelp: vi.fn(), ...extra };
    render(<ChatView bridge={bridge} threadId={THREAD.id} {...props} />);
    const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
    return { bridge, props, box, user: userEvent.setup() };
  }

  it('typing / lists every command and marks the first; the box stays a text box, the one role a textarea may have', async () => {
    const { box, user } = await open();
    await user.type(box, '/');
    const list = screen.getByRole('listbox', { name: en.slashListLabel });
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([
      `/model ${en.slashArgModel}${en.slashCmdModel}`,
      `/effort ${en.slashArgEffort}${en.slashCmdEffort}`,
      `/mode ${en.slashArgMode}${en.slashCmdMode}`,
      `/plan ${en.slashArgText}${en.slashCmdPlan}`,
      `/side ${en.slashArgText}${en.slashCmdSide}`,
      `/compact${en.slashCmdCompact}`,
      `/new${en.slashCmdNew}`,
      `/attach${en.slashCmdAttach}`,
      `/skills${en.slashCmdSkills}`,
      `/help${en.slashCmdHelp}`,
    ]);
    const first = within(list).getAllByRole('option')[0] as HTMLElement;
    expect(box).toHaveRole('textbox');
    expect(box).not.toHaveAttribute('aria-expanded');
    expect(box).toHaveAttribute('aria-controls', list.id);
    expect(box).toHaveAttribute('aria-activedescendant', first.id);
  });

  it('filters as you type by name, and by what it does', async () => {
    const { box, user } = await open();
    await user.type(box, '/skil');
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1);
    await user.clear(box);
    await user.type(box, '/shortcut');
    expect(within(screen.getByRole('listbox')).getByRole('option')).toHaveTextContent('/help');
  });

  it('arrows move (wrapping), Enter runs the marked command and sends nothing', async () => {
    const { box, user, props, bridge } = await open();
    await user.type(box, '/');
    await user.keyboard('{ArrowUp}');
    const options = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(options.at(-1)).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');
    expect(props.onOpenHelp).toHaveBeenCalledTimes(1);
    expect(box).toHaveValue('');
    expect(bridge.sent).toEqual([]);
  });

  it('Tab completes a command that takes words; Escape shuts the list until the box changes', async () => {
    const { box, user } = await open();
    await user.type(box, '/mod');
    await user.keyboard('{Tab}');
    expect(box).toHaveValue('/model ');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.clear(box);
    await user.type(box, '/s');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.type(box, 'k');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('/new, /skills and /help open what they say, by name or alias', async () => {
    const { box, user, props, bridge } = await open();
    await user.type(box, '/new {Enter}');
    expect(props.onNewChat).toHaveBeenCalledTimes(1);
    await user.type(box, '/skills {Enter}');
    expect(await screen.findByRole('dialog', { name: en.skillsPopupTitle })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.type(box, '/clear {Enter}');
    expect(props.onNewChat).toHaveBeenCalledTimes(2);
    expect(bridge.sent).toEqual([]);
  });

  it('an unknown command says so and keeps the words; //words goes as a message with one slash', async () => {
    const { box, user, bridge } = await open();
    await user.type(box, '/foo bar{Enter}');
    expect(document.querySelector('.chat-slash-note')).toHaveTextContent('/foo');
    expect(document.querySelector('.chat-slash-note')).toHaveTextContent(en.slashUnknown.split('{name}')[1]?.trim().slice(0, 12) as string);
    expect(box).toHaveValue('/foo bar');
    expect(bridge.sent).toEqual([]);
    await user.clear(box);
    await user.type(box, '//foo bar{Enter}');
    await waitFor(() => expect(bridge.sent.at(-1)).toEqual({ threadId: THREAD.id, text: '/foo bar' }));
  });

  it('a path is a message as it is', async () => {
    const { box, user, bridge } = await open();
    await user.type(box, '/home/me/a.txt{Enter}');
    await waitFor(() => expect(bridge.sent.at(-1)).toEqual({ threadId: THREAD.id, text: '/home/me/a.txt' }));
  });

  it('a command whose screen is not here is not listed and says so', async () => {
    const { box, user } = await open({ onOpenHelp: undefined });
    await user.type(box, '/');
    expect(within(screen.getByRole('listbox')).queryByText('/help')).toBeNull();
    await user.type(box, 'help x{Enter}');
    expect(screen.getByText(en.slashNotHere.replace('{name}', '/help'))).toBeInTheDocument();
  });

  it('/mode sets an opened chat’s mode; Full access waits for its picker and warning', async () => {
    const { box, user, bridge } = await open();
    await user.type(box, '/mode full{Enter}');
    expect(screen.getByText(en.slashModeFull)).toBeInTheDocument();
    const before = ((await bridge.invoke('thread.get', { threadId: THREAD.id })) as { data?: { mode?: string } }).data?.mode;
    expect(before).not.toBe('full_access');
    await user.clear(box);
    await user.type(box, '/mode always{Enter}');
    expect(await screen.findByText(en.chatModeChanged.replace('{mode}', en.chatModeAskAlways))).toBeInTheDocument();
    expect(box).toHaveValue('');
    expect(bridge.sent).toEqual([]);
  });

  it('/attach opens the file picker', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', attachPick: { files: [{ id: '11111111-1111-4111-8111-111111111111', name: 'plan.md' }], refused: [] } });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
    await userEvent.setup().type(box, '/attach{Enter}');
    expect(await screen.findByRole('list', { name: en.chatAttachedLabel })).toHaveTextContent('plan.md');
  });
});
