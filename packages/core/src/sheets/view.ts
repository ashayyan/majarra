/** What a person asked to see of one sheet. A row shows when every column's wish is met. */
export interface Filter {
  readonly col: number;
  /** The shown words to keep, '' for empty cells. */
  readonly values?: readonly string[] | undefined;
  readonly text?: string | undefined;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
}

export interface Shown {
  readonly text: string;
  readonly number: number | null;
}

export function keeps(filter: Filter, cell: Shown): boolean {
  if (filter.values && !filter.values.includes(cell.text)) return false;
  if (filter.text && !cell.text.toLowerCase().includes(filter.text.toLowerCase())) return false;
  if (filter.min === undefined && filter.max === undefined) return true;
  return cell.number !== null && cell.number >= (filter.min ?? -Infinity) && cell.number <= (filter.max ?? Infinity);
}

const VALUES_MAX = 500;
const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** The different words a column shows, with how often each one does. */
export function countValues(texts: Iterable<string>, find: string): { values: { t: string; count: number }[]; more: boolean } {
  const counts = new Map<string, number>();
  const wanted = find.toLowerCase();
  for (const text of texts) if (!wanted || text.toLowerCase().includes(wanted)) counts.set(text, (counts.get(text) ?? 0) + 1);
  const all = [...counts].map(([t, count]) => ({ t, count })).sort((a, b) => order.compare(a.t, b.t));
  return { values: all.slice(0, VALUES_MAX), more: all.length > VALUES_MAX };
}

const DAY = 86_400_000;

/** A day number as `2026-01-05`, with its time when it has one, or null when it is no date Excel knows. */
export function isoDate(serial: number): string | null {
  // Excel counts a 29 February 1900 that never was.
  if (serial < 1 || serial >= 2_958_466 || Math.floor(serial) === 60) return null;
  const ms = Math.round((serial - (serial < 60 ? 25_568 : 25_569)) * 86_400) * 1000;
  const iso = new Date(ms).toISOString();
  return ms % DAY === 0 ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' ').replace(/:00$/, '');
}

