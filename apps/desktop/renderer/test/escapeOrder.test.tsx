import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { holdEscape } from '../src/keymap/escapeOrder';
import { threadScope, useKeymap } from '../src/keymap/useKeymap';

// One order for Escape: an open menu or dialog, then a drag, then the voice, then what it did before.
const releases: (() => void)[] = [];
const hold = (what: 'drag' | 'voice', end: () => void) => {
  const release = holdEscape(what, end);
  releases.push(release);
  return release;
};
afterEach(() => {
  for (const release of releases.splice(0)) release();
  cleanup();
});

function Stage({ onAction, onBack, menu = false }: { onAction: () => void; onBack: () => void; menu?: boolean }) {
  useKeymap(() => {
    onAction();
    return true;
  });
  return (
    <div {...threadScope}>
      <div onKeyDown={(e) => e.key === 'Escape' && !e.defaultPrevented && onBack()}>
        <textarea aria-label="box" />
      </div>
      {menu && <div role="menu" />}
      <div hidden>
        <div role="listbox" />
      </div>
    </div>
  );
}
const escape = () => fireEvent.keyDown(screen.getByLabelText('box'), { key: 'Escape', code: 'Escape' });

describe('Escape, one order', () => {
  it('ends a drag, then the voice, then does what it always did', () => {
    const [onAction, onBack, drag, voice] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    render(<Stage onAction={onAction} onBack={onBack} />);
    hold('voice', () => {
      voice();
      releaseVoice();
    });
    const releaseVoice = releases.at(-1) as () => void;
    hold('drag', () => {
      drag();
      releaseDrag();
    });
    const releaseDrag = releases.at(-1) as () => void;
    escape();
    expect([drag, voice, onBack, onAction].map((f) => f.mock.calls.length)).toEqual([1, 0, 0, 0]);
    escape();
    expect([drag, voice, onBack, onAction].map((f) => f.mock.calls.length)).toEqual([1, 1, 0, 0]);
    escape();
    expect([drag, voice, onBack, onAction].map((f) => f.mock.calls.length)).toEqual([1, 1, 1, 1]);
  });

  it('leaves Escape to an open menu or dialog first', () => {
    const [onBack, voice] = [vi.fn(), vi.fn()];
    render(<Stage onAction={() => undefined} onBack={onBack} menu />);
    hold('voice', voice);
    escape();
    expect(voice).not.toHaveBeenCalled();
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('leaves the Escape that ends an input method alone, and other keys', () => {
    const voice = vi.fn();
    render(<Stage onAction={() => undefined} onBack={() => undefined} />);
    hold('voice', voice);
    fireEvent.keyDown(screen.getByLabelText('box'), { key: 'Escape', code: 'Escape', isComposing: true });
    fireEvent.keyDown(screen.getByLabelText('box'), { key: 'a', code: 'KeyA' });
    expect(voice).not.toHaveBeenCalled();
  });
});
