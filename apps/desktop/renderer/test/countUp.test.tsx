import { describe, expect, it } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { useCountUp } from '../src/motion/useCountUp';
import { ReducedMotionProvider } from '../src/motion/reducedMotion';

// STYLE.md §5: numbers roll to a new value; the first value and reduced motion show at once.
describe('useCountUp', () => {
  it('shows the first value at once and rolls to the next', async () => {
    const { result, rerender } = renderHook(({ v }) => useCountUp(v, 120), { initialProps: { v: 10 } });
    expect(result.current).toBe(10);
    rerender({ v: 20 });
    expect(result.current).toBe(10);
    await waitFor(() => expect(result.current).toBe(20));
  });

  it('jumps straight to each value under reduced motion', () => {
    const wrapper = ({ children }: { children: ReactNode }) => <ReducedMotionProvider reduced>{children}</ReducedMotionProvider>;
    const { result, rerender } = renderHook(({ v }) => useCountUp(v), { initialProps: { v: 1 }, wrapper });
    act(() => rerender({ v: 5 }));
    expect(result.current).toBe(5);
  });
});

describe('the in-app Reduce motion setting', () => {
  it('marks the page still, is kept, and holds the planets still', async () => {
    const { setMotionStill, readMotionStill } = await import('../src/motion/motionSetting');
    const { Planet } = await import('../src/planets/Planet');
    const { MotionRoot } = await import('../src/motion/MotionRoot');
    const { render } = await import('@testing-library/react');
    setMotionStill(true);
    expect(document.documentElement.dataset['motion']).toBe('still');
    expect(readMotionStill()).toBe(true);
    const { container } = render(createElement(MotionRoot, null, createElement(Planet, { color: 'gold' })));
    expect(container.querySelector('.planet')).toHaveAttribute('data-still', 'true');
    act(() => setMotionStill(false));
    expect(document.documentElement.dataset['motion']).toBeUndefined();
    expect(container.querySelector('.planet')).not.toHaveAttribute('data-still');
  });
});
