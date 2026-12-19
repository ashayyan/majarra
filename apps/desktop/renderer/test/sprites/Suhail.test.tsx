import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ReducedMotionProvider, Suhail } from '../../src/sprites';
import { Suhail as LegacySuhail } from '../../src/Suhail';
import { allStill, animated, first, one, stubReducedMotion } from './helpers';

describe('Suhail sprite (BRAND.md §2, §5, §6)', () => {
  let unstub = () => {};
  afterEach(() => unstub());

  it('draws the engraved sun: a warm core, turning curved rays, at a whole-number scale', () => {
    const { container } = render(<Suhail scale={4} />);
    const svg = one(container, 'svg');
    expect(svg.getAttribute('viewBox')).toBe('0 0 15 15');
    expect(svg.getAttribute('width')).toBe('60');
    expect(svg.getAttribute('height')).toBe('60');
    // Vector art, not pixel rects.
    expect(svg.getAttribute('shape-rendering')).not.toBe('crispEdges');
    const rays = one(svg, '.sprite-suhail-rays');
    expect(rays.getAttribute('data-motion')).toBe('turn');
    expect(rays.querySelectorAll('path').length).toBeGreaterThan(6);
    expect(one(svg, 'circle[fill="var(--art-gold)"]')).toBeTruthy();
  });

  it('rounds a fractional scale to a whole number (1 art px = whole CSS px)', () => {
    const { container } = render(<Suhail scale={2.6 as never} />);
    expect(one(container, 'svg').getAttribute('width')).toBe('45');
  });

  it('idle turns its rays; thinking adds a pulsing dotted halo', () => {
    const idle = render(<Suhail />);
    const root = first(idle.container);
    expect(root).toHaveClass('sprite-suhail', 'sprite-suhail--idle');
    expect(root.getAttribute('viewBox')).toBe('0 0 15 15');
    expect(animated(idle.container).map((el) => el.getAttribute('data-motion'))).toEqual(['turn']);

    const thinking = render(<Suhail state="thinking" />);
    const svg = first(thinking.container);
    expect(svg).toHaveClass('sprite-suhail--thinking');
    expect(svg.getAttribute('viewBox')).toBe('0 0 21 21');
    const halo = one(thinking.container, '[data-part="halo"]');
    expect(halo).toHaveClass('sprite-anim');
    expect(halo.getAttribute('data-motion')).toBe('pulse');
  });

  it('is decorative unless the caller gives it a label', () => {
    const { container, rerender } = render(<Suhail />);
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    rerender(<Suhail state="thinking" label="lbl" />);
    const svg = first(container);
    expect(svg).toHaveAttribute('role', 'img');
    expect(svg).toHaveAttribute('aria-label', 'lbl');
    expect(svg).not.toHaveAttribute('aria-hidden');
  });

  it('reducedMotion prop shows the first frame with no running animation', () => {
    const { container } = render(<Suhail state="thinking" reducedMotion />);
    expect(animated(container).length).toBeGreaterThan(0);
    expect(allStill(container)).toBe(true);
  });

  it('ReducedMotionProvider stills every sprite under it', () => {
    const { container } = render(
      <ReducedMotionProvider reduced>
        <Suhail />
      </ReducedMotionProvider>,
    );
    expect(allStill(container)).toBe(true);
  });

  it('prefers-reduced-motion: reduce stills it too', () => {
    unstub = stubReducedMotion(true);
    const { container } = render(<Suhail />);
    expect(allStill(container)).toBe(true);
  });

  it('runs its animation when motion is allowed', () => {
    unstub = stubReducedMotion(false);
    const { container } = render(<Suhail />);
    expect(animated(container).every((el) => (el as HTMLElement).style.animationName === '')).toBe(true);
  });

  it('the old src/Suhail export still works', () => {
    const { container } = render(<LegacySuhail scale={2} />);
    expect(container.querySelector('svg')).toHaveAttribute('width', '30');
  });
});
