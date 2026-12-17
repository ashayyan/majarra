import { useLayoutEffect } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useKeymap } from '../src/keymap/useKeymap';
import type { KeyAction } from '../src/keymap/keymap';

// Speed pass: the window's UI can paint moments after the page's load event (its code comes in
// chunks), so a shortcut pressed the moment the shell shows must already be heard. The keymap is
// bound during the commit, before the first paint, not in a passive effect after it.

function Keys({ onAction }: { onAction: (a: KeyAction) => boolean }) {
  useKeymap(onAction);
  return null;
}

/** Presses Ctrl+K during the same commit, as a person can between first paint and passive effects. */
function PressAtCommit() {
  useLayoutEffect(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
  }, []);
  return null;
}

describe('useKeymap: ready at first paint', () => {
  it('hears Ctrl+K pressed in the commit that first shows the shell', () => {
    const onAction = vi.fn(() => true);
    render(
      <>
        <Keys onAction={onAction} />
        <PressAtCommit />
      </>,
    );
    expect(onAction).toHaveBeenCalledWith({ type: 'palette' });
  });
});
