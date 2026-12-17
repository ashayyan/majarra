import { describe, expect, it } from 'vitest';
import { createStartupMarks } from '../src/startup-marks.js';

describe('startup marks (speed pass)', () => {
  it('records each mark once, in ms from process start, and reports them in order', () => {
    let now = 100;
    const marks = createStartupMarks(() => now);
    marks.mark('ready');
    now = 250.4;
    marks.mark('store');
    now = 300;
    marks.mark('store');
    marks.mark('window');
    expect(marks.report()).toEqual({ event: 'startup-timing', ready: 100, store: 250, window: 300 });
  });

  it('reports once: later calls give null, so a reload of the page does not log again', () => {
    const marks = createStartupMarks(() => 5);
    marks.mark('ready');
    expect(marks.report()).not.toBeNull();
    expect(marks.report()).toBeNull();
  });
});
