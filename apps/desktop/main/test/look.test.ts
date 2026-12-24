import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOAD_ERROR_HTML } from '../src/load-failure.js';
import { LOOK, rgb } from '../src/look.js';

/** What main draws by itself wears the renderer's tokens, and no colour of its own. */
const SRC = path.join(__dirname, '..', 'src');
const RENDERER = path.join(__dirname, '..', '..', 'renderer', 'src');
const read = (...parts: string[]) => readFileSync(path.join(...parts), 'utf8');

describe('LOOK', () => {
  it('is the same as the tokens of the interface', () => {
    const css = read(RENDERER, 'styles', 'tokens.css');
    const token = (name: string) => new RegExp(`^\\s*--${name}: (#[0-9a-f]{6});`, 'm').exec(css)?.[1];
    expect({ side: LOOK.side, bg: LOOK.bg, raise: LOOK.raise, control: LOOK.control, ink: LOOK.ink, ink2: LOOK.ink2, sun: LOOK.sun }).toEqual({
      side: token('side'),
      bg: token('bg'),
      raise: token('raise'),
      control: token('control'),
      ink: token('ink'),
      ink2: token('ink-2'),
      sun: token('sun'),
    });
    expect(read(RENDERER, 'planets', 'looks.ts')).toContain(`sky: { hue: '${LOOK.planet}'`);
  });

  it('reads a colour as red, green and blue', () => {
    expect(rgb('#ffcf5c')).toEqual([255, 207, 92]);
  });

  it('is the only place in main with a raw colour', () => {
    const own = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && f !== 'look.ts');
    expect(own.length).toBeGreaterThan(50);
    expect(own.filter((f) => /#[0-9a-f]{6}\b/i.test(read(SRC, f)))).toEqual([]);
  });
});

describe('what shows around the page', () => {
  it('dresses the page that says it could not load like the app', () => {
    expect(LOAD_ERROR_HTML).toContain(`background:${LOOK.bg};color:${LOOK.ink}`);
  });

  it('asks the system for a dark title bar and dark menus, whatever its own theme', () => {
    expect(read(SRC, 'main.ts')).toMatch(/^nativeTheme\.themeSource = 'dark';$/m);
  });
});
