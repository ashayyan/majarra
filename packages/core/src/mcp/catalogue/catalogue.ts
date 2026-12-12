import { canonicalResource } from '../client/mcp-oauth.js';

/**
 * P11-B3: the connector catalogue. Two tiers:
 *
 * - vetted: on Majarra's own list below. Each one is the vendor's own entry in the official MCP
 *   registry (registry.modelcontextprotocol.io), with its address on the vendor's own domain
 *   (Sentry publishes under its GitHub org; Neon as com.neon, serving from neon.tech). Checked
 *   against the registry on 2026-12-11 (Context7 and Composio, published under their GitHub orgs
 *   and serving from context7.com and composio.dev, on 2026-12-12). A vetted
 *   server's tool hints (readOnlyHint) are believed for a tool whose name says nothing (P6-B4).
 *   AWS, SageMaker and Browserbase were looked for too (P12-K2): on 2026-12-12 the registry had
 *   no address hosted by those vendors (AWS lists ECS and EKS servers with none; Browserbase's
 *   entry runs only on the person's own computer), so they stay off the list until it does.
 * - community: anything else the registry lists. It can be connected, but its hints are never
 *   believed, so every tool that is not plainly a read asks first; its output is untrusted, like
 *   every connector's (P4-B2).
 *
 * Registry text (names, titles, descriptions) is written by whoever published the server: it is
 * checked, cut to size and shown as text, never as markup or instructions.
 */

export type CatalogueTier = 'vetted' | 'community';

export const CATALOGUE_CATEGORIES = [
  'docs',
  'projects',
  'code',
  'design',
  'sites',
  'data',
  'payments',
  'email',
  'automation',
  'other',
] as const;
export type CatalogueCategory = (typeof CATALOGUE_CATEGORIES)[number];

export interface CatalogueEntry {
  /** The registry's server name, `<reverse domain>/<name>`, e.g. `com.notion/mcp`. */
  readonly id: string;
  /** What people call it. */
  readonly title: string;
  readonly description: string;
  /** The Streamable HTTP address the MCP client connects to. */
  readonly url: string;
  readonly tier: CatalogueTier;
  readonly category: CatalogueCategory;
  /** The vendor's page about it, when the registry gives one (https only). */
  readonly websiteUrl: string | null;
  /** The publisher's reverse domain is the domain the address is on (`com.notion` and mcp.notion.com). */
  readonly ownDomain: boolean;
}

export const CATALOGUE_TITLE_MAX = 100;
export const CATALOGUE_DESCRIPTION_MAX = 300;
export const CATALOGUE_URL_MAX = 2000;
const NAME_MAX = 200;
const NAME = /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/;

type Vetted = Omit<CatalogueEntry, 'tier' | 'ownDomain' | 'websiteUrl'>;

/** Majarra's vetted list, in the order the screen shows it. See the file comment for the bar. */
const VETTED_LIST: readonly Vetted[] = [
  { id: 'com.notion/mcp', title: 'Notion', description: 'Pages, databases and comments in your Notion workspace.', url: 'https://mcp.notion.com/mcp', category: 'docs' },
  { id: 'com.atlassian/atlassian-mcp-server', title: 'Atlassian (Jira and Confluence)', description: 'Jira issues and Confluence pages.', url: 'https://mcp.atlassian.com/v2/mcp', category: 'projects' },
  { id: 'app.linear/linear', title: 'Linear', description: 'Issues, projects and cycles in Linear.', url: 'https://mcp.linear.app/mcp', category: 'projects' },
  { id: 'com.monday/monday.com', title: 'monday.com', description: 'Boards and items in monday.com.', url: 'https://mcp.monday.com/mcp', category: 'projects' },
  { id: 'com.airtable/mcp', title: 'Airtable', description: 'Bases, tables and records in Airtable.', url: 'https://mcp.airtable.com/mcp', category: 'data' },
  { id: 'com.gitlab/mcp', title: 'GitLab', description: 'Projects, issues and merge requests on GitLab.com.', url: 'https://gitlab.com/api/v4/mcp', category: 'code' },
  { id: 'io.github.getsentry/sentry-mcp', title: 'Sentry', description: 'Errors and issues from Sentry.', url: 'https://mcp.sentry.dev/mcp', category: 'code' },
  { id: 'com.vercel/vercel-mcp', title: 'Vercel', description: 'Projects, deployments and logs on Vercel.', url: 'https://mcp.vercel.com', category: 'sites' },
  { id: 'com.webflow/mcp', title: 'Webflow', description: 'Sites, pages and CMS content in Webflow.', url: 'https://mcp.webflow.com/mcp', category: 'sites' },
  { id: 'com.wix/mcp', title: 'Wix', description: 'Sites and business tools on Wix.', url: 'https://mcp.wix.com/mcp', category: 'sites' },
  { id: 'com.namecheap.mcp/namecheap', title: 'Namecheap', description: 'Domains and DNS at Namecheap.', url: 'https://mcp.namecheap.com/mcp', category: 'sites' },
  { id: 'com.supabase/mcp', title: 'Supabase', description: 'Databases and projects on Supabase.', url: 'https://mcp.supabase.com/mcp', category: 'data' },
  { id: 'com.neon/mcp', title: 'Neon', description: 'Postgres databases on Neon.', url: 'https://mcp.neon.tech/mcp', category: 'data' },
  { id: 'com.figma.mcp/mcp', title: 'Figma', description: 'Design files and components in Figma.', url: 'https://mcp.figma.com/mcp', category: 'design' },
  { id: 'com.canva.mcp/mcp', title: 'Canva', description: 'Designs and brand assets in Canva.', url: 'https://mcp.canva.com/mcp', category: 'design' },
  { id: 'com.stripe/mcp', title: 'Stripe', description: 'Customers, payments and invoices in Stripe.', url: 'https://mcp.stripe.com', category: 'payments' },
  { id: 'com.paypal.mcp/mcp', title: 'PayPal', description: 'Invoices, orders and payments in PayPal.', url: 'https://mcp.paypal.com/mcp', category: 'payments' },
  { id: 'com.resend/mcp', title: 'Resend', description: 'Sending email through Resend.', url: 'https://mcp.resend.com/mcp', category: 'email' },
  { id: 'com.zapier/mcp', title: 'Zapier', description: 'Actions in thousands of apps through Zapier.', url: 'https://mcp.zapier.com/api/v1/connect', category: 'automation' },
  { id: 'io.github.ComposioHQ/composio', title: 'Composio', description: 'Actions in hundreds of apps through Composio, which keeps the sign-ins.', url: 'https://connect.composio.dev/mcp', category: 'automation' },
  { id: 'io.github.upstash/context7', title: 'Context7', description: 'Current docs and code examples for code libraries.', url: 'https://mcp.context7.com/mcp', category: 'code' },
];

/**
 * P12-K5: named sets of vetted apps. Searching a set's words (in English or Arabic) finds its
 * apps, so "small business" brings up the shop, payments, site and bookkeeping-adjacent apps
 * together. Only vetted ids belong here; a set never adds an app to the list.
 */
export const CATALOGUE_SETS = {
  small_business: {
    words: [
      'small business',
      'small-business',
      'smb',
      '\u0623\u0639\u0645\u0627\u0644 \u0635\u063a\u064a\u0631\u0629',
      '\u0627\u0644\u0623\u0639\u0645\u0627\u0644 \u0627\u0644\u0635\u063a\u064a\u0631\u0629',
      '\u0645\u0634\u0631\u0648\u0639 \u0635\u063a\u064a\u0631',
    ],
    ids: [
      'com.stripe/mcp',
      'com.paypal.mcp/mcp',
      'com.wix/mcp',
      'com.webflow/mcp',
      'com.namecheap.mcp/namecheap',
      'com.notion/mcp',
      'com.monday/monday.com',
      'com.airtable/mcp',
      'com.canva.mcp/mcp',
      'com.resend/mcp',
      'com.zapier/mcp',
    ],
  },
} as const satisfies Record<string, { readonly words: readonly string[]; readonly ids: readonly string[] }>;
export type CatalogueSetName = keyof typeof CATALOGUE_SETS;

const SET_WORDS_BY_ID = new Map<string, string>();
for (const set of Object.values(CATALOGUE_SETS)) {
  for (const id of set.ids) SET_WORDS_BY_ID.set(id, `${SET_WORDS_BY_ID.get(id) ?? ''} ${set.words.join(' ')}`);
}

/**
 * The lower-case text a search matches: title, id and description, plus the words of any set a
 * vetted entry is in. Community entries never carry set words.
 */
export function catalogueSearchText(entry: CatalogueEntry): string {
  const sets = entry.tier === 'vetted' ? (SET_WORDS_BY_ID.get(entry.id) ?? '') : '';
  return `${entry.title} ${entry.id} ${entry.description}${sets}`.toLowerCase();
}

export const VETTED: readonly CatalogueEntry[] = VETTED_LIST.map((entry) => ({
  ...entry,
  tier: 'vetted',
  websiteUrl: null,
  ownDomain: ownsHost(entry.id, entry.url),
}));

const VETTED_BY_ADDRESS = new Map(VETTED.map((entry) => [canonical(entry.url), entry]));

function canonical(url: string): string | null {
  try {
    return canonicalResource(url).toLowerCase();
  } catch {
    return null;
  }
}

/** The vetted entry for a server address (query and fragment ignored), or null. */
export function vettedFor(serverUrl: string): CatalogueEntry | null {
  const key = canonical(serverUrl);
  return key === null ? null : (VETTED_BY_ADDRESS.get(key) ?? null);
}

/** True when a connected server's tool hints may be believed (P6-B4): it is on the vetted list. */
export function trustsHints(serverUrl: string): boolean {
  return vettedFor(serverUrl) !== null;
}

/**
 * True when the publisher's reverse domain (`com.notion`, `com.canva.mcp`) names the host the
 * address is on, or a domain above it. `io.github.<user>` never does: anyone can publish there.
 */
export function ownsHost(serverName: string, url: string): boolean {
  const ns = serverName.split('/')[0] ?? '';
  const labels = ns.toLowerCase().split('.').filter((l) => l.length > 0);
  if (labels.length < 2 || (labels[0] === 'io' && labels[1] === 'github')) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  // com.canva.mcp owns mcp.canva.com; com.notion owns mcp.notion.com. Try the namespace and each
  // shorter prefix of it that still has two labels, so a sub-namespace still names its domain.
  for (let n = labels.length; n >= 2; n -= 1) {
    const domain = labels.slice(0, n).reverse().join('.');
    if (host === domain || host.endsWith(`.${domain}`)) return true;
  }
  return false;
}

/** A plain one-line text: no control or bidi-override characters, spaces folded, cut to `max`. */
export function plainText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  let out = '';
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    const control = code < 0x20 || (code >= 0x7f && code <= 0x9f);
    const bidi = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069) || code === 0x200e || code === 0x200f;
    const lineBreak = code === 0x2028 || code === 0x2029;
    out += control || bidi || lineBreak ? ' ' : ch;
  }
  out = out.replace(/\s+/g, ' ').trim();
  if ([...out].length <= max) return out;
  return `${[...out].slice(0, max - 1).join('').trimEnd()}…`;
}

/** An https address with no user, no fragment, no {template} and within the length cap; else null. */
export function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > CATALOGUE_URL_MAX) return null;
  if (/[{}\s]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.hash !== '') return null;
  return url.toString();
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** What one registry item means for a copy of the catalogue: keep this entry, or drop that name. */
export type RegistryChange = { readonly upsert: CatalogueEntry } | { readonly remove: string };

/**
 * One registry list item as a change, or null when it says nothing about the latest version.
 * The latest active version with a Streamable HTTP address on https is an upsert; the latest
 * version of a server that was deprecated or deleted, or no longer has such an address, removes it.
 * A vetted server keeps Majarra's own words and category; the registry's text is not used for it.
 */
export function readRegistryChange(raw: unknown): RegistryChange | null {
  const item = record(raw);
  const server = record(item?.['server']);
  const meta = record(record(item?.['_meta'])?.['io.modelcontextprotocol.registry/official']);
  if (!server || !meta || meta['isLatest'] !== true) return null;
  const name = server['name'];
  if (typeof name !== 'string' || name.length > NAME_MAX || !NAME.test(name)) return null;
  if (meta['status'] !== 'active') return { remove: name };
  const remotes = Array.isArray(server['remotes']) ? server['remotes'] : [];
  let url: string | null = null;
  for (const remote of remotes) {
    const r = record(remote);
    if (r?.['type'] !== 'streamable-http') continue;
    url = safeHttpsUrl(r['url']);
    if (url !== null) break;
  }
  if (url === null) return { remove: name };
  const vetted = vettedFor(url);
  if (vetted && vetted.id === name) return { upsert: vetted };
  const title = plainText(server['title'], CATALOGUE_TITLE_MAX) || plainText(name.split('/')[1], CATALOGUE_TITLE_MAX);
  return {
    upsert: {
      id: name,
      title,
      description: plainText(server['description'], CATALOGUE_DESCRIPTION_MAX),
      url,
      tier: 'community',
      category: 'other',
      websiteUrl: safeHttpsUrl(server['websiteUrl']),
      ownDomain: ownsHost(name, url),
    },
  };
}

/** One registry list item as a catalogue entry, or null when it is not one we can connect. */
export function readRegistryItem(raw: unknown): CatalogueEntry | null {
  const change = readRegistryChange(raw);
  return change && 'upsert' in change ? change.upsert : null;
}

/** A registry list page: its connectable entries and the cursor for the next page. */
export interface RegistryPage {
  readonly entries: readonly CatalogueEntry[];
  /** Names whose latest version can no longer be connected (deprecated, deleted, no https address). */
  readonly removed: readonly string[];
  readonly nextCursor: string | null;
  /** Items the page listed that we could not use (old versions, stdio only, malformed). */
  readonly skipped: number;
}

export function readRegistryPage(raw: unknown): RegistryPage {
  const page = record(raw);
  const servers = Array.isArray(page?.['servers']) ? (page['servers'] as unknown[]) : null;
  if (!servers) throw new CatalogueError('BAD_RESPONSE');
  const entries: CatalogueEntry[] = [];
  const removed: string[] = [];
  for (const item of servers) {
    const change = readRegistryChange(item);
    if (change && 'upsert' in change) entries.push(change.upsert);
    else if (change) removed.push(change.remove);
  }
  const cursor = record(page?.['metadata'])?.['nextCursor'];
  const nextCursor = typeof cursor === 'string' && cursor.length > 0 && cursor.length <= 400 ? cursor : null;
  return { entries, removed, nextCursor, skipped: servers.length - entries.length };
}

export type CatalogueErrorCode = 'UNAVAILABLE' | 'BAD_RESPONSE' | 'TOO_LARGE' | 'TIMEOUT';

export class CatalogueError extends Error {
  constructor(readonly code: CatalogueErrorCode) {
    super(`Connector catalogue: ${code}`);
    this.name = 'CatalogueError';
  }
}

/**
 * Vetted first (in list order), then community entries by title; one entry per address, the
 * vetted one winning. Search matches title, id, description and set words, case-insensitive.
 */
export function mergeCatalogue(community: readonly CatalogueEntry[], query = ''): CatalogueEntry[] {
  const seen = new Set<string>();
  const out: CatalogueEntry[] = [];
  const q = query.trim().toLowerCase();
  const matches = (e: CatalogueEntry) => q === '' || catalogueSearchText(e).includes(q);
  for (const entry of VETTED) {
    seen.add(canonical(entry.url) ?? entry.url);
    if (matches(entry)) out.push(entry);
  }
  const rest = community
    .filter((e) => e.tier === 'community')
    .filter((e) => {
      const key = canonical(e.url) ?? e.url;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .filter(matches)
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return out.concat(rest);
}
