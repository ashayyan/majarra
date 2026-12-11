import { describe, expect, it } from 'vitest';
import { offsetsOf, planRows } from '../src/chat/virtualRows';

// P1.5-F2: the chat log mounts only the rows near the viewport; spacers hold the rest of the height.

describe('offsetsOf', () => {
  it('stacks measured heights, estimates the rest, and adds the gap after each row', () => {
    const heights = new Map([['b', 50]]);
    expect(offsetsOf(['a', 'b', 'c'], heights, 100, 10)).toEqual([0, 110, 170, 280]);
  });
});

describe('planRows', () => {
  const offsets = offsetsOf(
    Array.from({ length: 2000 }, (_, i) => `k${i}`),
    new Map(),
    100,
    0,
  );

  it('mounts only the rows that meet the viewport plus overscan, with spacers for the rest', () => {
    const plan = planRows(offsets, 50_000, 800, 200, []);
    const rows = plan.filter((p) => p.kind === 'row').map((p) => (p.kind === 'row' ? p.index : -1));
    expect(rows[0]).toBe(498);
    expect(rows.at(-1)).toBe(509);
    expect(plan[0]).toEqual({ kind: 'gap', key: 'gap-0', size: 49_800 });
    expect(plan.at(-1)).toEqual({ kind: 'gap', key: 'gap-510', size: (2000 - 510) * 100 });
  });

  it('keeps a far row (focus, a waiting card) mounted in its place between spacers', () => {
    const plan = planRows(offsets, 0, 800, 0, [1500]);
    const kinds = plan.map((p) => (p.kind === 'row' ? p.index : `gap:${p.size}`));
    expect(kinds.slice(-3)).toEqual([`gap:${(1500 - 8) * 100}`, 1500, `gap:${499 * 100}`]);
  });

  it('mounts nothing for an empty log', () => {
    expect(planRows([0], 0, 800, 200, [])).toEqual([]);
  });

  it('accounts for the gap a spacer itself gets', () => {
    const gapped = offsetsOf(['a', 'b', 'c', 'd'], new Map(), 100, 10);
    const plan = planRows(gapped, 400, 50, 0, [], 10);
    expect(plan[0]).toEqual({ kind: 'gap', key: 'gap-0', size: 3 * 110 - 10 });
    expect(plan[1]).toEqual({ kind: 'row', index: 3 });
  });
});
