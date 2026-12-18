import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Planet, PLANET_COLORS, ReducedMotionProvider } from '../../src/sprites';
import { allStill, animated, one } from './helpers';

describe('Planet sprite (BRAND.md §3, §5; UX.md §2)', () => {
  it('has the five planet colours in brand order', () => {
    expect(PLANET_COLORS).toEqual(['sky', 'oasis', 'rose', 'gold', 'ember']);
  });

  it.each([2, 3, 4] as const)('renders a 16x16 planet in a 24x24 frame at x%i', (scale) => {
    const { container } = render(<Planet color="sky" scale={scale} />);
    const svg = one(container, 'svg');
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('width')).toBe(String(24 * scale));
    expect(svg.getAttribute('shape-rendering')).toBe('crispEdges');
    const body = one(svg, '[data-part="body"]');
    const xs = Array.from(body.querySelectorAll('rect')).map((r) => Number(r.getAttribute('x')));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(4);
    expect(Math.max(...xs)).toBeLessThan(20);
  });

  it.each(PLANET_COLORS)('%s is shaded with base, light and dark art tokens (dither + rim)', (color) => {
    const { container } = render(<Planet color={color} />);
    const fills = new Set(
      Array.from(container.querySelectorAll('[data-part="body"] rect')).map((r) => r.getAttribute('fill')),
    );
    expect(fills).toContain(`var(--art-${color})`);
    expect(fills).toContain(`var(--art-${color}-hi)`);
    expect(fills).toContain(`var(--art-${color}-lo)`);
  });

  it('lights from the top-left: top-left pixels are lighter than bottom-right', () => {
    const { container } = render(<Planet color="oasis" />);
    const rects = Array.from(container.querySelectorAll('[data-part="body"] rect'));
    const at = (x: number, y: number) =>
      rects.find((r) => {
        const rx = Number(r.getAttribute('x'));
        const w = Number(r.getAttribute('width'));
        return Number(r.getAttribute('y')) === y && x >= rx && x < rx + w;
      })?.getAttribute('fill');
    expect(at(9, 7)).toBe('var(--art-oasis-hi)');
    expect(at(16, 15)).toBe('var(--art-oasis-lo)');
  });

  it('rose and ember carry a ring, like the brand board', () => {
    for (const color of PLANET_COLORS) {
      const { container, unmount } = render(<Planet color={color} />);
      const hasRing = container.querySelector('[data-part="ring"]') !== null;
      expect(hasRing, color).toBe(color === 'rose' || color === 'ember');
      unmount();
    }
  });

  it.each([
    ['idle', null, null],
    ['thinking', 'pulse', 'var(--gold)'],
    ['writing', null, 'var(--gold)'],
    ['tool', null, 'var(--gold)'],
    ['waiting', null, 'var(--accent)'],
    ['error', null, 'var(--ember)'],
  ] as const)('state %s: class, motion and halo colour', (state, motion, halo) => {
    const { container } = render(<Planet color="sky" state={state} label="x" />);
    const svg = one(container, 'svg');
    expect(svg).toHaveClass('sprite-planet', `sprite-planet--${state}`);
    expect(svg).toHaveAttribute('data-state', state);
    const haloEl = svg.querySelector('[data-part="halo"]');
    if (halo === null) expect(haloEl).toBeNull();
    else expect(haloEl?.querySelector('rect')).toHaveAttribute('fill', halo);
    expect(animated(container).map((el) => el.getAttribute('data-motion'))).toEqual(motion ? [motion] : []);
  });

  it('retains each distinct gaze and aura without motion', () => {
    const paths = new Set<string | null>();
    for (const state of ['idle', 'thinking', 'writing', 'tool', 'waiting', 'error'] as const) {
      const { container, unmount } = render(<Planet color="sky" state={state} label={state} reducedMotion />);
      const svg = screen.getByRole('img', { name: state });
      expect(svg).toHaveAttribute('data-still', 'true');
      expect(one(svg, '[data-part="aura"]')).toBeInTheDocument();
      paths.add(one(container, '[data-part="gaze"]').getAttribute('d'));
      unmount();
    }
    expect(paths.size).toBe(6);
  });

  it('waiting is a solid ring, thinking a dotted one (shape, not only colour)', () => {
    const count = (state: 'thinking' | 'waiting') => {
      const { container, unmount } = render(<Planet color="sky" state={state} label="x" />);
      // Pixels, not rects: runs of the same colour share one rect.
      const n = Array.from(container.querySelectorAll('[data-part="halo"] rect')).reduce(
        (sum, r) => sum + Number(r.getAttribute('width')),
        0,
      );
      unmount();
      return n;
    };
    expect(count('waiting')).toBeGreaterThan(count('thinking') * 1.5);
  });

  it.each(['waiting', 'error'] as const)('%s ring is symmetric on both axes (no notches)', (state) => {
    const { container } = render(<Planet color="sky" state={state} label="x" />);
    const on = new Set<string>();
    for (const r of Array.from(container.querySelectorAll('[data-part="halo"] rect'))) {
      const x = Number(r.getAttribute('x'));
      const y = Number(r.getAttribute('y'));
      for (let i = 0; i < Number(r.getAttribute('width')); i++) on.add(`${x + i},${y}`);
    }
    for (const key of on) {
      const [x = 0, y = 0] = key.split(',').map(Number);
      expect(on.has(`${23 - x},${y}`), key).toBe(true);
      expect(on.has(`${x},${23 - y}`), key).toBe(true);
      expect(on.has(`${y},${x}`), key).toBe(true);
    }
  });

  it('a stateful planet exposes the label the caller passes', () => {
    render(<Planet color="rose" state="thinking" label="lbl-thinking" />);
    const img = screen.getByRole('img', { name: 'lbl-thinking' });
    expect(img.tagName.toLowerCase()).toBe('svg');
    expect(img).not.toHaveAttribute('aria-hidden');
  });

  it('a planet without a label is decorative', () => {
    const { container } = render(<Planet color="gold" />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('svg')).not.toHaveAttribute('role');
  });

  it('reduced motion stills the thinking pulse on its first (full) frame', () => {
    const viaProp = render(<Planet color="sky" state="thinking" label="x" reducedMotion />);
    expect(animated(viaProp.container)).toHaveLength(1);
    expect(allStill(viaProp.container)).toBe(true);
    viaProp.unmount();

    const viaContext = render(
      <ReducedMotionProvider reduced>
        <Planet color="sky" state="thinking" label="x" />
      </ReducedMotionProvider>,
    );
    expect(allStill(viaContext.container)).toBe(true);
  });

  it('reducedMotion={false} overrides the context', () => {
    const { container } = render(
      <ReducedMotionProvider reduced>
        <Planet color="sky" state="thinking" label="x" reducedMotion={false} />
      </ReducedMotionProvider>,
    );
    expect(allStill(container)).toBe(false);
  });
});
