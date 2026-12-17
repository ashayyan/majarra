import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { lazyScreen, loadStartScreens, preloadScreens } from '../src/lazyScreen';

function Counter({ label }: { label: string }) {
  const [n, setN] = useState(0);
  return (
    <button type="button" onClick={() => setN((x) => x + 1)}>
      {label} {n}
    </button>
  );
}

describe('lazyScreen (speed pass)', () => {
  it('shows nothing until its chunk is in, then the screen with its props', async () => {
    let resolve: (c: typeof Counter) => void = () => undefined;
    const Lazy = lazyScreen(() => new Promise<typeof Counter>((r) => (resolve = r)));
    // Awaited act: React waits on the chunk inside it, as the app's scheduler does outside tests.
    await act(async () => {
      render(<Lazy label="first" />);
    });
    expect(screen.queryByRole('button')).toBeNull();
    await act(async () => resolve(Counter));
    expect(await screen.findByRole('button')).toHaveTextContent('first 0');
  });

  it('once preloaded it renders in the same pass, and keeps its state across renders', async () => {
    const Lazy = lazyScreen(() => Promise.resolve(Counter));
    await preloadScreens();
    const { rerender } = render(<Lazy label="ready" />);
    const button = screen.getByRole('button');
    act(() => button.click());
    rerender(<Lazy label="again" />);
    // Same element, state kept: the tree is the same before and after the chunk came in.
    expect(screen.getByRole('button')).toBe(button);
    expect(button).toHaveTextContent('again 1');
  });

  it('fetches a chunk once, and tries again after a failed fetch', async () => {
    let calls = 0;
    const Lazy = lazyScreen(() => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('offline')) : Promise.resolve(Counter);
    });
    await expect(Lazy.preload()).rejects.toThrow('offline');
    await Lazy.preload();
    await Lazy.preload();
    expect(calls).toBe(2);
    render(<Lazy label="back" />);
    expect(screen.getByRole('button')).toHaveTextContent('back 0');
  });
});

describe('loadStartScreens (speed pass)', () => {
  it('loads every screen before the first paint except the ones kept for idle time, even if one fails', async () => {
    const fetched: string[] = [];
    const Screen = lazyScreen(() => {
      fetched.push('screen');
      return Promise.resolve(Counter);
    });
    lazyScreen(() => {
      fetched.push('broken');
      return Promise.reject(new Error('offline'));
    });
    lazyScreen(
      () => {
        fetched.push('terminal');
        return Promise.resolve(Counter);
      },
      { whenIdle: true },
    );
    await loadStartScreens();
    expect(fetched).toEqual(['screen', 'broken']);
    // A person who opens it right after start gets the screen in the same pass, as with a plain import.
    render(<Screen label="at once" />);
    expect(screen.getByRole('button')).toHaveTextContent('at once 0');
  });
});

describe('preloadScreensWhenIdle (speed pass)', () => {
  it('fetches the screens one idle moment at a time, and stops when cancelled', async () => {
    const { preloadScreensWhenIdle } = await import('../src/lazyScreen');
    vi.useFakeTimers();
    try {
      const fetched: string[] = [];
      lazyScreen(() => {
        fetched.push('a');
        return Promise.resolve(Counter);
      });
      lazyScreen(() => {
        fetched.push('b');
        return Promise.resolve(Counter);
      });
      const cancel = preloadScreensWhenIdle();
      // Screens registered by earlier tests are already in; run idle moments until 'a' is fetched.
      for (let i = 0; i < 20 && !fetched.includes('a'); i += 1) await vi.advanceTimersToNextTimerAsync();
      expect(fetched).toEqual(['a']);
      cancel();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fetched).toEqual(['a']);
    } finally {
      vi.useRealTimers();
    }
  });
});
