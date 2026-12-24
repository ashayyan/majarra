/**
 * P12-K4: connect from the question. A `connect` block names apps the way steps do (`figma`,
 * `google-calendar`); this finds each in the connector catalogue and connects the one the person
 * picks, so the job can go on without a trip to Connected apps. Nothing connects by
 * itself: every connection is the person's press, and its sign-in page is the app's own.
 */
import type { CatalogueEntryView, MajarraBridge } from '../bridge';
import { searchCatalogue } from '../connections/catalogueApi';
import { connect, listConnections } from '../connections/api';

/** Most catalogue entries offered for one app. */
export const CONNECT_CHOICES_MAX = 3;

/** An app's name put the way steps name apps (as shared's appKey). */
export function appKeyOf(name: string): string {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/** Words for a catalogue search from an app key: `google-calendar` → `google calendar`. */
export const appWords = (app: string): string => app.replace(/-/g, ' ');

/** The same as a name to read: `google-calendar` → `Google calendar`. */
export const appTitle = (app: string): string => {
  const words = appWords(app);
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * The entries worth offering for an app, best first: the same name, then a name that holds it or
 * that it holds; checked apps before community ones. Anything else is left out, so an unrelated
 * entry is never put in front of the person.
 */
export function rankForApp(app: string, entries: readonly CatalogueEntryView[]): CatalogueEntryView[] {
  const score = (entry: CatalogueEntryView): number => {
    const key = appKeyOf(entry.title);
    if (key === '') return -1;
    const name = key === app ? 2 : key.includes(app) || app.includes(key) ? 1 : -1;
    if (name < 0) return -1;
    return name * 2 + (entry.tier === 'vetted' ? 1 : 0);
  };
  return entries
    .map((entry, at) => ({ entry, at, score: score(entry) }))
    .filter((e) => e.score >= 0)
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .slice(0, CONNECT_CHOICES_MAX)
    .map((e) => e.entry);
}

export interface ConnectAppsTools {
  /** Catalogue entries for an app, best first; null when the catalogue could not be read. */
  find(app: string): Promise<CatalogueEntryView[] | null>;
  /** Connect one entry; resolves the code on a refusal. */
  connect(entry: CatalogueEntryView): Promise<{ ok: true } | { ok: false; code: string }>;
  /** The connected apps' keys; null when they could not be read. */
  connected(): Promise<string[] | null>;
}

export function connectAppsTools(bridge: MajarraBridge): ConnectAppsTools {
  return {
    async find(app) {
      const result = await searchCatalogue(bridge, { query: appWords(app), offset: 0, limit: 10 });
      return result.ok ? rankForApp(app, result.value.entries) : null;
    },
    async connect(entry) {
      const result = await connect(bridge, entry.url, entry.title);
      return result.ok ? { ok: true } : { ok: false, code: result.code };
    },
    async connected() {
      const result = await listConnections(bridge);
      return result.ok ? result.value.filter((c) => c.status === 'connected').map((c) => appKeyOf(c.name)) : null;
    },
  };
}
