import { PLANET_LOOKS, SURFACES, type PlanetColor, type PlanetSkin } from './looks';
import { BAKE, DRAW, VERTEX } from './shader';

/** One frame of one planet, as the painter needs it. */
export interface Picture {
  color: PlanetColor;
  skin: PlanetSkin | null;
  spin: number;
  /** 0 to 1: how far into "needs you", and how far into "stopped". */
  eclipse: number;
  rest: number;
  /** x, y, depth and opacity for each moon; a negative opacity is a moon in the planet's own colour. */
  moons: readonly number[];
  sun: readonly [number, number];
  /** Width and height of the canvas behind the planet, in device pixels. */
  pixels: number;
}

const SKIN_IDS: Readonly<Record<PlanetSkin, number>> = { skin_dunes: 1, skin_sadu: 2, skin_moons: 0 };
const FACES = 6;

const rgb = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const COLORS = Object.fromEntries(
  Object.entries(PLANET_LOOKS).map(([color, look]) => [color, { deep: rgb(look.deep), light: rgb(look.light) }]),
) as Record<PlanetColor, { deep: [number, number, number]; light: [number, number, number] }>;

/** Texels along one side of a cube face that keep a planet this wide sharp: 64, 128 or 256. */
export const faceSize = (pixels: number): number => (pixels <= 124 ? 64 : pixels <= 248 ? 128 : 256);

interface Program {
  readonly program: WebGLProgram;
  readonly at: Map<string, WebGLUniformLocation | null>;
}

/**
 * Draws one planet at a time into a hidden canvas and hands the picture over as a bitmap. Its two
 * programs compile without holding up the page: ready() says when they can be used.
 */
export class Painter {
  readonly #canvas: OffscreenCanvas;
  readonly #gl: WebGL2RenderingContext;
  readonly #bake: Program;
  readonly #draw: Program;
  readonly #parallel: { COMPLETION_STATUS_KHR: number } | null;
  readonly #baked = new Map<string, { texture: WebGLTexture; size: number }>();
  #frame: WebGLFramebuffer | null = null;
  #linked: boolean | null = null;

  constructor(onLost: () => void, onRestored: () => void) {
    if (typeof OffscreenCanvas === 'undefined' || typeof ImageBitmapRenderingContext === 'undefined') throw new Error('no canvas');
    this.#canvas = new OffscreenCanvas(64, 64);
    const gl = this.#canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
    if (!gl) throw new Error('no WebGL');
    this.#gl = gl;
    this.#canvas.addEventListener('webglcontextlost', (e) => {
      // Without this the browser never gives the context back.
      e.preventDefault();
      onLost();
    });
    this.#canvas.addEventListener('webglcontextrestored', onRestored);
    this.#parallel = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
    this.#bake = this.#link(BAKE);
    this.#draw = this.#link(DRAW);
  }

  #link(fragment: string): Program {
    const gl = this.#gl;
    const program = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind);
      if (!shader) continue;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, 'p');
    gl.linkProgram(program);
    return { program, at: new Map() };
  }

  /** null while the shaders still compile, then whether they can be used. */
  ready(): boolean | null {
    if (this.#linked !== null) return this.#linked;
    const gl = this.#gl;
    const programs = [this.#bake, this.#draw];
    const parallel = this.#parallel;
    if (parallel && programs.some((p) => !gl.getProgramParameter(p.program, parallel.COMPLETION_STATUS_KHR))) {
      if (!gl.isContextLost()) return null;
    }
    this.#linked = programs.every((p) => gl.getProgramParameter(p.program, gl.LINK_STATUS) === true);
    if (this.#linked) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    }
    return this.#linked;
  }

  #at(p: Program, name: string): WebGLUniformLocation | null {
    let at = p.at.get(name);
    if (at === undefined) {
      at = this.#gl.getUniformLocation(p.program, name);
      p.at.set(name, at);
    }
    return at;
  }

  /** The surface as a cube, drawn once and again only when a bigger planet needs more detail. */
  #surface(color: PlanetColor, skin: PlanetSkin | null, size: number): { texture: WebGLTexture; size: number } {
    const key = `${color}:${skin ? SKIN_IDS[skin] : 0}`;
    const have = this.#baked.get(key);
    if (have && have.size >= size) return have;
    const gl = this.#gl;
    if (have) gl.deleteTexture(have.texture);
    const look = PLANET_LOOKS[color];
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, Math.log2(size) + 1, gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.#frame ??= gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#frame);
    gl.viewport(0, 0, size, size);
    gl.useProgram(this.#bake.program);
    gl.uniform1i(this.#at(this.#bake, 'surface'), SURFACES[look.surface]);
    gl.uniform1i(this.#at(this.#bake, 'skin'), skin ? SKIN_IDS[skin] : 0);
    gl.uniform1f(this.#at(this.#bake, 'seed'), look.seed);
    gl.uniform3fv(this.#at(this.#bake, 'deep'), COLORS[color].deep);
    gl.uniform3fv(this.#at(this.#bake, 'light'), COLORS[color].light);
    for (let face = 0; face < FACES; face += 1) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, texture, 0);
      gl.uniform1i(this.#at(this.#bake, 'face'), face);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
    const baked = { texture, size };
    this.#baked.set(key, baked);
    return baked;
  }

  /** Whether this planet's surface still has to be drawn, which costs more than a frame of it. */
  needsBake(color: PlanetColor, skin: PlanetSkin | null, pixels: number): boolean {
    const have = this.#baked.get(`${color}:${skin ? SKIN_IDS[skin] : 0}`);
    return !have || have.size < faceSize(pixels);
  }

  /** The planet as a bitmap; null when the context went away. */
  paint(pic: Picture): ImageBitmap | null {
    const gl = this.#gl;
    const { pixels } = pic;
    const look = PLANET_LOOKS[pic.color];
    const baked = this.#surface(pic.color, pic.skin, faceSize(pixels));
    if (this.#canvas.width !== pixels) this.#canvas.width = this.#canvas.height = pixels;
    gl.viewport(0, 0, pixels, pixels);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const d = this.#draw;
    gl.useProgram(d.program);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, baked.texture);
    gl.uniform1f(this.#at(d, 'spin'), pic.spin);
    gl.uniform1f(this.#at(d, 'ring'), look.ring ? 1 : 0);
    gl.uniform1f(this.#at(d, 'eclipse'), pic.eclipse);
    gl.uniform1f(this.#at(d, 'rest'), pic.rest);
    gl.uniform1f(this.#at(d, 'px'), 2 / pixels);
    // A face covers a quarter turn: texels per radian of the planet.
    gl.uniform1f(this.#at(d, 'texels'), (baked.size * 2) / Math.PI);
    const skinned = pic.skin !== null && pic.skin !== 'skin_moons';
    gl.uniform1f(this.#at(d, 'cloud'), look.surface === 'land' && !skinned ? 1 : 0);
    gl.uniform1f(this.#at(d, 'relief'), look.surface === 'rock' || pic.skin === 'skin_dunes' ? 0.05 : look.surface === 'ice' && !skinned ? 0.03 : 0);
    gl.uniform3fv(this.#at(d, 'deep'), COLORS[pic.color].deep);
    gl.uniform3fv(this.#at(d, 'light'), COLORS[pic.color].light);
    gl.uniform2f(this.#at(d, 'sun'), pic.sun[0], pic.sun[1]);
    gl.uniform1i(this.#at(d, 'moonCount'), pic.moons.length / 4);
    if (pic.moons.length > 0) gl.uniform4fv(this.#at(d, 'moons'), pic.moons as number[]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (gl.isContextLost()) return null;
    return this.#canvas.transferToImageBitmap();
  }

  get lost(): boolean {
    return this.#gl.isContextLost();
  }
}
