import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { canvasPixels, frameTime } from '../src/planets/engine';
import { faceSize } from '../src/planets/painter';
import { botPlanetState } from '../src/planets/state';
import { NEUTRAL_HUE, PLANET_LOOKS } from '../src/planets/looks';
import { useHue } from '../src/planets/useHue';
import { BOT_AVATARS, type BotAvatar } from '../src/bridge';

// The painter's loop, on a graphics context that only counts. How planets look is checked by eye,
// on real screenshots; here: when they are drawn, and what happens when they cannot be.

interface Graphics {
  /** How many pictures were handed over, and how many moons the last one had. */
  pictures: number;
  moons: number;
  lost: boolean;
  /** The width of each picture, in the order they were drawn. */
  widths: number[];
  surfaces: EventTarget[];
}

let graphics: Graphics;

/** Just enough WebGL2: everything answers, the shaders link, and uniforms are read for the moons. */
function context(): unknown {
  const known: Record<string, unknown> = {
    isContextLost: () => graphics.lost,
    getExtension: () => null,
    getProgramParameter: () => true,
    getUniformLocation: (_program: unknown, name: string) => name,
    uniform1i: (at: string, value: number) => {
      if (at === 'moonCount') graphics.moons = value;
    },
  };
  return new Proxy(known, { get: (own, name: string) => own[name] ?? (/^[A-Z]/.test(name) ? name : () => ({})) });
}

beforeEach(() => {
  graphics = { pictures: 0, moons: 0, lost: false, widths: [], surfaces: [] };
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
  vi.stubGlobal('ImageBitmapRenderingContext', EventTarget);
  vi.stubGlobal(
    'OffscreenCanvas',
    class extends EventTarget {
      constructor(
        public width: number,
        public height: number,
      ) {
        super();
        graphics.surfaces.push(this);
      }
      getContext = context;
      transferToImageBitmap = () => {
        graphics.widths.push(this.width);
        return { close: () => undefined };
      };
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    transferFromImageBitmap: () => {
      graphics.pictures += 1;
    },
  } as unknown as null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** In short turns, so React shows each step before the next one, as it does in a real page. */
const wait = (ms: number) => {
  for (let at = 0; at < ms; at += 50) act(() => vi.advanceTimersByTime(50));
};
const picturesIn = (ms: number) => {
  const before = graphics.pictures;
  wait(ms);
  return graphics.pictures - before;
};
/** A fresh engine each time: whether planets can be drawn is kept for the whole page. */
const freshPlanet = async () => (await import('../src/planets/Planet')).Planet;

describe('the painter', () => {
  it('fades from the plain sphere to the first picture, then shows the canvas alone', async () => {
    const Planet = await freshPlanet();
    const { container } = render(<Planet color="sky" />);
    expect(container.querySelector('.planet-plain')).not.toBeNull();
    for (let i = 0; i < 20 && graphics.pictures === 0; i += 1) wait(50);
    // Both, while one fades into the other: no jump.
    expect(container.querySelector('.planet')).toHaveAttribute('data-arriving', 'true');
    expect(container.querySelector('.planet-plain')).not.toBeNull();
    wait(400);
    expect(container.querySelector('canvas')).not.toBeNull();
    expect(container.querySelector('.planet-plain')).toBeNull();
    expect(container.querySelector('.planet')).not.toHaveAttribute('data-arriving');
  });

  it('is drawn before it shows wherever its surface is known already, so a row that moves never blinks', async () => {
    const Planet = await freshPlanet();
    render(<Planet color="sky" id="b1" />);
    wait(600);
    const before = graphics.pictures;
    const { container } = render(<Planet color="sky" id="b1" />);
    expect(graphics.pictures).toBeGreaterThan(before);
    expect(container.querySelector('.planet-plain')).toBeNull();
    expect(container.querySelector('.planet')).not.toHaveAttribute('data-arriving');
  });

  it('puts the plain sphere back when the graphics are lost, and the canvas back with them', async () => {
    const Planet = await freshPlanet();
    const { container } = render(<Planet color="rose" state="waiting" label="Needs you" />);
    wait(600);
    graphics.lost = true;
    const lost = new Event('webglcontextlost', { cancelable: true });
    act(() => void graphics.surfaces[0]?.dispatchEvent(lost));
    // Only a cancelled loss is ever given back.
    expect(lost.defaultPrevented).toBe(true);
    expect(container.querySelector('canvas')).toBeNull();
    expect(container.querySelector('.planet-plain')).not.toBeNull();
    expect(container.querySelector('.planet')).toHaveAttribute('data-state', 'waiting');
    expect(picturesIn(1000)).toBe(0);

    graphics.lost = false;
    act(() => void graphics.surfaces[0]?.dispatchEvent(new Event('webglcontextrestored')));
    expect(picturesIn(1000)).toBeGreaterThan(0);
    expect(container.querySelector('canvas')).not.toBeNull();
    expect(container.querySelector('.planet-plain')).toBeNull();
  });

  it('gives every planet its first picture before any gets a second, the big ones first', async () => {
    const Planet = await freshPlanet();
    render(
      <>
        {[34, 80].flatMap((size) =>
          BOT_AVATARS.map((color) => <Planet key={`${size}${color}`} id={color} color={color} size={size} state="thinking" label="Working" />),
        )}
      </>,
    );
    wait(1000);
    // A big planet's surface serves the same bot's small one, so each is drawn once.
    expect(graphics.widths.slice(0, 16).filter((w) => w === canvasPixels(80, 1))).toHaveLength(8);
    expect(graphics.widths.slice(0, 16).filter((w) => w === canvasPixels(34, 1))).toHaveLength(8);
    expect(graphics.widths[0]).toBe(canvasPixels(80, 1));
  });

  it('stops while the window is hidden and goes on when it is back', async () => {
    const Planet = await freshPlanet();
    render(<Planet color="sky" size={80} state="thinking" label="Working" />);
    wait(200);
    expect(picturesIn(1000)).toBeGreaterThan(5);
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(vi.getTimerCount()).toBe(0);
    expect(picturesIn(5000)).toBe(0);
    seen.mockReturnValue('visible');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(picturesIn(1000)).toBeGreaterThan(5);
  });

  it('draws a planet that does not move once, and again only when it changes', async () => {
    const Planet = await freshPlanet();
    const { rerender } = render(<Planet color="sky" reducedMotion />);
    wait(500);
    expect(graphics.pictures).toBe(1);
    expect(picturesIn(5000)).toBe(0);
    rerender(<Planet color="sky" state="waiting" label="Needs you" reducedMotion />);
    expect(picturesIn(1000)).toBe(1);
  });

  it('draws one moon per helper from 40 pixels up, and none on a smaller planet', async () => {
    const Planet = await freshPlanet();
    const { rerender } = render(<Planet color="sky" size={40} moons={3} reducedMotion />);
    wait(500);
    expect(graphics.moons).toBe(3);
    rerender(<Planet color="sky" size={34} moons={3} reducedMotion />);
    wait(500);
    expect(graphics.moons).toBe(0);
  });
});

describe('what a picture costs', () => {
  it('draws a big or fast planet more often than a small slow one, 10 to 40 times a second', () => {
    expect(frameTime(34, 0.12, false)).toBe(100);
    expect(frameTime(400, 0.75, false)).toBe(25);
    expect(frameTime(160, 0.12, false)).toBeLessThan(frameTime(80, 0.12, false));
    expect(frameTime(24, 0, true)).toBe(25);
  });

  it('draws small planets at twice the size so their edge stays clean, and no picture past 512', () => {
    expect(canvasPixels(34, 1)).toBe(68);
    expect(canvasPixels(80, 2)).toBe(160);
    expect(canvasPixels(400, 3)).toBe(512);
  });

  it('keeps a surface only as detailed as the planet is wide', () => {
    expect([68, 160, 400].map(faceSize)).toEqual([64, 128, 256]);
  });
});

describe('a bot’s state and hue', () => {
  it('reads the words the app uses for a bot, and rests on one it does not know', () => {
    expect(['idle', 'thinking', 'waiting', 'error', 'something new'].map(botPlanetState)).toEqual(['idle', 'thinking', 'waiting', 'error', 'idle']);
    // Stopped, whatever stopped it.
    expect(['limit', 'paused'].map(botPlanetState)).toEqual(['error', 'error']);
  });

  it('tints the element it is given, and goes back to neutral without a bot', () => {
    const Tinted = ({ avatar }: { avatar: BotAvatar | null }) => <section ref={useHue(avatar)} />;
    const { container, rerender } = render(<Tinted avatar="violet" />);
    const hue = () => (container.firstChild as HTMLElement).style.getPropertyValue('--hue');
    expect(hue()).toBe(PLANET_LOOKS.violet.hue);
    rerender(<Tinted avatar={null} />);
    expect(hue()).toBe(NEUTRAL_HUE);
  });
});
