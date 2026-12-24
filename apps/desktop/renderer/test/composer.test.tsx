import { describe, expect, it, vi } from 'vitest';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Composer, type ComposerProps } from '../src/chat/Composer';
import en from '../src/i18n/en.json';
import { rulesOf, sheet } from './styleSheet';

function Mounted({ start = '', ...over }: Partial<ComposerProps> & { start?: string }) {
  const [value, setValue] = useState(start);
  return (
    <Composer value={value} onChange={setValue} onSubmit={() => {}} send={{ label: en.chatSend, ready: value !== '' }} placeholder="Message Researcher" {...over} />
  );
}
const box = () => screen.getByRole('textbox', { name: en.chatPromptLabel });

describe('the composer', () => {
  it('is one line high and grows with the words up to a limit; no tall box and no handle to drag', () => {
    render(<Mounted />);
    expect(box()).toHaveAttribute('rows', '1');
    expect(box()).toHaveAttribute('placeholder', 'Message Researcher');
    const style = rulesOf(sheet('src/chat/composer.css'), '.chat-box');
    expect(style).toMatch(/field-sizing: content/);
    expect(style).toMatch(/min-block-size: 28px/);
    expect(style).toMatch(/max-block-size: min\(200px/);
    expect(style).toMatch(/resize: none/);
  });

  it('Enter sends, Shift+Enter starts a new line, and Enter while a word is being composed does neither', async () => {
    const onSubmit = vi.fn();
    render(<Mounted onSubmit={onSubmit} />);
    const user = userEvent.setup();
    await user.click(box());
    await user.keyboard('one{Shift>}{Enter}{/Shift}two');
    expect(box()).toHaveValue('one\ntwo');
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
    expect(onSubmit).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(box()).toHaveAccessibleDescription(en.chatPromptHint);
  });

  it('Send is a round button named after what it does now; it stays in reach while there is nothing to send', async () => {
    const onSubmit = vi.fn();
    const { rerender } = render(<Mounted onSubmit={onSubmit} />);
    const send = screen.getByRole('button', { name: en.chatSend });
    expect(send).toHaveAttribute('aria-disabled', 'true');
    expect(send).toBeEnabled();
    rerender(<Mounted onSubmit={onSubmit} send={{ label: en.agentsGoalSend, ready: true }} />);
    await userEvent.setup().click(screen.getByRole('button', { name: en.agentsGoalSend }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('shows only the parts it is given, in the same order everywhere', () => {
    const { rerender } = render(<Mounted />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    rerender(
      <Mounted
        plus={{ sections: [{ id: 'a', label: 'Attach', entries: [{ id: 'f', icon: 'file', label: 'Files', run: () => {} }] }] }}
        goal={{ on: true, onChange: () => {} }}
        ask={<button type="button">ask</button>}
        model={<button type="button">model</button>}
        beside={<button type="button">steer</button>}
      />,
    );
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      en.chatPlusMenu,
      en.agentsGoalMode,
      'ask',
      'model',
      'steer',
      en.chatSend,
    ]);
    expect(screen.getByRole('button', { name: en.agentsGoalMode })).toHaveAttribute('aria-pressed', 'true');
  });

  it('a key a list over the box uses is not the composer’s', async () => {
    const onSubmit = vi.fn();
    render(<Mounted onSubmit={onSubmit} onKey={(e) => e.key === 'Enter'} />);
    const user = userEvent.setup();
    await user.click(box());
    await user.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('takes files that are dropped or pasted only where it is told to', () => {
    const onFiles = vi.fn();
    const file = new File(['x'], 'a.txt');
    const { rerender } = render(<Mounted />);
    const form = box().closest('form') as HTMLFormElement;
    const paste = createEvent.paste(box(), { clipboardData: { files: [file], getData: () => '' } });
    fireEvent(box(), paste);
    expect(paste.defaultPrevented).toBe(false);
    rerender(<Mounted onFiles={onFiles} />);
    fireEvent.dragOver(form, { dataTransfer: { types: ['Files'], files: [file] } });
    expect(screen.getByRole('status')).toHaveTextContent(en.chatAttachDropHint);
    fireEvent.drop(form, { dataTransfer: { types: ['Files'], files: [file] } });
    fireEvent.paste(box(), { clipboardData: { files: [file], getData: () => '' } });
    expect(onFiles).toHaveBeenCalledTimes(2);
  });
});
