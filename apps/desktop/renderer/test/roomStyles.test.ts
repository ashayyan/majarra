import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectFocusRing, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

const css = sheet('rooms.css');
const rule = (selector: string) => rulesOf(css, selector);

describe('P2-F2 room styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/rooms.css'");
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('a member joins the row gently and holds still under reduced motion', () => {
    expect(rule('.room-member')).toMatch(/animation:\s*room-join/);
    expectEasedMotion(css);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.room-member\s*{\s*animation:\s*none/);
  });

  it('shows the focus on every member and every room', () => {
    expectFocusRing(css, '.room-member:has(input:focus-visible)');
    expectFocusRing(sheet('shell.css'), '.room-pick:focus-visible');
  });

  it('says who leads with a crown, not with shade alone, and fills the active @option', () => {
    expect(rule('.room-member-crown')).toMatch(/opacity:\s*0/);
    expect(rule('.room-member:has(input:checked) .room-member-crown')).toMatch(/opacity:\s*1/);
    expect(rulesOf(sheet('chat.css'), ".mention-option[aria-selected='true']")).toMatch(/background:\s*var\(--pop-hover\)/);
  });

  it('joins two members edge to edge, and nobody to the first of a new line', () => {
    const line = rule('.room-member + .room-member::before');
    expect(line).toMatch(/inline-size:\s*var\(--join\)/);
    expect(line).toMatch(/inset-inline-start:\s*calc\(-1 \* var\(--join\)\)/);
    expect(rule('.room-line')).toMatch(/gap:[^;]*var\(--join\)/);
    expect(css).toMatch(/@container room[^]*\.room-member:nth-of-type\(4n \+ 1\)::before\s*{\s*content:\s*none/);
    // Seven or eight never stand in one line, where their names would break inside a word.
    expect(rule('.room-line:has(> .room-member:nth-of-type(7))')).toMatch(/flex-wrap:\s*wrap/);
    expect(rule('.room-line:has(> .room-member:nth-of-type(7)) > .room-member:nth-of-type(4n + 1)::before')).toMatch(/content:\s*none/);
    const team = sheet('team.css');
    expect(rulesOf(team, '.team-row > li + li::before')).toMatch(/inline-size:\s*var\(--join\)/);
    expect(team).toMatch(/@container team[^]*\.team-row > li:nth-child\(3n \+ 1\)::before\s*{\s*content:\s*none/);
  });

  it('draws no box around the members: they stand on the page', () => {
    for (const sel of ['.room-top', '.room-line', '.room-member']) expect(rule(sel), sel).not.toMatch(/border:\s*1px|box-shadow|(?:^|;)\s*background:/);
  });
});
