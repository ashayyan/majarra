import { describe, expect, it } from 'vitest';
import { expectFocusRing, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

const css = sheet('askbar.css');
const rule = (selector: string) => rulesOf(css, selector);

describe('P12-B1 ask bar styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/askbar.css'");
  });

  it('uses logical sides only, and no fixed widths', () => {
    expectLogicalSides(css);
    expect(css).not.toMatch(/(?:^|[\s;{])(?:min-)?width:/m);
    // One message box everywhere: the bar takes away its edge and adds none of its own look.
    expect(rule('.ask-bar .chat-composer')).toMatch(/border:\s*0/);
  });

  it('the window is the box, so it shows the focus; tokens only, nothing moves', () => {
    expect(rule('.ask-bar:has(.chat-box:focus-visible)')).toMatch(/box-shadow:\s*inset 0 0 0 var\(--focus-width\) var\(--hue\)/);
    expectFocusRing(css, '.ask-bar-bot select:focus-visible');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/transition:|animation:/);
  });
});

describe('run-error-messages: the state line', () => {
  it('wraps a long reason beside Open in Majarra instead of pushing it out at 360px', () => {
    expect(rule('.ask-bar-state')).toMatch(/min-inline-size:\s*0/);
    expect(rule('.ask-bar-state')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule('.ask-bar-answer-head')).toMatch(/align-items:\s*(start|flex-start)/);
  });
});
