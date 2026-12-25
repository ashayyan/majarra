import { describe, expect, it } from 'vitest';
import { expectLogicalSides, rulesOf, sheet } from './styleSheet';

const css = sheet('notices.css');

describe('notices never cover a title or a control', () => {
  it('stand in a row of the shell of their own, not over the window: under the view, or between the list and the places', () => {
    const shell = sheet('shell.css');
    expect(rulesOf(shell, '.shell')).toMatch(/grid-template-rows:\s*auto minmax\(0, 1fr\) auto;/);
    expect(rulesOf(css, ".shell[data-side='drawer'] > .app-notices")).toMatch(/grid-row:\s*3/);
    // The strip, the top, the list, the notices, the places: the places keep the last row.
    expect(rulesOf(shell, ".shell[data-side='column']")).toMatch(/grid-template-rows:\s*auto auto minmax\(0, 1fr\) auto auto;/);
    expect(rulesOf(shell, ".side[data-mode='column'] .side-foot")).toMatch(/grid-row:\s*4/);
    const tray = rulesOf(css, '.shell[data-side] > .app-notices');
    expect(tray).toMatch(/grid-row:\s*4/);
    expect(tray).not.toMatch(/position/);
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
