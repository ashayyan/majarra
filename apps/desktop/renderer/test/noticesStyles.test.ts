import { describe, expect, it } from 'vitest';
import { expectLogicalSides, rulesOf, sheet } from './styleSheet';

const css = sheet('notices.css');

describe('notices never cover a title or a control', () => {
  it('stand in a row of the shell of their own, not over the window', () => {
    expect(css).toMatch(/\.shell\[data-side\]:has\(> \.app-notices:not\(:empty\)\)\s*\{\s*grid-template-rows:\s*minmax\(0, 1fr\) auto;/);
    const tray = rulesOf(css, '.shell[data-side] > .app-notices');
    expect(tray).toMatch(/grid-row:\s*2/);
    expect(tray).not.toMatch(/position|z-index/);
    expect(rulesOf(css, '.app-notices')).not.toMatch(/position|z-index/);
  });

  it('leave most of a short window to the app, and scroll', () => {
    expect(rulesOf(css, '.shell[data-side] > .app-notices')).toMatch(/max-block-size:\s*min\(44vh/);
    expect(rulesOf(css, ".shell[data-side='drawer'] > .app-notices")).toMatch(/max-block-size:\s*min\(34vh/);
    expect(rulesOf(css, '.app-notices')).toMatch(/overflow-y:\s*auto/);
  });

  it('are rows in one tray: no shadow, edge or ground of their own', () => {
    for (const row of ['.update-notice', '.app-notices .suhail-note', '.offer-notice', '.routine-notice']) {
      expect(rulesOf(css, row), row).not.toMatch(/box-shadow|border:\s*1px|background:\s*var/);
    }
  });

  it('show the whole morning brief: nothing cut mid-line, nothing only a mouse can scroll', () => {
    expect(rulesOf(css, '.brief-body')).not.toMatch(/overflow|block-size/);
    expect(rulesOf(css, '.brief-card')).not.toMatch(/overflow|block-size/);
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });
});
