import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LINE_ICONS, LineIcon, type LineIconName } from '../src/icons/LineIcon';

// One set of icons, drawn by one hand: 18px grid, 1.6 stroke, round ends, the text's own colour.
const svgOf = (name: LineIconName) => {
  const { container, unmount } = render(<LineIcon name={name} />);
  const html = container.innerHTML;
  const svg = container.querySelector('svg');
  if (!svg) throw new Error(`no svg for ${name}`);
  unmount();
  return { svg, html };
};

const ARGS: Readonly<Record<string, number>> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
/** Where a path's segments end, walked from its commands (arc flags may be written together, as in a5 5 0 01). */
function points(d: string): [number, number][] {
  const out: [number, number][] = [];
  let x = 0;
  let y = 0;
  let start: [number, number] = [0, 0];
  for (const [, letter = '', rest = ''] of d.matchAll(/([a-z])([^a-z]*)/gi)) {
    const kind = letter.toLowerCase();
    const relative = letter === kind;
    const size = ARGS[kind] ?? 0;
    if (kind === 'z') [x, y] = start;
    const numbers: number[] = [];
    let left = rest;
    for (;;) {
      const flag = kind === 'a' && [3, 4].includes(numbers.length % 7);
      const next = (flag ? /^[\s,]*([01])/ : /^[\s,]*(-?(?:\d+\.?\d*|\.\d+))/).exec(left);
      if (!next) break;
      numbers.push(Number(next[1]));
      left = left.slice(next[0].length);
    }
    for (let i = 0; size > 0 && i + size <= numbers.length; i += size) {
      const [a = 0, b = 0] = numbers.slice(i + Math.max(0, size - 2), i + size);
      if (kind === 'h') x = relative ? x + a : a;
      else if (kind === 'v') y = relative ? y + a : a;
      else [x, y] = relative ? [x + a, y + b] : [a, b];
      if (kind === 'm' && i === 0) start = [x, y];
      out.push([x, y]);
    }
  }
  return out;
}

describe('LineIcon', () => {
  it('draws in the text colour, on the 18px grid, and stays out of the way of screen readers', () => {
    for (const name of LINE_ICONS) {
      const { svg } = svgOf(name);
      expect(svg, name).toHaveAttribute('aria-hidden', 'true');
      expect(svg, name).toHaveAttribute('viewBox', '0 0 18 18');
      expect(svg, name).toHaveAttribute('stroke', 'currentColor');
      // A dot is a line of no length, so the two icons made of dots draw them heavier.
      expect(svg, name).toHaveAttribute('stroke-width', name === 'more' || name === 'grip' ? '2.2' : '1.6');
      expect(svg, name).toHaveAttribute('stroke-linecap', 'round');
    }
  });

  it('gives two names one drawing only when they mean the same thing', () => {
    // The kinds of a step (shell, web) and the places of the app share the drawing of the thing itself.
    const names = new Map<string, string[]>();
    for (const name of LINE_ICONS) {
      const d = svgOf(name).svg.querySelector('path')?.getAttribute('d') ?? '';
      expect(d, name).toMatch(/^M/);
      names.set(d, [...(names.get(d) ?? []), name]);
    }
    expect([...names.values()].filter((n) => n.length > 1)).toEqual([['terminal', 'shell'], ['globe', 'web'], ['chart', 'usage']]);
  });

  it('keeps every point it draws to inside the grid', () => {
    for (const name of LINE_ICONS) {
      const d = svgOf(name).svg.querySelector('path')?.getAttribute('d') ?? '';
      for (const at of points(d)) for (const n of at) {
        expect(n, `${name} ${at}`).toBeGreaterThanOrEqual(0.8);
        expect(n, `${name} ${at}`).toBeLessThanOrEqual(17.2);
      }
    }
  });

  it('takes a size and a class', () => {
    const { container } = render(<LineIcon name="pin" size={14} className="mine" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('width', '14');
    expect(svg).toHaveClass('line-icon', 'mine');
  });

  it('replaced the pixel icons everywhere', () => {
    const files = (readdirSync(join(process.cwd(), 'src'), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(100);
    for (const file of files) expect(readFileSync(join(process.cwd(), 'src', file), 'utf8'), file).not.toMatch(/PixelIcon/);
  });
});
