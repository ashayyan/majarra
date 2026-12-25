import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// The browser takes its picture of the old view first, then runs the change: here, when the test says so.
let settle: (() => void) | null = null;

beforeEach(() => {
  // A key ends what the test before pressed: its press must not animate this test's first change.
  fireEvent.keyDown(window, { key: 'Shift' });
  settle = null;
  Object.assign(document, {
    startViewTransition: (update: () => void) => {
      settle = update;
      return { ready: Promise.resolve(), finished: Promise.resolve(), updateCallbackDone: Promise.resolve() };
    },
  });
});
afterEach(() => {
  delete (document as Partial<Document>).startViewTransition;
});

const box = () => screen.findByRole('textbox', { name: en.chatPromptLabel });

describe('a view that changes under the pointer', () => {
  it('is there before the next key: what is written after New chat never goes to the chat before it', async () => {
    const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    const invoke = vi.fn(mock.invoke);
    const bridge = { ...mock, invoke } as typeof mock;
    render(<App bridge={bridge} />);
    const recent = await screen.findByRole('list', { name: en.threadsNav });
    fireEvent.click(await within(recent).findByRole('button', { name: new RegExp(`^${SAMPLE_THREADS[0]?.title ?? ''}`) }));
    const old = await box();
    old.focus();
    const add = screen.getByRole('button', { name: new RegExp(`^${en.chatNew}( Ctrl N)?$`) });
    fireEvent.pointerDown(add);
    fireEvent.click(add);
    expect(settle).not.toBeNull();
    expect(old).toBeInTheDocument();

    await userEvent.keyboard('Hello{Enter}');
    expect(old).not.toBeInTheDocument();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('thread.create', expect.objectContaining({ title: 'Hello' })));

    // The browser is ready at last: the change is not made twice.
    const now = await box();
    act(() => settle?.());
    expect(now).toBeInTheDocument();
  });

  it.each([
    ['the box of the old view takes the focus, for words that come without a key', (old: HTMLElement) => old.focus()],
    ['the pointer is pressed again', (old: HTMLElement) => fireEvent.pointerDown(old)],
  ])('is there once %s', async (_, reach) => {
    render(<App bridge={createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' })} />);
    const recent = await screen.findByRole('list', { name: en.threadsNav });
    fireEvent.click(await within(recent).findByRole('button', { name: new RegExp(`^${SAMPLE_THREADS[0]?.title ?? ''}`) }));
    const old = await box();
    old.blur();
    const add = screen.getByRole('button', { name: new RegExp(`^${en.chatNew}( Ctrl N)?$`) });
    fireEvent.pointerDown(add);
    fireEvent.click(add);
    expect(old).toBeInTheDocument();

    act(() => reach(old));
    expect(old).not.toBeInTheDocument();
    // Pasted or spoken words go where the focus is: the new view's box.
    expect(await box()).toHaveFocus();
  });
});
