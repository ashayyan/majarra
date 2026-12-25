import type { Area } from './address.js';

interface Place {
  readonly sheet: string;
  readonly r: number;
  readonly c: number;
}

/** A formula by its place, and what it points at. */
export interface Pointing extends Place {
  readonly areas: readonly Area[];
  /** It finds some of its cells only while it is worked out, so it may use any. */
  readonly roams: boolean;
}

export const placeKey = (sheet: string, r: number, c: number): string => `${sheet} ${String(r)} ${String(c)}`;

/** Which formulas point at a cell of one column. Every formula is given once for each of its areas. */
class PointedAt {
  /** A binary tree over the rows: an area is kept at the few nodes that cover it. */
  readonly #nodes = new Map<number, (readonly Pointing[])[]>();
  readonly #leaves: number;

  constructor(private readonly rows: number) {
    this.#leaves = 2 ** Math.ceil(Math.log2(rows + 2));
  }

  add({ r1, r2 }: Area, formulas: readonly Pointing[]): void {
    const keep = (node: number): void => {
      const there = this.#nodes.get(node);
      if (there) there.push(formulas);
      else this.#nodes.set(node, [formulas]);
    };
    let low = r1 + this.#leaves;
    let high = Math.min(r2, this.rows) + 1 + this.#leaves;
    for (; low < high; low >>= 1, high >>= 1) {
      if (low & 1) keep(low++);
      if (high & 1) keep(--high);
    }
  }

  take(r: number): Pointing[] {
    const out: Pointing[] = [];
    for (let node = r + this.#leaves; node > 0; node >>= 1) {
      for (const formulas of this.#nodes.get(node) ?? []) for (const formula of formulas) out.push(formula);
      this.#nodes.delete(node);
    }
    return out;
  }
}

/** The formulas that use one of these cells, directly or through others, by `placeKey`. */
export function leaning(formulas: Iterable<Pointing>, stale: readonly Place[], sizeOf: (sheet: string) => { rows: number; cols: number }): Set<string> {
  const found = new Set<string>();
  if (stale.length === 0) return found;
  const todo: Place[] = [...stale];
  const add = (formula: Pointing): void => {
    const key = placeKey(formula.sheet, formula.r, formula.c);
    if (found.has(key)) return;
    found.add(key);
    todo.push(formula);
  };
  // Many formulas look things up in the same cells.
  const areas = new Map<string, { area: Area; formulas: Pointing[] }>();
  for (const formula of formulas) {
    if (formula.roams) add(formula);
    for (const area of formula.areas) {
      const key = `${placeKey(area.sheet, area.r1, area.c1)} ${String(area.r2)} ${String(area.c2)}`;
      const same = areas.get(key);
      if (same) same.formulas.push(formula);
      else areas.set(key, { area, formulas: [formula] });
    }
  }
  const columns = new Map<string, PointedAt>();
  for (const { area, formulas: users } of areas.values()) {
    const { rows, cols } = sizeOf(area.sheet);
    for (let c = area.c1; c <= Math.min(area.c2, cols); c++) {
      const key = `${area.sheet} ${String(c)}`;
      let column = columns.get(key);
      if (!column) columns.set(key, (column = new PointedAt(rows)));
      column.add(area, users);
    }
  }
  for (let at = todo.pop(); at; at = todo.pop()) for (const formula of columns.get(`${at.sheet} ${String(at.c)}`)?.take(at.r) ?? []) add(formula);
  return found;
}
