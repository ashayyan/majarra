import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Orbit, Planet, ReducedMotionProvider, Suhail } from '../../src/sprites';
import { allStill, animated, first, one, readSrc } from './helpers';

const css = readSrc('src/styles/sprites.css');

describe('Orbit (BRAND.md §5, §6)', () => {
  it('draws a dotted stepped ring in the line colour, crisp, sized in whole pixels', () => {
    const { container } = render(<Orbit radius={20} scale={3} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveClass('sprite', 'sprite-orbit');
    // The box holds the ring plus room for a same-scale planet (12 art px) on every side: 2*20*3 + 2*36.
    expect(root.style.inlineSize).toBe('192px');
    expect(root.style.blockSize).toBe('192px');
    const ring = one(root, '[data-part="ring"]');
    // The ring itself is (2R + 8) art px, like the brand board's 48x48 orbit demo.
    expect(ring.getAttribute('width')).toBe('144');
    expect(ring).toHaveAttribute('aria-hidden', 'true');
    expect(ring.getAttribute('viewBox')).toBe('0 0 48 48');
    expect(ring.getAttribute('shape-rendering')).toBe('crispEdges');
    const dots = Array.from(ring.querySelectorAll('rect'));
    expect(dots.length).toBeGreaterThan(20);
    for (const d of dots) expect(d).toHaveAttribute('fill', 'var(--line)');
    // Dotted, not a solid line: fewer dots than the circumference in pixels.
    expect(dots.length).toBeLessThan(2 * Math.PI * 20 * 0.6);
    // No two dots on the same pixel.
    const keys = dots.map((d) => `${d.getAttribute('x')},${d.getAttribute('y')}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('holds a centre and planets on the ring at whole-pixel offsets', () => {
    const { container } = render(
      <Orbit radius={20} scale={2} center={<Suhail scale={2} />}>
        <Planet color="sky" scale={2} />
        <Planet color="rose" scale={2} />
      </Orbit>,
    );
    expect(container.querySelector('[data-part="center"] .sprite-suhail')).not.toBeNull();
    const slots = Array.from(container.querySelectorAll<HTMLElement>('[data-part="slot"]'));
    expect(slots).toHaveLength(2);
    // jsdom drops a zero y: translate(40px, 0px) reads back as translate(40px).
    for (const s of slots) expect(s.style.transform).toMatch(/^translate\(-?\d+px(?:, -?\d+px)?\)$/);
    expect(slots[0]?.style.transform).toBe('translate(40px)');
    expect(slots[1]?.style.transform).toBe('translate(-40px)');
  });

  it('turns once per 24 s in 48 steps; bodies counter-turn so the light stays top-left', () => {
    const { container } = render(
      <Orbit radius={20}>
        <Planet color="sky" />
      </Orbit>,
    );
    expect(animated(container).map((el) => el.getAttribute('data-motion')).sort()).toEqual([
      'orbit',
      'orbit-counter',
    ]);
    expect(css).toMatch(/\.sprite-orbit__arm\s*{[^}]*animation:\s*sprite-orbit 24s steps\(48\) infinite/);
    expect(css).toMatch(/\.sprite-orbit__body\s*{[^}]*animation:\s*sprite-orbit-counter 24s steps\(48\) infinite/);
  });

  it('reach sizes the box for bigger or smaller bodies, never below the ring', () => {
    const big = render(<Orbit radius={20} scale={2} reach={60} />);
    expect(first(big.container)).toHaveStyle({ inlineSize: '200px' });
    big.unmount();
    const tiny = render(<Orbit radius={20} scale={2} reach={0} />);
    expect(first(tiny.container)).toHaveStyle({ inlineSize: `${48 * 2}px` });
  });

  it('clips at its box, so a turning orbit never changes the page size', () => {
    expect(css).toMatch(/\.sprite-orbit\s*{[^}]*overflow:\s*clip/);
  });

  it('turns around a zero-size pivot, so a turning orbit never widens the page', () => {
    const arm = /\.sprite-orbit__arm\s*{([^}]*)}/.exec(css)?.[1] ?? '';
    expect(arm).toMatch(/inset-block-start:\s*50%/);
    expect(arm).toMatch(/inset-inline-start:\s*50%/);
    expect(arm).toMatch(/inline-size:\s*0/);
    expect(arm).toMatch(/block-size:\s*0/);
    expect(arm).not.toMatch(/inset:\s*0/);
  });

  it('turns clockwise, and its bodies counter-turn to stay upright', () => {
    expect(css).toMatch(/@keyframes sprite-orbit\s*{[^@]*to\s*{\s*transform:\s*rotate\(360deg\)/);
    expect(css).toMatch(/@keyframes sprite-orbit-counter\s*{[^@]*to\s*{\s*transform:\s*rotate\(-360deg\)/);
  });

  it('spinning={false} keeps it still (one orbit layer per screen)', () => {
    const { container } = render(
      <Orbit radius={12} spinning={false}>
        <Planet color="sky" />
      </Orbit>,
    );
    expect(allStill(container)).toBe(true);
  });

  it('reduced motion stops the orbit at its first frame', () => {
    const a = render(
      <Orbit radius={12} reducedMotion>
        <Planet color="sky" />
      </Orbit>,
    );
    expect(animated(a.container).length).toBe(2);
    expect(allStill(a.container)).toBe(true);
    a.unmount();
    const b = render(
      <ReducedMotionProvider reduced>
        <Orbit radius={12}>
          <Planet color="sky" state="thinking" label="x" />
        </Orbit>
      </ReducedMotionProvider>,
    );
    expect(allStill(b.container)).toBe(true);
  });

  it('the ring is decorative; planets keep their own labels', () => {
    const { getByRole } = render(
      <Orbit radius={20}>
        <Planet color="sky" state="waiting" label="lbl-waiting" />
      </Orbit>,
    );
    expect(getByRole('img', { name: 'lbl-waiting' })).toBeInTheDocument();
  });
});
