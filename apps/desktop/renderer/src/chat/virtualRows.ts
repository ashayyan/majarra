/**
 * The chat log's window (P1.5-F2): which rows to mount and how tall the spacers between them are.
 * Pure, so the math is tested without layout. Heights are measured once a row is on screen and
 * estimated until then; offsets[i] is where row i starts, offsets[n] the full height.
 */

export type RowPlan = { kind: 'row'; index: number } | { kind: 'gap'; key: string; size: number };

export function offsetsOf(keys: readonly string[], heights: ReadonlyMap<string, number>, estimate: number, gap: number): number[] {
  const offsets = new Array<number>(keys.length + 1);
  offsets[0] = 0;
  for (let i = 0; i < keys.length; i++) {
    offsets[i + 1] = (offsets[i] as number) + (heights.get(keys[i] as string) ?? estimate) + gap;
  }
  return offsets;
}

/** First index i in [0, n) with offsets[i + 1] > y; n when none. */
function firstEndingAfter(offsets: readonly number[], y: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((offsets[mid + 1] as number) > y) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * Rows that meet [top - overscan, top + viewport + overscan], plus `keep` rows wherever they are
 * (the focused row, a card still waiting on the person), with a spacer for each run of rows left out.
 */
export function planRows(
  offsets: readonly number[],
  top: number,
  viewport: number,
  overscan: number,
  keep: readonly number[],
  gap = 0,
): RowPlan[] {
  const n = offsets.length - 1;
  if (n <= 0) return [];
  const start = Math.min(firstEndingAfter(offsets, top - overscan), n - 1);
  let end = start;
  const bottom = top + viewport + overscan;
  while (end + 1 < n && (offsets[end + 1] as number) < bottom) end++;
  const shown = new Set<number>();
  for (let i = start; i <= end; i++) shown.add(i);
  for (const k of keep) if (k >= 0 && k < n) shown.add(k);
  const indices = [...shown].sort((a, b) => a - b);
  const plan: RowPlan[] = [];
  let next = 0;
  for (const index of indices) {
    if (index > next) plan.push(spacer(offsets, next, index, gap));
    plan.push({ kind: 'row', index });
    next = index + 1;
  }
  if (next < n) plan.push(spacer(offsets, next, n, gap));
  return plan;
}

/** Rows [from, to) as one spacer. The spacer gets a gap after it, like the rows it stands for. */
function spacer(offsets: readonly number[], from: number, to: number, gap: number): RowPlan {
  const rowsWithGaps = (offsets[to] as number) - (offsets[from] as number);
  return { kind: 'gap', key: `gap-${from}`, size: Math.max(0, rowsWithGaps - gap) };
}
