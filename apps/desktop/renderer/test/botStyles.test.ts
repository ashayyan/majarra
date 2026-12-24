import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectFocusRing, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

const css = sheet('bots.css');
const rule = (selector: string) => rulesOf(css, selector);

describe('editor page and bot editor styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/bots.css'");
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('eases in, and holds still under reduced motion', () => {
    expect(rule('.bot-hero-planet')).toMatch(/animation:\s*bot-arrive/);
    expectEasedMotion(css);
    expect(rule(".bot-hero-planet[data-motion='still']")).toMatch(/animation:\s*none/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.bot-hero-planet\s*{\s*animation:\s*none/);
  });

  it('shows the focus on every kind of choice, and on the name', () => {
    for (const sel of ['.planet-choice:focus-visible', '.choice:has(input:focus-visible)', '.choice-row:has(input:focus-visible)', '.bot-pack-file:has(input:focus-visible)', '.editor-name:focus-visible']) expectFocusRing(css, sel);
  });

  it('marks a pick with a check as well as a fill, so it never rests on shade alone', () => {
    expect(rule('.choice:has(input:checked)')).toMatch(/background:\s*var\(--press\)/);
    expect(rule('.choice:has(input:checked)')).not.toMatch(/box-shadow|outline|border/);
    expect(rule('.choice-check')).toMatch(/opacity:\s*0/);
    expect(rule('.choice:has(input:checked) .choice-check')).toMatch(/opacity:\s*1/);
    // The same room picked or not, so nothing beside it moves.
    const sides = (sel: string) => (/padding-inline:\s*([\d px]+);/.exec(rule(sel))?.[1] ?? '').split(' ').map((v) => Number.parseInt(v));
    const [start = 0, end = start] = sides('.choice');
    const [pickedStart = 0, pickedEnd = pickedStart] = sides('.choice:has(input:checked)');
    expect(pickedStart + pickedEnd).toBe(start + end);
    // A planet has no room for a check beside it, so its pick has an edge.
    expect(rule(".planet-choice[aria-checked='true']")).toMatch(/box-shadow:\s*inset 0 0 0 1\.5px var\(--ink\)/);
  });

  it('something to put right keeps its red edge under the pointer, empty and with the focus', () => {
    expect(css).toMatch(/\.editor-name\[aria-invalid='true'\]:is\(:hover, :placeholder-shown, :focus-visible, \*\)\s*{\s*border-color:\s*var\(--bad\)/);
  });

  it('keeps the radio under its answer, so a pointer and a screen reader find it where it is drawn', () => {
    expect(rule('.choice > input')).toMatch(/inset:\s*0/);
    expect(rule('.choice > input')).not.toMatch(/display:\s*none|visibility/);
  });

  it('draws no frame around a part: rules divide the page, nothing is a card', () => {
    for (const sel of ['.editor-part', '.editor-more', '.bot-hero', '.choice-row']) expect(rule(sel), sel).not.toMatch(/border:|box-shadow|(?:^|;)\s*background:/);
    expect(rule('.editor-part')).toMatch(/border-block-start:\s*1px solid var\(--line\)/);
  });

  it('is the whole window on a narrow one', () => {
    expect(css).toMatch(/@media \(max-width: 760px\)\s*{\s*\.editor\s*{[^}]*inline-size:\s*100vw/);
  });
});
