/** The skills pop-up from the composer: the Skills button, `/skills`, the palette, and Use in this chat. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import { withSkillRef } from '../src/chat/slash';
import { createMockBridge } from '../src/mockBridge';
import { appCommands, type AppCommandInput } from '../src/palette/appCommands';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const fill = (s: string, v: Record<string, string>) => Object.entries(v).reduce((out, [k, x]) => out.replace(`{${k}}`, x), s);

describe('skills slash helpers', () => {
  it('puts /name at the start of the draft, replacing a skill already named there', () => {
    expect(withSkillRef('', 'greet')).toBe('/greet ');
    expect(withSkillRef('for Sara', 'greet')).toBe('/greet for Sara');
    expect(withSkillRef('/weekly-report for Sara', 'greet')).toBe('/greet for Sara');
    expect(withSkillRef('/model', 'greet')).toBe('/greet /model');
  });
});

describe('the composer opens the skills pop-up', () => {
  it('opens on /skills without sending, and Use in this chat puts /name in the box', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ reply: 'manual', skills: [{ name: 'greet', description: 'Greet a client', body: 'Say hello.' }] });
    render(<ChatView bridge={bridge} threadId={null} />);
    const box = screen.getByRole('textbox', { name: ar.chatPromptLabel });
    await user.type(box, '/skills{Enter}');
    const dialog = await screen.findByRole('dialog', { name: ar.skillsPopupTitle });
    expect(bridge.sent).toEqual([]);
    expect(box).toHaveValue('');
    await user.click(await within(dialog).findByRole('button', { name: fill(ar.skillsUseLabel, { name: 'greet' }) }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(box).toHaveValue('/greet ');
    expect(box).toHaveFocus();
  });

  it('a /name that is one of the skills goes as a message; another /word is still unknown', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ reply: 'manual', skills: [{ name: 'greet', description: 'Greet a client', body: 'Say hello.' }] });
    render(<ChatView bridge={bridge} threadId={null} />);
    const box = screen.getByRole('textbox', { name: ar.chatPromptLabel });
    await user.type(box, '/nosuch for Sara{Enter}');
    expect(document.querySelector('.chat-slash-note')).toHaveTextContent('/nosuch');
    expect(box).toHaveValue('/nosuch for Sara');
    await user.clear(box);
    await user.type(box, '/greet for Sara{Enter}');
    await waitFor(() => expect(bridge.sent.at(-1)?.text).toBe('/greet for Sara'));
  });

  it('opens from the Skills button, and from the palette while asked', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ reply: 'manual' });
    const onSkillsClosed = vi.fn();
    const { rerender } = render(<ChatView bridge={bridge} threadId={null} />);
    await user.click(screen.getByRole('button', { name: ar.chatPlusMenu }));
    await user.click(await screen.findByRole('menuitem', { name: ar.chatSkills }));
    expect(screen.getByRole('dialog', { name: ar.skillsPopupTitle })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<ChatView bridge={bridge} threadId={null} skillsAsked onSkillsClosed={onSkillsClosed} />);
    expect(screen.getByRole('dialog', { name: ar.skillsPopupTitle })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: ar.skillsPopupClose }));
    expect(onSkillsClosed).toHaveBeenCalledOnce();
  });
});

describe('palette', () => {
  const base: AppCommandInput = {
    locale: 'en',
    theme: 'dark',
    threads: [],
    canChat: true,
    newChat: () => undefined,
    focusComposer: () => undefined,
    openThread: () => undefined,
    toggleTheme: () => undefined,
    setLocale: () => undefined,
    stopAll: () => undefined,
  };
  it('offers Skills with the app bridge, findable in both languages', () => {
    expect(appCommands(base).some((c) => c.id === 'skills')).toBe(false);
    const run = vi.fn();
    const row = appCommands({ ...base, openSkills: run }).find((c) => c.id === 'skills');
    expect(row?.label).toBe(en.cmdSkills);
    expect(row?.alt).toContain(ar.cmdSkills);
    row?.run();
    expect(run).toHaveBeenCalledOnce();
  });
});
