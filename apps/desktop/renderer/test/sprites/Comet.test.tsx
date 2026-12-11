import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Comet, ReducedMotionProvider } from '../../src/sprites';
import { allStill, animated, one, readSrc } from './helpers';

const css = readSrc('src/styles/sprites.css');

describe('Comet sprite (BRAND.md §5, §6; UX.md §1.6)', () => {
  it('draws the 12x5 comet crisp at x4 by default', () => {
    const { container } = render(<Comet />);
    const svg = one(container, 'svg');
    expect(svg.getAttribute('viewBox')).toBe('0 0 12 5');
    expect(svg.getAttribute('width')).toBe('48');
    expect(svg.getAttribute('height')).toBe('20');
    expect(svg.getAttribute('shape-rendering')).toBe('crispEdges');
  });

  it('art points the head at x=3 (toward reading direction in RTL) and the tail fades in 4 steps', () => {
    const { container } = render(<Comet />);
    const rects = Array.from(container.querySelectorAll('svg rect'));
    const head = rects.find((r) => r.getAttribute('x') === '3' && r.getAttribute('y') === '2');
    // Canopus white on night; darkened in the light theme so it never vanishes on sand.
    expect(head).toHaveAttribute('fill', 'var(--comet-head)');
    const tokens = readSrc('src/styles/tokens.css');
    expect(tokens).toMatch(/\[data-theme='dark'\][^}]*--comet-head:\s*#FFF4D6/);
    expect(tokens).toMatch(/\[data-theme='light'\][^}]*--comet-head:\s*#8A5A00/);
    const tailOpacities = new Set(
      rects.filter((r) => r.getAttribute('fill') === 'var(--gold)').map((r) => r.getAttribute('fill-opacity')),
    );
    // Five gold levels = four fade steps from head to tail tip.
    expect([...tailOpacities].sort()).toEqual(['0.25', '0.4', '0.55', '0.7', '0.85']);
  });

  it('flies across a lane in 12 whole-pixel steps', () => {
    const { container } = render(<Comet scale={3} travel={50} />);
    const lane = container.firstElementChild as HTMLElement;
    expect(lane).toHaveClass('sprite', 'sprite-comet');
    // travel snaps to a multiple of 12 art px so every step lands on whole pixels: 48 * 3.
    expect(lane.style.getPropertyValue('--comet-travel')).toBe('144px');
    expect(lane.style.inlineSize).toBe(`${(12 + 48) * 3}px`);
    expect(lane.style.blockSize).toBe('15px');
    expect(animated(container).map((el) => el.getAttribute('data-motion'))).toEqual(['comet']);
  });

  it('is decorative', () => {
    const { container } = render(<Comet />);
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });

  it('follows document direction: flies toward inline-end, art mirrored in LTR', () => {
    expect(css).toMatch(/\.sprite-comet\s*{[^}]*--comet-dir:\s*-1/);
    expect(css).toMatch(/\.sprite-comet:dir\(ltr\)\s*{[^}]*--comet-dir:\s*1/);
    expect(css).toMatch(/\.sprite-comet:dir\(ltr\)\s+\.sprite-comet__art\s*{[^}]*scaleX\(-1\)/);
    expect(css).toMatch(/\.sprite-comet__body\s*{[^}]*inset-inline-start:\s*0/);
  });

  it('reduced motion holds the comet at its start', () => {
    const a = render(<Comet reducedMotion />);
    expect(allStill(a.container)).toBe(true);
    a.unmount();
    const b = render(
      <ReducedMotionProvider reduced>
        <Comet />
      </ReducedMotionProvider>,
    );
    expect(allStill(b.container)).toBe(true);
  });

  it('flying={false} parks it', () => {
    const { container } = render(<Comet flying={false} />);
    expect(allStill(container)).toBe(true);
  });
});
