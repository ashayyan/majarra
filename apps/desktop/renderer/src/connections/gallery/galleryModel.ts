/**
 * P11-F7: the gallery's pure parts: what each tile offers given the person's connections, and
 * which tiles a search and a category leave on screen. No React here, so tests read it directly.
 */
import { GITHUB_MCP_URL, GOOGLE_MCP_URLS, SLACK_MCP_URL, type ConnectionView } from '../../bridge';
import { translate, type MessageKey } from '../../i18n';
import { GALLERY_APPS, GALLERY_CATEGORIES, type GalleryApp, type GalleryCategory, type OwnApp } from './galleryApps';

export type TileState = 'connected' | 'needs_sign_in' | 'connect' | 'set_up' | 'unavailable';

/** The fixed address each own-client app signs in to (bridge.ts mirrors main). */
export const OWN_APP_URL: Readonly<Record<OwnApp, string>> = Object.freeze({
  gmail: GOOGLE_MCP_URLS.gmail,
  calendar: GOOGLE_MCP_URLS.calendar,
  drive: GOOGLE_MCP_URLS.drive,
  github: GITHUB_MCP_URL,
  slack: SLACK_MCP_URL,
});

export const CATEGORY_NAME: Readonly<Record<GalleryCategory, MessageKey>> = Object.freeze({
  chat: 'galCatChat',
  mail: 'galCatMail',
  docs: 'galCatDocs',
  storage: 'galCatStorage',
  code: 'galCatCode',
  design: 'galCatDesign',
  projects: 'galCatProjects',
  crm: 'galCatCrm',
  payments: 'galCatPayments',
  data: 'galCatData',
  cloud: 'galCatCloud',
  sites: 'galCatSites',
  social: 'galCatSocial',
  media: 'galCatMedia',
  automation: 'galCatAutomation',
  research: 'galCatResearch',
});

/** The address a tile's connection is kept under, or null for an app with no way in yet. */
export function tileUrl(app: GalleryApp): string | null {
  switch (app.connect.kind) {
    case 'own':
      return OWN_APP_URL[app.connect.app];
    case 'vetted':
    case 'registry':
      return app.connect.url;
    case 'none':
      return null;
  }
}

const APP_BY_URL: ReadonlyMap<string, GalleryApp> = new Map(
  GALLERY_APPS.flatMap((app) => {
    const url = tileUrl(app);
    return url === null ? [] : [[url, app] as const];
  }),
);

/** The app the gallery lists at a server address, or null for an address it does not know. */
export const appAt = (serverUrl: string): GalleryApp | null => APP_BY_URL.get(serverUrl) ?? null;

/** The product name of an app that has its own section, as the gallery writes it. */
export const ownAppName = (app: OwnApp): string => appAt(OWN_APP_URL[app])?.name ?? app;

/** Each connection's state by its server address. */
export function statusByUrl(connections: readonly ConnectionView[]): ReadonlyMap<string, ConnectionView['status']> {
  return new Map(connections.map((c) => [c.serverUrl, c.status]));
}

export function tileState(app: GalleryApp, statuses: ReadonlyMap<string, ConnectionView['status']>): TileState {
  const url = tileUrl(app);
  if (url === null) return 'unavailable';
  const status = statuses.get(url);
  if (status === 'connected') return 'connected';
  if (status === 'needs_sign_in') return app.connect.kind === 'own' ? 'set_up' : 'needs_sign_in';
  return app.connect.kind === 'own' ? 'set_up' : 'connect';
}

/** Lower case with single spaces, so a search forgives how it was typed. */
export function fold(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** What a search matches for one app: its name and id, its purpose and its kind. */
const haystack = (app: GalleryApp): string => fold([app.name, app.id, translate(app.purpose), translate(CATEGORY_NAME[app.category])].join(' '));
const HAYSTACK = new WeakMap<GalleryApp, string>();
const searchText = (app: GalleryApp) => {
  let text = HAYSTACK.get(app);
  if (text === undefined) {
    text = haystack(app);
    HAYSTACK.set(app, text);
  }
  return text;
};

export interface GalleryGroup {
  category: GalleryCategory;
  apps: GalleryApp[];
}

/**
 * The tiles left by the words and the category, grouped by category in the gallery's order. Within
 * a group, apps with a way in come first (in the list's order), then those not available yet.
 * Every word must match somewhere.
 */
export function filterApps(apps: readonly GalleryApp[], query: string, category: GalleryCategory | 'all'): GalleryGroup[] {
  const words = fold(query).split(' ').filter((w) => w !== '');
  const groups: GalleryGroup[] = [];
  for (const cat of GALLERY_CATEGORIES) {
    if (category !== 'all' && category !== cat) continue;
    const hits = apps.filter((a) => a.category === cat && words.every((w) => searchText(a).includes(w)));
    if (hits.length === 0) continue;
    const open = hits.filter((a) => a.connect.kind !== 'none');
    const later = hits.filter((a) => a.connect.kind === 'none');
    groups.push({ category: cat, apps: [...open, ...later] });
  }
  return groups;
}

/** One or two letters for an app with no logo: the first letter of its first two words. */
export function lettermark(name: string): string {
  const parts = name.split(/[\s.]+/).filter((p) => p !== '');
  const letters = parts.slice(0, 2).map((p) => [...p][0] ?? '');
  return letters.join('').toUpperCase();
}

/**
 * True when a brand colour reads as a tint: very dark or very light colours (black and white marks)
 * stay in the text colour instead.
 */
export function tintable(hex: string): boolean {
  if (!/^[0-9a-f]{6}$/i.test(hex)) return false;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.04 && luminance < 0.75;
}
