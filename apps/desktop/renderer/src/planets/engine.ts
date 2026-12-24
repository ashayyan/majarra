import { PLANET_LOOKS, type PlanetColor, type PlanetSkin } from './looks';
import { Painter } from './painter';
import { MAX_MOONS } from './shader';

export type PlanetState = 'idle' | 'thinking' | 'waiting' | 'error';

/** One planet on screen. The component owns it and changes its fields; the loop only reads them. */
export interface PlanetView {
  readonly canvas: HTMLCanvasElement;
  /** Views with the same key turn together: a bot looks the same in the sidebar and in its chat. */
  key: string;
  color: PlanetColor;
  skin: PlanetSkin | null;
  state: PlanetState;
  moons: number;
  /** CSS pixels. */
  size: number;
  still: boolean;
  /** Where the light comes from, in the canvas plane, y up. The sky points it at the person. */
  sun: readonly [number, number];
  /** Called after the first picture, so the plain sphere under it can go. `early`: before anything was on screen. */
  onDrawn?: (early: boolean) => void;
}

interface Motion {
  spin: number;
  speed: number;
  eclipse: number;
  rest: number;
  moons: number;
  stepped: number;
}

/** Radians a second (docs/STYLE.md, "Planets"). */
const SPEED = { idle: 0.12, thinking: 0.75, waiting: 0.12, error: 0 } as const;
/** 40 frames a second at most; a slow or small planet needs fewer to look as smooth. */
const FRAME_MS = 25;
const SLOWEST_FRAME_MS = 100;
/** How far a planet's middle may move between two frames, in device pixels. */
const STEP_PIXELS = 0.35;
const MAX_PIXELS = 512;
/** Below this many CSS pixels a moon is a speck of dust, so it is left out. */
const MOONS_FROM = 40;
/** Painting gets one part in this many of the page's time: on a slow graphics chip planets drop frames, scrolling does not. */
const SHARE = 7;
/** While some planets still wait for their first picture, painting gets a bigger part. */
const FIRST_SHARE = 3;
/** What planets put on screen may cost at once before the rest wait for the next frame, in milliseconds. */
const EARLY_MS = 8;
/** Drawn at twice the size below this many device pixels, so edges and rings stay clean. */
const FINE_BELOW = 96;

/** How a planet moves from one state to the next. Pure, so it is tested without a canvas. */
export function step(m: Motion, state: PlanetState, moons: number, dt: number): void {
  const ease = (rate: number) => Math.min(1, dt * rate);
  m.speed += (SPEED[state] - m.speed) * ease(2);
  m.eclipse += ((state === 'waiting' ? 1 : 0) - m.eclipse) * ease(3);
  m.rest += ((state === 'error' ? 1 : 0) - m.rest) * ease(3);
  m.moons += (Math.min(MAX_MOONS, moons) - m.moons) * ease(3);
  m.spin += m.speed * dt;
}

/** Where a planet rests in this state: its first frame, and every frame when motion is off. */
export function settled(color: PlanetColor, state: PlanetState, moons: number): Motion {
  return {
    spin: PLANET_LOOKS[color].seed,
    speed: SPEED[state],
    eclipse: state === 'waiting' ? 1 : 0,
    rest: state === 'error' ? 1 : 0,
    moons: Math.min(MAX_MOONS, moons),
    stepped: 0,
  };
}

/** Moon i's place: x and y in the shader's -1..1 frame, depth (front is positive), opacity. */
export function moonPlaces(m: Pick<Motion, 'spin' | 'moons'>, ring: boolean): number[] {
  const out: number[] = [];
  const count = Math.min(MAX_MOONS, Math.ceil(m.moons - 0.02));
  const reach = ring ? 0.93 : 0.86;
  for (let i = 0; i < count; i += 1) {
    const a = m.spin * 1.5 + (i * Math.PI * 2) / Math.max(1, Math.round(m.moons));
    out.push(Math.cos(a) * reach, -Math.sin(a) * reach * 0.36, Math.sin(a), Math.min(1, m.moons - i));
  }
  return out;
}

/** The "Twin moons" skin: a close pair on a steeper path, in the planet's own colour. */
function twinMoons(spin: number): number[] {
  return [0, 0.5].flatMap((gap) => {
    const a = spin * 0.9 + 2.2 + gap;
    return [Math.cos(a) * 0.62, Math.sin(a) * 0.82, Math.sin(a + 1.1), -1];
  });
}

/** Milliseconds a picture can stay up: as long as the planet has barely moved. */
export function frameTime(pixels: number, speed: number, changing: boolean): number {
  if (changing) return FRAME_MS;
  const radius = pixels * 0.33;
  const time = (STEP_PIXELS * 1000) / Math.max(0.001, speed * radius);
  return Math.min(SLOWEST_FRAME_MS, Math.max(FRAME_MS, time));
}

/** The canvas behind a planet, in device pixels. */
export function canvasPixels(size: number, ratio: number): number {
  const real = Math.round(size * Math.min(2, Math.max(1, ratio)));
  return Math.min(MAX_PIXELS, real < FINE_BELOW ? real * 2 : real);
}

// ---------- Whether planets can be drawn ----------

let painter: Painter | null | undefined;
let drawable = false;
const listeners = new Set<() => void>();

function setDrawable(next: boolean): void {
  if (drawable === next) return;
  drawable = next;
  for (const tell of listeners) tell();
}

function start(): void {
  try {
    painter = new Painter(
      () => setDrawable(false),
      // The old programs and surfaces went with the context: begin again.
      () => start(),
    );
  } catch {
    painter = null;
  }
  poll();
}

/** Waits for the shaders without holding up the page. */
function poll(): void {
  const ready = painter?.ready() ?? false;
  if (ready === null) setTimeout(poll, 30);
  else setDrawable(ready && painter?.lost === false);
}

/** Whether planets are drawn right now; when not, the component shows its plain sphere. */
export const canDraw = (): boolean => drawable;

/** Tells `onChange` when canDraw() changes: shaders ready, graphics lost, graphics back. */
export function onDrawable(onChange: () => void): () => void {
  listeners.add(onChange);
  if (painter === undefined) {
    painter = null;
    // After the page's first paint: making a graphics context must not hold up the window.
    if (typeof OffscreenCanvas !== 'undefined') requestAnimationFrame(() => setTimeout(start, 0));
  }
  return () => listeners.delete(onChange);
}

// ---------- The loop ----------

interface Seen {
  due: number;
  visible: boolean;
  drawn: boolean;
}

const views = new Map<PlanetView, Seen>();
const motions = new Map<string, Motion>();
let frame = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let watcher: IntersectionObserver | null = null;
let ratio = 1;
/** No picture before this: the last ones cost too much to go on at once. */
let breather = 0;
/** Spent since the last frame on planets drawn as they came on screen. */
let early = 0;

const hidden = () => document.visibilityState === 'hidden';
const pixelsOf = (view: PlanetView) => canvasPixels(view.size, ratio);

function motionOf(view: PlanetView, now: number): Motion {
  if (view.still) return settled(view.color, view.state, view.moons);
  let m = motions.get(view.key);
  if (!m) motions.set(view.key, (m = settled(view.color, view.state, view.moons)));
  if (m.stepped !== now) {
    if (m.stepped > 0) step(m, view.state, view.moons, Math.min(0.1, Math.max(0, now - m.stepped) / 1000));
    m.stepped = now;
  }
  return m;
}

function draw(view: PlanetView, seen: Seen, now: number, early = false): void {
  const pixels = pixelsOf(view);
  if (!painter || !drawable || pixels <= 0) return;
  const m = motionOf(view, now);
  const moons = view.size < MOONS_FROM ? [] : moonPlaces(m, PLANET_LOOKS[view.color].ring);
  if (view.skin === 'skin_moons') moons.push(...twinMoons(m.spin));
  const bitmap = painter.paint({ ...m, color: view.color, skin: view.skin, sun: view.sun, moons, pixels });
  if (!bitmap) return;
  const target = view.canvas.getContext('bitmaprenderer');
  if (target) target.transferFromImageBitmap(bitmap);
  else bitmap.close();
  if (!seen.drawn) {
    seen.drawn = true;
    view.onDrawn?.(early);
  }
}

function changing(view: PlanetView): boolean {
  const m = motions.get(view.key);
  if (!m) return true;
  const want = settled(view.color, view.state, view.moons);
  return (
    Math.abs(m.eclipse - want.eclipse) > 0.01 ||
    Math.abs(m.rest - want.rest) > 0.01 ||
    Math.abs(m.moons - want.moons) > 0.01 ||
    Math.abs(m.speed - want.speed) > 0.01
  );
}

/** When this planet needs its next picture; never, once it has come to rest. */
function nextDue(view: PlanetView, now: number): number {
  if (view.still) return Infinity;
  const busy = changing(view);
  if (!busy && SPEED[view.state] === 0) return Infinity;
  const speed = SPEED[view.state] * (view.moons > 0 && view.size >= MOONS_FROM ? 2 : 1);
  return now + frameTime(view.size * ratio, speed, busy);
}

function loop(now: number): void {
  frame = 0;
  early = 0;
  if (!painter || !drawable || hidden()) return;
  if (now < breather) {
    schedule(breather - now);
    return;
  }
  const from = performance.now();
  const shown = [...views].filter(([, seen]) => seen.visible);
  // First pictures come before second ones, and the big planets first: their surface serves the small ones too.
  const fresh = shown.filter(([view, seen]) => !seen.drawn && pixelsOf(view) > 0).sort(([a], [b]) => b.size - a.size);
  let next = Infinity;
  let baked = false;
  for (const [view, seen] of fresh.length > 0 ? fresh : shown) {
    // Half a screen refresh early is on time.
    if (now >= seen.due - 8) {
      // Surfaces are drawn one a frame, so opening a screen full of new bots never drops one.
      const bake = painter.needsBake(view.color, view.skin, pixelsOf(view));
      if (bake && baked) {
        next = now;
        continue;
      }
      baked ||= bake;
      draw(view, seen, now);
      seen.due = nextDue(view, now);
    }
    next = Math.min(next, fresh.length > 0 ? now : seen.due);
  }
  breather = now + (performance.now() - from) * (fresh.length > 0 ? FIRST_SHARE : SHARE);
  if (next !== Infinity) schedule(Math.max(next, breather) - now);
}

/** Asks for the next frame, or sleeps until one is needed. Nothing runs while the window is hidden. */
function schedule(wait = 0): void {
  if (frame !== 0 || hidden() || !drawable || views.size === 0) return;
  clearTimeout(timer);
  timer = undefined;
  if (wait <= 20) frame = requestAnimationFrame(loop);
  else {
    timer = setTimeout(() => {
      timer = undefined;
      if (frame === 0) frame = requestAnimationFrame(loop);
    }, wait - 12);
  }
}

function rest(): void {
  if (frame !== 0) cancelAnimationFrame(frame);
  frame = 0;
  clearTimeout(timer);
  timer = undefined;
}

let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  document.addEventListener('visibilitychange', () => {
    if (hidden()) rest();
    else schedule();
  });
  // Another screen or zoom level: every planet, resting ones too, is drawn again at its new size.
  window.addEventListener('resize', () => {
    if (window.devicePixelRatio === ratio) return;
    ratio = window.devicePixelRatio || 1;
    for (const seen of views.values()) seen.due = 0;
    schedule();
  });
  if (typeof IntersectionObserver === 'undefined') return;
  watcher = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      for (const [view, seen] of views) if (view.canvas === entry.target) seen.visible = entry.isIntersecting;
    }
    schedule();
  });
}

/** Puts a planet on screen; the answer takes it off again. */
export function addPlanet(view: PlanetView): () => void {
  if (!drawable) return () => undefined;
  listen();
  ratio = window.devicePixelRatio || 1;
  views.set(view, { due: 0, visible: true, drawn: false });
  watcher?.observe(view.canvas);
  schedule();
  return () => {
    views.delete(view);
    watcher?.unobserve(view.canvas);
    // Its motion stays, a few numbers per bot, so a planet that moves in the page turns on from where it was.
    if (views.size === 0) rest();
  };
}

/**
 * Draws a planet again soon: its state, size or light changed. One that just came on screen is drawn
 * at once if its surface is known already, so nothing else is ever seen in its place.
 */
export function refreshPlanet(view: PlanetView): void {
  const seen = views.get(view);
  if (!seen) return;
  seen.due = 0;
  const pixels = pixelsOf(view);
  if (!seen.drawn && painter && drawable && !hidden() && pixels > 0 && early < EARLY_MS && !painter.needsBake(view.color, view.skin, pixels)) {
    const now = performance.now();
    draw(view, seen, now, true);
    if (seen.drawn) seen.due = nextDue(view, now);
    early += performance.now() - now;
  }
  schedule();
}
