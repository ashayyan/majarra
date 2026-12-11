/**
 * The connector catalogue over the bridge (P11-F3, backend P11-B3). Every answer is read field
 * by field: an entry that is off-shape is dropped, any other field is ignored, and only an https
 * address with no user name or fragment counts. Calls never throw: the screen gets a value or a
 * code (main's CATALOGUE_UNAVAILABLE, NOT_IMPLEMENTED…, or UNAVAILABLE / BAD_RESPONSE here).
 */
import {
  CATALOGUE_CATEGORY_NAMES,
  CATALOGUE_PAGE_MAX,
  CATALOGUE_QUERY_MAX,
  CATALOGUE_TIERS,
  type CatalogueEntryView,
  type CatalogueStatusView,
  type MajarraBridge,
} from '../bridge';

export type CatalogueResult<T> = { ok: true; value: T } | { ok: false; code: string };

export interface CataloguePage {
  entries: CatalogueEntryView[];
  total: number;
  status: CatalogueStatusView;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isTime = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)));

/** An https address with no user name, password or fragment. */
export function isHttpsAddress(v: unknown): v is string {
  if (typeof v !== 'string' || v.length < 9 || v.length > 2000) return false;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' && url.username === '' && url.password === '' && url.hash === '';
  } catch {
    return false;
  }
}

export function readCatalogueEntry(raw: unknown): CatalogueEntryView | null {
  if (!isRecord(raw)) return null;
  const { id, title, description, url, tier, category, websiteUrl, ownDomain } = raw;
  if (typeof id !== 'string' || id.length < 3 || id.length > 200) return null;
  if (typeof title !== 'string' || title === '' || title.length > 100) return null;
  if (typeof description !== 'string' || description.length > 300) return null;
  if (!isHttpsAddress(url)) return null;
  if (!(CATALOGUE_TIERS as readonly unknown[]).includes(tier)) return null;
  if (!(CATALOGUE_CATEGORY_NAMES as readonly unknown[]).includes(category)) return null;
  if (websiteUrl !== null && !isHttpsAddress(websiteUrl)) return null;
  if (typeof ownDomain !== 'boolean') return null;
  return {
    id,
    title,
    description,
    url,
    tier: tier as CatalogueEntryView['tier'],
    category: category as CatalogueEntryView['category'],
    websiteUrl: websiteUrl as string | null,
    ownDomain,
  };
}

export function readCatalogueStatus(raw: unknown): CatalogueStatusView | null {
  if (!isRecord(raw) || !isCount(raw.count) || !isTime(raw.syncedAt) || !isTime(raw.fullAt)) return null;
  return { count: raw.count, syncedAt: raw.syncedAt, fullAt: raw.fullAt };
}

async function call<T>(run: () => Promise<unknown>, read: (data: unknown) => T | null): Promise<CatalogueResult<T>> {
  let answer: unknown;
  try {
    answer = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

/** One page of the catalogue for these words. */
export function searchCatalogue(
  bridge: MajarraBridge,
  input: { query: string; offset: number; limit: number },
): Promise<CatalogueResult<CataloguePage>> {
  const query = input.query.trim().slice(0, CATALOGUE_QUERY_MAX);
  const payload = {
    ...(query !== '' && { query }),
    ...(input.offset > 0 && { offset: Math.trunc(input.offset) }),
    limit: Math.max(1, Math.min(Math.trunc(input.limit), CATALOGUE_PAGE_MAX)),
  };
  return call(
    () => bridge.invoke('catalogue.search', payload),
    (data) => {
      if (!isRecord(data) || !Array.isArray(data.entries) || !isCount(data.total)) return null;
      const status = readCatalogueStatus(data.status);
      if (!status) return null;
      const entries = data.entries.slice(0, CATALOGUE_PAGE_MAX).flatMap((e) => readCatalogueEntry(e) ?? []);
      return { entries, total: data.total, status };
    },
  );
}

/** Bring the copy on the device up to date from the registry. */
export function refreshCatalogue(bridge: MajarraBridge): Promise<CatalogueResult<CatalogueStatusView>> {
  return call(() => bridge.invoke('catalogue.refresh', {}), readCatalogueStatus);
}

/** A day: the screen refreshes on opening when the copy is older than this, or was never made. */
export const CATALOGUE_STALE_MS = 24 * 60 * 60 * 1000;

export function isStale(status: CatalogueStatusView, now: number): boolean {
  return status.syncedAt === null || now - Date.parse(status.syncedAt) >= CATALOGUE_STALE_MS;
}
