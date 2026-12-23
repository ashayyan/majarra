import type { PlanetColor } from './looks';
import { PLANET_LOOKS } from './looks';
import { FRAGMENT, MAX_MOONS, VERTEX } from './shader';

export type PlanetState = 'idle' | 'thinking' | 'waiting' | 'error';

/** One planet on screen. The component owns it and changes its fields; the loop only reads them. */
export interface PlanetView {
  readonly canvas: HTMLCanvasElement;
  /** Views with the same key turn together: a bot looks the same in the sidebar and in its chat. */
  key: string;
  color: PlanetColor;
  state: PlanetState;
  moons: number;
  /** CSS pixels. */
  size: number;
  still: boolean;
  /** Where the light comes from, in the canvas plane, y up. The sky points it at the person. */
  sun: readonly [number, number];
}

interface Motion {
  spin: number;
  speed: number;
  eclipse: number;
  rest: number;
  moons: number;
  stepped: number;
}

const SPEED = { idle: 0.12, thinking: 0.75, waiting: 0.12, error: 0 } as const;
/** A slow turn needs few frames; a bot at work or changing state gets the full rate. */
const BUSY_FRAME_MS = 25;
const IDLE_FRAME_MS = 80;
const MAX_PIXELS = 512;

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

const rgb = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** Draws one planet at a time into a hidden canvas; null where WebGL or bitmaps are missing. */
class Painter {
  readonly #canvas: OffscreenCanvas;
  readonly #gl: WebGLRenderingContext;
  readonly #at: Record<string, WebGLUniformLocation | null> = {};

  private constructor(canvas: OffscreenCanvas, gl: WebGLRenderingContext, program: WebGLProgram) {
    this.#canvas = canvas;
    this.#gl = gl;
    for (const name of ['spin', 'seed', 'surface', 'ring', 'eclipse', 'rest', 'px', 'moonCount', 'deep', 'light', 'sun', 'moons']) {
      this.#at[name] = gl.getUniformLocation(program, name);
    }
  }

  static create(): Painter | null {
    if (typeof OffscreenCanvas === 'undefined' || typeof ImageBitmapRenderingContext === 'undefined') return null;
    try {
      const canvas = new OffscreenCanvas(64, 64);
      const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false });
      if (!gl) return null;
      const program = gl.createProgram();
      for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
        const shader = gl.createShader(kind);
        if (!shader) return null;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const p = gl.getAttribLocation(program, 'p');
      gl.enableVertexAttribArray(p);
      gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
      return new Painter(canvas, gl, program);
    } catch {
      return null;
    }
  }

  get lost(): boolean {
    return this.#gl.isContextLost();
  }

  paint(view: PlanetView, m: Motion, pixels: number): void {
    const gl = this.#gl;
    const at = this.#at;
    const look = PLANET_LOOKS[view.color];
    if (this.#canvas.width !== pixels) this.#canvas.width = this.#canvas.height = pixels;
    gl.viewport(0, 0, pixels, pixels);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(at['spin'] ?? null, m.spin);
    gl.uniform1f(at['seed'] ?? null, look.seed);
    gl.uniform1f(at['surface'] ?? null, look.surface);
    gl.uniform1f(at['ring'] ?? null, look.ring ? 1 : 0);
    gl.uniform1f(at['eclipse'] ?? null, m.eclipse);
    gl.uniform1f(at['rest'] ?? null, m.rest);
    gl.uniform1f(at['px'] ?? null, 2.4 / pixels);
    gl.uniform3fv(at['deep'] ?? null, rgb(look.deep));
    gl.uniform3fv(at['light'] ?? null, rgb(look.light));
    gl.uniform2f(at['sun'] ?? null, view.sun[0], view.sun[1]);
    const places = moonPlaces(m, look.ring);
    gl.uniform1f(at['moonCount'] ?? null, places.length / 4);
    if (places.length > 0) gl.uniform4fv(at['moons'] ?? null, places);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const bitmap = this.#canvas.transferToImageBitmap();
    const target = view.canvas.getContext('bitmaprenderer');
    if (target) target.transferFromImageBitmap(bitmap);
    else bitmap.close();
  }
}

const views = new Map<PlanetView, { due: number; visible: boolean }>();
const motions = new Map<string, Motion>();
let painter: Painter | null | undefined;
let frame = 0;
let watcher: IntersectionObserver | null = null;

function getPainter(): Painter | null {
  if (painter === undefined || painter?.lost) painter = Painter.create();
  return painter;
}

/** Whether planets can be drawn here at all; when not, the component shows its plain sphere. */
export const canDraw = (): boolean => getPainter() !== null;

const byCanvas = (canvas: Element) => [...views].find(([view]) => view.canvas === canvas)?.[1];

function draw(view: PlanetView, now: number): void {
  const p = getPainter();
  if (!p) return;
  let m: Motion;
  if (view.still) {
    m = settled(view.color, view.state, view.moons);
  } else {
    m = motions.get(view.key) ?? settled(view.color, view.state, view.moons);
    motions.set(view.key, m);
    if (m.stepped !== now) {
      if (m.stepped > 0) step(m, view.state, view.moons, Math.min(0.1, (now - m.stepped) / 1000));
      m.stepped = now;
    }
  }
  const pixels = Math.min(MAX_PIXELS, Math.round(view.size * Math.min(2, window.devicePixelRatio || 1)));
  if (pixels > 0) p.paint(view, m, pixels);
}

function changing(view: PlanetView): boolean {
  const m = motions.get(view.key);
  if (!m || view.state === 'thinking') return true;
  const want = settled(view.color, view.state, view.moons);
  return Math.abs(m.eclipse - want.eclipse) > 0.01 || Math.abs(m.rest - want.rest) > 0.01 || Math.abs(m.moons - want.moons) > 0.01;
}

function loop(now: number): void {
  frame = 0;
  let moving = false;
  for (const [view, seen] of views) {
    if (view.still) continue;
    moving = true;
    if (!seen.visible || now < seen.due) continue;
    draw(view, now);
    seen.due = now + (changing(view) ? BUSY_FRAME_MS : IDLE_FRAME_MS) - 4;
  }
  if (moving) schedule();
}

function schedule(): void {
  // requestAnimationFrame already stops in a hidden or minimised window.
  if (frame === 0) frame = requestAnimationFrame(loop);
}

/** Puts a planet on screen; the answer takes it off again. */
export function addPlanet(view: PlanetView): () => void {
  if (!canDraw()) return () => undefined;
  if (!watcher && typeof IntersectionObserver !== 'undefined') {
    watcher = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const seen = byCanvas(entry.target);
        if (seen) seen.visible = entry.isIntersecting;
      }
    });
  }
  views.set(view, { due: 0, visible: true });
  watcher?.observe(view.canvas);
  draw(view, performance.now());
  schedule();
  return () => {
    views.delete(view);
    watcher?.unobserve(view.canvas);
  };
}

/** Draws a planet now: after its state changed while motion is off, or after a resize. */
export function refreshPlanet(view: PlanetView): void {
  if (!views.has(view)) return;
  draw(view, performance.now());
  schedule();
}
