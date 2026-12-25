import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { moonPlaces, settled, step, type PlanetState } from '../src/planets/engine';
import { PLANET_LOOKS } from '../src/planets/looks';
import { Planet } from '../src/planets/Planet';
import { BOT_AVATARS } from '../src/bridge';

const run = (from: PlanetState, to: PlanetState, moons: number, seconds: number) => {
  const m = settled('sky', from, 0);
  for (let t = 0; t < seconds; t += 0.025) step(m, to, moons, 0.025);
  return m;
};

describe('how a planet moves', () => {
  it('turns faster at work than at rest, and not at all once it stopped', () => {
    const idle = run('idle', 'idle', 0, 4);
    const working = run('idle', 'thinking', 0, 4);
    expect(working.spin - PLANET_LOOKS.sky.seed).toBeGreaterThan(3 * (idle.spin - PLANET_LOOKS.sky.seed));
    expect(run('thinking', 'error', 0, 6).speed).toBeLessThan(0.01);
  });

  it('goes into eclipse when the bot needs the person, and out of it after', () => {
    expect(run('idle', 'waiting', 0, 3).eclipse).toBeGreaterThan(0.99);
    expect(run('waiting', 'thinking', 0, 3).eclipse).toBeLessThan(0.01);
  });

  it('has one moon per helper, six at most', () => {
    const places = (moons: number) => moonPlaces(settled('sky', 'thinking', moons), false).length / 4;
    expect([0, 1, 3, 6, 50].map(places)).toEqual([0, 1, 3, 6, 6]);
  });

  it('fades a new moon in instead of popping it', () => {
    const m = settled('sky', 'thinking', 0);
    step(m, 'thinking', 1, 0.05);
    const [, , , opacity] = moonPlaces(m, false);
    expect(opacity).toBeGreaterThan(0);
    expect(opacity).toBeLessThan(1);
  });
});

describe('Planet', () => {
  it('gives each of the eight bots its own hue', () => {
    expect(new Set(BOT_AVATARS.map((c) => PLANET_LOOKS[c].hue)).size).toBe(8);
  });

  it('says its state in words, and shows a still planet where WebGL is missing', () => {
    render(<Planet color="rose" state="waiting" label="Needs you" />);
    const planet = screen.getByRole('img', { name: 'Needs you' });
    expect(planet).toHaveAttribute('data-state', 'waiting');
    expect(planet.querySelector('.planet-plain')).not.toBeNull();
  });

  it('looks like itself without WebGL too: a still picture for every bot, another when it needs the person', () => {
    const picture = (color: (typeof BOT_AVATARS)[number], waiting: boolean) => {
      const { container } = render(waiting ? <Planet color={color} state="waiting" label="Needs you" /> : <Planet color={color} />);
      return container.querySelector<HTMLElement>('.planet-plain')?.style.backgroundImage ?? '';
    };
    const all = BOT_AVATARS.flatMap((color) => [picture(color, false), picture(color, true)]);
    for (const url of all) expect(url).toMatch(/\.webp/);
    expect(new Set(all).size).toBe(16);
  });

  it('is hidden from screen readers when the name beside it already says everything', () => {
    const { container } = render(<Planet color="sky" />);
    expect(container.querySelector('.planet')).toHaveAttribute('aria-hidden', 'true');
  });
});
