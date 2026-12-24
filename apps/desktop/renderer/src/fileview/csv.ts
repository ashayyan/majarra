import { APP_LANG } from '../i18n';

/** Two cells in order: both numbers compare as numbers, else as words; empty cells go last either way. */
export function compareCells(a: string, b: string, direction: 'asc' | 'desc' = 'asc'): number {
  if (a.trim() === '' || b.trim() === '') return a.trim() === b.trim() ? 0 : a.trim() === '' ? 1 : -1;
  return (direction === 'asc' ? 1 : -1) * compareFilled(a, b);
}

function compareFilled(a: string, b: string): number {
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na !== null && nb !== null) return na - nb;
  return a.localeCompare(b, APP_LANG, { numeric: true, sensitivity: 'base' });
}

/** A cell as a number ("1,200", "4.5%", "-3"), or null. */
export function toNumber(cell: string): number | null {
  const clean = cell.trim().replace(/[,\s]/g, '').replace(/%$/, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(clean)) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}
