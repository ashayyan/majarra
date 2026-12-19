import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// STYLE.md §5 living motion: opacity and transform only, 60 fps, nothing blocks input, and
// everything rests at its first frame under reduced motion (OS or the in-app setting).
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/motion.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of the block that starts at `at` (the text between its braces). */
function blockAt(text: string, at: number): string {
  const open = text.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return '';
}

describe('living motion styles', () => {
  it('loads last, so its rules sit over the screens it moves', () => {
    const main = read('src/main.tsx');
    const styles = [...main.matchAll(/import '\.\/styles\/([a-z]+)\.css';/g)].map((m) => m[1]);
    expect(styles.at(-1)).toBe('motion');
  });

  it('animates opacity and transform only', () => {
    const frames = [...css.matchAll(/@keyframes\s+([\w-]+)/g)];
    expect(frames.length).toBeGreaterThan(5);
    for (const f of frames) {
      const body = blockAt(css, f.index ?? 0);
      for (const prop of body.matchAll(/([\w-]+)\s*:/g)) expect(['opacity', 'transform'], `${f[1]}: ${prop[1]}`).toContain(prop[1]);
    }
    for (const t of css.matchAll(/transition:\s*([^;]+);/g)) {
      for (const part of (t[1] ?? '').split(',')) expect(part.trim().split(/\s+/)[0], t[1]).toMatch(/^(transform|opacity|none)$/);
    }
  });

  it('moves only with motion allowed by the OS and by the in-app setting', () => {
    const at = css.indexOf('@media (prefers-reduced-motion: no-preference)');
    expect(at).toBeGreaterThan(0);
    const inside = blockAt(css, at);
    const outside = css.slice(0, at) + css.slice(at + inside.length);
    // Every moving rule is inside the media block, and each starts from a root that is not still.
    expect(outside.replace(/@keyframes[\s\S]*?\n}\n/g, '')).not.toMatch(/\b(animation|transition):(?!\s*none)/);
    for (const rule of inside.matchAll(/([^{}]+)\{[^{}]*\b(animation|transition)[\w-]*:/g)) {
      for (const selector of (rule[1] ?? '').split(/,(?![^()]*\))/)) expect(selector.trim(), selector).toMatch(/^:root:not\(\[data-motion='still'\]\)/);
    }
    expect(css).toMatch(/:root\[data-motion='still'\] \*[^{]*{\s*animation:\s*none !important;\s*transition:\s*none !important;/);
  });

  it("turns a thinking planet's bead ring only — the body itself never spins", () => {
    // The old whole-body spin is gone: no thinking rule animates body, ring or moons with motion-spin.
    expect(css).not.toMatch(/sprite-planet--thinking[^{]*\{[^{}]*motion-spin/);
    const at = css.indexOf('.sprite-planet--thinking:not([data-still]) .planet-think');
    expect(at).toBeGreaterThan(-1);
    // Opacity only: motion-wait is an opacity pulse, and the rule adds no transform.
    const body = blockAt(css, at);
    expect(body).toContain('motion-wait');
    expect(body).not.toMatch(/transform/);
  });

  it('never hides a control or stops the pointer', () => {
    expect(css).not.toMatch(/visibility:\s*hidden|display:\s*none/);
    expect(css.match(/pointer-events:\s*(\w+)/g) ?? []).toEqual(['pointer-events: none']);
  });

  it('moves the bots, the waiting card, the caret, the activity trail, the job and the galaxy', () => {
    for (const part of [
      '.sprite-planet--idle',
      '.sprite-planet--thinking',
      '.approval-card:not([data-decision])::after',
      ".msg-caret[data-motion='blink']",
      '.run-state-trail',
      '.job-orbit-arm',
      '.galaxy[data-turning] .galaxy-at.galaxy-planet',
      '.connections',
      '.account-meter-fill',
      '.account-card[data-near] .account-meter-fill',
      '.update-notice-edge',
      '.update-progress-fill',
    ]) {
      expect(css, part).toContain(part);
    }
  });
});
