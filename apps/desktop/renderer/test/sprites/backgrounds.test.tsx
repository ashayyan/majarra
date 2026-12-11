import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SaduBand, Starfield } from '../../src/sprites';
import { animated, one } from './helpers';

const opacities = (root: ParentNode) =>
  Array.from(root.querySelectorAll('rect[fill-opacity]')).map((r) => Number(r.getAttribute('fill-opacity')));

describe('SaduBand (BRAND.md §5)', () => {
  it('tiles the 8x8 Sadu motif at a whole-number scale', () => {
    const { container } = render(<SaduBand scale={4} />);
    const band = container.firstElementChild as SVGElement;
    expect(band).toHaveClass('sprite', 'sprite-sadu');
    expect(band.getAttribute('shape-rendering')).toBe('crispEdges');
    expect(band.getAttribute('height')).toBe('32');
    const pattern = one(band, 'pattern');
    expect(pattern.getAttribute('width')).toBe('32');
    expect(pattern.getAttribute('height')).toBe('32');
    expect(pattern.getAttribute('patternUnits')).toBe('userSpaceOnUse');
    const sizes = new Set(Array.from(pattern.querySelectorAll('rect')).map((r) => r.getAttribute('width')));
    expect([...sizes]).toEqual(['4']);
  });

  it('uses gold and ember at 55-70% opacity', () => {
    const { container } = render(<SaduBand />);
    const fills = new Set(Array.from(container.querySelectorAll('pattern rect')).map((r) => r.getAttribute('fill')));
    expect([...fills].sort()).toEqual(['var(--ember)', 'var(--gold)']);
    for (const o of opacities(container)) {
      expect(o).toBeGreaterThanOrEqual(0.55);
      expect(o).toBeLessThanOrEqual(0.7);
    }
  });

  it('rows sets the band height in whole tiles', () => {
    const { container } = render(<SaduBand scale={3} rows={2} />);
    expect(container.firstElementChild).toHaveAttribute('height', '48');
  });

  it('is decorative and still', () => {
    const { container } = render(<SaduBand />);
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    expect(animated(container)).toHaveLength(0);
  });

  it('gives each band its own pattern id', () => {
    const { container } = render(
      <>
        <SaduBand />
        <SaduBand />
      </>,
    );
    const ids = Array.from(container.querySelectorAll('pattern')).map((p) => p.id);
    expect(new Set(ids).size).toBe(2);
    const uses = Array.from(container.querySelectorAll('svg > rect')).map((r) => r.getAttribute('fill'));
    expect(uses).toEqual(ids.map((id) => `url(#${id})`));
  });
});

describe('Starfield (BRAND.md §5)', () => {
  it('is a decorative background layer of a 16-pixel star tile', () => {
    const { container } = render(<Starfield scale={4} />);
    const layer = container.firstElementChild as SVGElement;
    expect(layer).toHaveClass('sprite', 'sprite-starfield');
    expect(layer).toHaveAttribute('aria-hidden', 'true');
    expect(layer.getAttribute('shape-rendering')).toBe('crispEdges');
    const pattern = one(layer, 'pattern');
    expect(pattern.getAttribute('width')).toBe('64');
    const rects = pattern.querySelectorAll('rect');
    expect(rects.length).toBeGreaterThan(0);
    expect(rects.length).toBeLessThanOrEqual(4); // sparse
    for (const r of Array.from(rects)) expect(r.getAttribute('width')).toBe('4');
  });

  it('keeps every star under 20% opacity', () => {
    const { container } = render(<Starfield />);
    const all = opacities(container);
    expect(all.length).toBeGreaterThan(0);
    for (const o of all) expect(o).toBeLessThan(0.2);
  });

  it('does not animate', () => {
    const { container } = render(<Starfield />);
    expect(animated(container)).toHaveLength(0);
  });
});
