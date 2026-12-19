import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Planet, PLANET_COLORS, ReducedMotionProvider } from '../../src/sprites';
import { allStill, animated, one } from './helpers';

describe('Planet sprite (Ember characters)', () => {
  it('has the five planet colours in brand order', () => {
    expect(PLANET_COLORS).toEqual(['sky', 'oasis', 'rose', 'gold', 'ember']);
  });

  it.each([2, 3, 4] as const)('renders an engraved sphere in a 24x24 frame at x%i', (scale) => {
    const { container } = render(<Planet color="sky" scale={scale} />);
    const svg = one(container, 'svg');
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('width')).toBe(String(24 * scale));
    // Vector art: no crispEdges pixel scaling.
    expect(svg.getAttribute('shape-rendering')).not.toBe('crispEdges');
    const body = one(svg, '[data-part="body"] circle');
    expect(body.getAttribute('cx')).toBe('12');
    expect(body.getAttribute('cy')).toBe('12');
    expect(Number(body.getAttribute('r'))).toBeGreaterThan(5);
  });

  it.each(PLANET_COLORS)('%s is shaded with base, light and dark art tokens (terminator + stipple)', (color) => {
    const { container } = render(<Planet color={color} />);
    const fills = new Set(
      Array.from(container.querySelectorAll('[data-part="body"] [fill]')).map((r) => r.getAttribute('fill')),
    );
    expect(fills).toContain(`var(--art-${color})`);
    expect(fills).toContain(`var(--art-${color}-hi)`);
    expect(fills).toContain(`var(--art-${color}-lo)`);
  });

  it('lights from the top-left: a hi-lit dome and a low-lit terminator', () => {
    const { container } = render(<Planet color="oasis" />);
    const hi = one(container, '[data-part="body"] ellipse');
    expect(hi.getAttribute('fill')).toBe('var(--art-oasis-hi)');
    expect(Number(hi.getAttribute('cx'))).toBeLessThan(12);
    expect(Number(hi.getAttribute('cy'))).toBeLessThan(12);
    const terminator = Array.from(container.querySelectorAll('[data-part="body"] path')).find(
      (p) => p.getAttribute('fill') === 'var(--art-oasis-lo)',
    );
    expect(terminator).toBeTruthy();
  });

  it('a dark face aperture with two eye lights sits in every body', () => {
    const { container } = render(<Planet color="rose" />);
    const face = one(container, '.planet-face');
    const aperture = one(face, 'rect');
    expect(aperture.getAttribute('fill')).toBe('var(--art-ink)');
    const eyes = face.querySelectorAll('circle[fill="var(--art-canopus)"]');
    expect(eyes).toHaveLength(2);
  });

  it('each colour is a different character: every one carries its own ornament', () => {
    const shapes = PLANET_COLORS.map((color) => {
      const { container, unmount } = render(<Planet color={color} />);
      const ornament = container.querySelector('[data-part="ornament"], [data-part="ring"]');
      expect(ornament, color).not.toBeNull();
      const html = ornament?.innerHTML ?? '';
      unmount();
      return html;
    });
    expect(new Set(shapes).size).toBe(PLANET_COLORS.length);
  });

  it('ember alone carries the tilted ring; the others ride the rim', () => {
    for (const color of PLANET_COLORS) {
      const { container, unmount } = render(<Planet color={color} />);
      expect(container.querySelector('[data-part="ring"]') !== null, color).toBe(color === 'ember');
      if (color !== 'ember') expect(container.querySelector('[data-part="ornament"]'), color).not.toBeNull();
      unmount();
    }
  });

  it.each([
    ['idle', 'glance'],
    ['thinking', 'orbit'],
    ['waiting', null],
    ['error', null],
  ] as const)('state %s: class, data-state and motion', (state, motion) => {
    const { container } = render(<Planet color="sky" state={state} label="x" />);
    const svg = one(container, 'svg');
    expect(svg).toHaveClass('sprite-planet', `sprite-planet--${state}`);
    expect(svg).toHaveAttribute('data-state', state);
    expect(animated(container).map((el) => el.getAttribute('data-motion'))).toEqual(motion ? [motion] : []);
  });

  it('idle gives the eyes their own blink group; other states never blink', () => {
    const { container } = render(<Planet color="sky" state="idle" label="x" />);
    const eyes = one(container, '.planet-eyes');
    expect(eyes.getAttribute('data-motion')).toBe('blink');
    // The blink is scoped to the eyes: the face aperture stays outside it.
    expect(eyes.querySelector('rect')).toBeNull();
    for (const state of ['thinking', 'waiting', 'error'] as const) {
      const { container: c, unmount } = render(<Planet color="sky" state={state} label="x" />);
      expect(c.querySelector('.planet-eyes')?.getAttribute('data-motion') ?? null).toBeNull();
      unmount();
    }
  });

  it('thinking spins the bead group only: body, eyes and ornaments never rotate', () => {
    const { container } = render(<Planet color="oasis" state="thinking" label="x" />);
    const animated = container.querySelector('[data-motion="orbit"]') as Element;
    expect(animated).not.toBeNull();
    expect(animated.querySelector('[data-part="halo"]')).not.toBeNull();
    // The animated wrapper holds no body, face, eyes or ornament — those stay fixed.
    expect(animated.querySelector('[data-part="body"]')).toBeNull();
    expect(animated.querySelector('[data-part="ornament"], [data-part="ring"]')).toBeNull();
    expect(animated.querySelector('.planet-face, .planet-eyes')).toBeNull();
    expect(animated.contains(one(container, '[data-part="body"]'))).toBe(false);
  });

  it('thinking shows travelling beads, waiting and error a still bright outline', () => {
    const { container: think } = render(<Planet color="sky" state="thinking" label="x" />);
    const thinkHalo = one(think, '[data-part="halo"]');
    expect(thinkHalo.tagName.toLowerCase()).toBe('g');
    expect(thinkHalo.querySelectorAll('circle').length).toBeGreaterThanOrEqual(3);
    expect(thinkHalo.getAttribute('fill')).toBe('var(--gold)');

    for (const [state, stroke] of [
      ['waiting', 'var(--gold)'],
      ['error', 'var(--ember)'],
    ] as const) {
      const { container, unmount } = render(<Planet color="sky" state={state} label="x" />);
      const halo = one(container, '[data-part="halo"]');
      expect(halo.tagName.toLowerCase()).toBe('circle');
      expect(halo.getAttribute('stroke')).toBe(stroke);
      unmount();
    }
  });

  it('waiting holds a solid ring, error a dashed one (shape, not only colour)', () => {
    const dash = (state: 'waiting' | 'error') => {
      const { container, unmount } = render(<Planet color="sky" state={state} label="x" />);
      const d = one(container, '[data-part="halo"]').getAttribute('stroke-dasharray');
      unmount();
      return d;
    };
    expect(dash('waiting')).toBeNull();
    expect(dash('error')).not.toBeNull();
  });

  it('the error state lays a furrow over the face', () => {
    const { container } = render(<Planet color="sky" state="error" label="x" />);
    expect(container.querySelector('.planet-furrow')).not.toBeNull();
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

  it('reduced motion stills the thinking beads', () => {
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
