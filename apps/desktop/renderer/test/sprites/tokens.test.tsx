import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Comet, Orbit, Planet, PLANET_COLORS, SaduBand, Starfield, Suhail } from '../../src/sprites';

import { listSrc, readSrc } from './helpers';

const tokens = readSrc('src/styles/tokens.css');
const css = readSrc('src/styles/sprites.css');
const sources = listSrc('src/sprites');

const defined = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const COLOUR_ATTRS = ['fill', 'stroke', 'stop-color', 'color'];
const LITERAL_COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab|lch)\(/i;

function everything() {
  return render(
    <>
      <Suhail />
      <Suhail state="thinking" />
      {PLANET_COLORS.map((c) => (
        <Planet key={c} color={c} />
      ))}
      <Planet color="sky" state="thinking" label="a" />
      <Planet color="sky" state="waiting" label="b" />
      <Planet color="sky" state="error" label="c" />
      <Comet />
      <SaduBand />
      <Starfield />
      <Orbit radius={20} center={<Suhail />}>
        <Planet color="rose" />
      </Orbit>
    </>,
  );
}

describe('sprite colours come from tokens.css (BRAND.md §3)', () => {
  it('every colour a sprite paints is a defined token', () => {
    const { container } = everything();
    const used = new Set<string>();
    for (const el of Array.from(container.querySelectorAll('*'))) {
      for (const attr of COLOUR_ATTRS) {
        const v = el.getAttribute(attr);
        if (v === null || v === 'none' || v.startsWith('url(#')) continue;
        expect(v, `${el.tagName} ${attr}`).toMatch(/^var\(--[\w-]+\)$/);
        used.add(v.slice(4, -1));
      }
    }
    expect(used.size).toBeGreaterThan(10);
    for (const name of used) expect(defined, name).toContain(name);
  });

  it('every planet colour has base, hi and lo art tokens; art tokens do not change with theme', () => {
    for (const c of PLANET_COLORS) {
      for (const suffix of ['', '-hi', '-lo']) expect(defined).toContain(`--art-${c}${suffix}`);
    }
    const lightBlock = tokens.slice(tokens.indexOf("[data-theme='light']"));
    expect(lightBlock).not.toMatch(/--art-/);
  });

  it('no colour literal in sprite sources or sprites.css; every var() it reads is a token', () => {
    for (const [file, src] of sources) expect(src, file).not.toMatch(LITERAL_COLOUR);
    expect(css).not.toMatch(LITERAL_COLOUR);
    // Layout variables the kit sets itself (in sprites.css, or inline like '--comet-travel').
    const spriteOwn = new Set(
      [css, ...sources.map(([, src]) => src)].flatMap((src) =>
        [...src.matchAll(/'?(--[\w-]+)'?\s*:/g)].map((m) => m[1] ?? ''),
      ),
    );
    for (const [, src] of [...sources, ['css', css] as const]) {
      // `var(--art-${color})` templates are checked per colour in the test above.
      for (const [, name = ''] of src.matchAll(/var\((--[\w-]+)(?![\w$-])/g)) {
        expect(defined.has(name) || spriteOwn.has(name), name).toBe(true);
      }
    }
  });
});

describe('sprite motion rules (BRAND.md §6, UX.md §5)', () => {
  const keyframes = [...css.matchAll(/@keyframes\s+([\w-]+)\s*{((?:[^{}]*{[^}]*})*)\s*}/g)];

  it('animates only transform and opacity', () => {
    expect(keyframes.length).toBeGreaterThanOrEqual(5);
    for (const [, name = '', body = ''] of keyframes) {
      const props = [...body.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]);
      for (const p of props) expect(['transform', 'opacity'], `${name}: ${p}`).toContain(p);
    }
  });

  it('moves stepped where the art is discrete, smoothly where it is engraved', () => {
    const animations = [...css.matchAll(/animation:\s*([^;]+);/g)].map((m) => (m[1] ?? '').trim()).filter((a) => a !== 'none');
    expect(animations.length).toBeGreaterThanOrEqual(5);
    // Smooth loops belong to the engraved bodies (a turning sun, breathing planet, orbiting
    // beads, an idle blink); the stepped ones stay for the discrete comet, pulse and orbit kit.
    const smooth = /^(suhail-turn|planet-breathe|planet-orbit|planet-blink)\s/;
    for (const a of animations) expect(/steps\(\d+/.test(a) || smooth.test(a), a).toBe(true);
  });

  it('brand timings: sun turns once a minute, beads orbit ~5 s, comet stays 3 s / 12', () => {
    expect(css).toMatch(/animation:\s*suhail-turn 60s linear infinite/);
    expect(css).toMatch(/animation:\s*planet-breathe 7s ease-in-out infinite/);
    expect(css).toMatch(/animation:\s*planet-orbit 4\.8s linear infinite/);
    expect(css).toMatch(/animation:\s*sprite-pulse 1\.2s steps\(1\) infinite/);
    expect(css).toMatch(/animation:\s*sprite-comet 3s steps\(12\) infinite/);
  });

  it('the first keyframe of each loop is the resting frame (full opacity, no offset)', () => {
    for (const [, name = '', body = ''] of keyframes) {
      const first = /^\s*(?:from|0%)\s*{([^}]*)}/.exec(body)?.[1] ?? '';
      if (/opacity/.test(first)) expect(first, name).toMatch(/opacity:\s*1\b/);
      if (/transform/.test(first)) expect(first, name).toMatch(/transform:\s*(?:none|rotate\(0deg\)|translateX\(0(?:px)?\))/);
    }
  });

  it('prefers-reduced-motion: reduce stops every sprite animation', () => {
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*{\s*\.sprite-anim,\s*\.sprite-planet \.planet-eyes\s*{\s*animation:\s*none/,
    );
  });

  it('crisp pixels and logical properties only', () => {
    expect(css).toMatch(/\.sprite\s*{[^}]*image-rendering:\s*pixelated/);
    expect(css).not.toMatch(/\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)/m);
  });
});
