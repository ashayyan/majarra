import { describe, expect, it } from 'vitest';
import { expectFocusRing, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

const css = sheet('jobs.css');
const rule = (selector: string) => rulesOf(css, selector);

describe('P11-F1 job panel styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/jobs.css'");
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('fits 360 px: nothing has a fixed width past the window, and bot text wraps anywhere', () => {
    for (const [, n] of css.matchAll(/(?:min-)?inline-size:\s*(\d+)px/g)) expect(Number(n)).toBeLessThanOrEqual(328);
    expect(css).not.toMatch(/(?:^|[\s;{])(?:min-)?width:/m);
    for (const selector of ['.job-goal', '.job-item-title', '.job-prepared-text', '.job-helper-name']) {
      expect(rule(selector) || css.slice(css.indexOf(selector))).toMatch(/overflow-wrap:\s*anywhere/);
    }
    expect(rule('.job-item')).toMatch(/minmax\(0, 1fr\)/);
    expect(rule('.job-head')).toMatch(/flex-wrap:\s*wrap/);
    expect(rule('.job-actions')).toMatch(/flex-wrap:\s*wrap/);
    expect(rule('.job-helper')).toMatch(/flex-wrap:\s*wrap/);
  });

  it('shows the focus on its fields; tokens only, nothing moves here', () => {
    expectFocusRing(css, '.job-input:focus-visible');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/transition:/);
  });

  it('sits in the work panel without a frame of its own, and sets no card inside another', () => {
    expect(rule('.job')).not.toMatch(/background|border|padding/);
    expect(rule('.job-prepared')).not.toMatch(/background/);
  });

  it('steps the sub-steps in, and fits its layout to its own width, not the window', () => {
    expect(rule('.job')).toMatch(/container-type:\s*inline-size/);
    expect(css).not.toMatch(/@media \((?:max|min)-width/);
  });

  it('draws the goal toggle and the helper limits', () => {
    for (const selector of ['.chat-helpers', '.chat-helpers-fields', '.chat-helpers-actions']) expect(rule(selector), selector).not.toBe('');
  });

  it('marks only the item that waits for the person in sun yellow', () => {
    // The kit's work mark is sun yellow in its waiting state only, and the panel leaves it alone.
    expect(rulesOf(sheet('ui.css'), ".work-mark[data-state='waiting']")).toMatch(/var\(--sun\)/);
    expect(rule(".job-item[data-state='jobItemNeedsYou'] .job-item-state")).toMatch(/var\(--sun\)/);
    expect(rule(".job-item[data-state='jobItemCurrent'] .job-item-state")).not.toMatch(/var\(--sun\)/);
  });
});
