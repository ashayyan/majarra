/**
 * P11-F7: the apps the gallery shows on the Connected apps screen, with how each one connects.
 *
 * Every entry is true as of its source note; nothing here is a guessed address:
 * - own: Majarra's own sign-in for Google (Gmail, Calendar, Drive), GitHub and Slack. The tile
 *   opens that section; the address is the one bridge.ts fixes for it.
 * - vetted: on Majarra's checked list in core/src/mcp/catalogue/catalogue.ts, same address
 *   (a test holds the two lists together).
 * - registry: the company's own entry in the official MCP registry
 *   (registry.modelcontextprotocol.io), name and Streamable HTTP address as the registry listed
 *   them on 2026-12-16. Connect looks the name up in the copy of the registry on this device and
 *   signs in to the address found there, so a changed or withdrawn entry is never used blind.
 *   These are community tier: their tool hints are not believed, and every write asks first.
 * - none: well-known apps whose company had no server of its own in the registry on 2026-12-16
 *   (third-party wrappers do not count). The tile says "Not available yet" and offers nothing.
 *
 * Brand names are proper nouns and stay as written in both languages; each purpose line is an
 * i18n key (galApp…) in ar.json and en.json.
 */
import type { MessageKey } from '../../i18n';

export const GALLERY_CATEGORIES = [
  'chat',
  'mail',
  'docs',
  'storage',
  'code',
  'design',
  'projects',
  'crm',
  'payments',
  'data',
  'cloud',
  'sites',
  'social',
  'media',
  'automation',
  'research',
] as const;
export type GalleryCategory = (typeof GALLERY_CATEGORIES)[number];

/** The apps that have their own section on the screen (Your Google, GitHub and Slack sign-ins). */
export type OwnApp = 'gmail' | 'calendar' | 'drive' | 'github' | 'slack';

export type GalleryConnect =
  | { readonly kind: 'own'; readonly app: OwnApp }
  | { readonly kind: 'vetted'; readonly url: string }
  | { readonly kind: 'registry'; readonly name: string; readonly url: string }
  | { readonly kind: 'none' };

export interface GalleryApp {
  /** Stable, lower-case; also the logo's key and the tile's data-app. */
  readonly id: string;
  readonly name: string;
  readonly category: GalleryCategory;
  /** One line on what a bot can do with it. */
  readonly purpose: MessageKey;
  readonly connect: GalleryConnect;
  /** Where the connect path was checked. */
  readonly source: string;
}

export const GALLERY_APPS: readonly GalleryApp[] = Object.freeze([
  { id: 'slack', name: 'Slack', category: 'chat', purpose: 'galAppSlack', connect: { kind: 'own', app: 'slack' }, source: 'Majarra\'s own sign-in (P6-B3, P6-B5, P6-B7)' },
  { id: 'zoom', name: 'Zoom', category: 'chat', purpose: 'galAppZoom', connect: { kind: 'registry', name: 'io.github.zoom/zoom-meetings', url: 'https://mcp.zoom.us/mcp/meeting/streamable' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'fireflies', name: 'Fireflies', category: 'chat', purpose: 'galAppFireflies', connect: { kind: 'registry', name: 'ai.fireflies/fireflies', url: 'https://api.fireflies.ai/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'teams', name: 'Microsoft Teams', category: 'chat', purpose: 'galAppTeams', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'discord', name: 'Discord', category: 'chat', purpose: 'galAppDiscord', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'whatsapp', name: 'WhatsApp', category: 'chat', purpose: 'galAppWhatsapp', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'gmail', name: 'Gmail', category: 'mail', purpose: 'galAppGmail', connect: { kind: 'own', app: 'gmail' }, source: 'Majarra\'s own sign-in (P6-B3, P6-B5, P6-B7)' },
  { id: 'gcal', name: 'Google Calendar', category: 'mail', purpose: 'galAppGcal', connect: { kind: 'own', app: 'calendar' }, source: 'Majarra\'s own sign-in (P6-B3, P6-B5, P6-B7)' },
  { id: 'resend', name: 'Resend', category: 'mail', purpose: 'galAppResend', connect: { kind: 'vetted', url: 'https://mcp.resend.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'agentmail', name: 'AgentMail', category: 'mail', purpose: 'galAppAgentmail', connect: { kind: 'registry', name: 'to.agentmail/agentmail', url: 'https://mcp.agentmail.to/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'outlook', name: 'Outlook', category: 'mail', purpose: 'galAppOutlook', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'calendly', name: 'Calendly', category: 'mail', purpose: 'galAppCalendly', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'notion', name: 'Notion', category: 'docs', purpose: 'galAppNotion', connect: { kind: 'vetted', url: 'https://mcp.notion.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'confluence', name: 'Confluence', category: 'docs', purpose: 'galAppConfluence', connect: { kind: 'vetted', url: 'https://mcp.atlassian.com/v2/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'evernote', name: 'Evernote', category: 'docs', purpose: 'galAppEvernote', connect: { kind: 'registry', name: 'com.evernote/mcp', url: 'https://mcp.evernote.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'craft', name: 'Craft', category: 'docs', purpose: 'galAppCraft', connect: { kind: 'registry', name: 'do.craft.mcp/server', url: 'https://mcp.craft.do/my/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'guru', name: 'Guru', category: 'docs', purpose: 'galAppGuru', connect: { kind: 'registry', name: 'com.getguru/mcp-server', url: 'https://mcp.api.getguru.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'mintlify', name: 'Mintlify', category: 'docs', purpose: 'galAppMintlify', connect: { kind: 'registry', name: 'com.mintlify/adminmcp', url: 'https://mcp.mintlify.com' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'pandadoc', name: 'PandaDoc', category: 'docs', purpose: 'galAppPandadoc', connect: { kind: 'registry', name: 'com.pandadoc.mcp/mcp', url: 'https://mcp.pandadoc.com/v1/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'typeform', name: 'Typeform', category: 'docs', purpose: 'galAppTypeform', connect: { kind: 'registry', name: 'com.typeform/typeform', url: 'https://api.typeform.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'jotform', name: 'Jotform', category: 'docs', purpose: 'galAppJotform', connect: { kind: 'registry', name: 'com.jotform/mcp', url: 'https://mcp.jotform.com/' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'coda', name: 'Coda', category: 'docs', purpose: 'galAppCoda', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'obsidian', name: 'Obsidian', category: 'docs', purpose: 'galAppObsidian', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'gdrive', name: 'Google Drive', category: 'storage', purpose: 'galAppGdrive', connect: { kind: 'own', app: 'drive' }, source: 'Majarra\'s own sign-in (P6-B3, P6-B5, P6-B7)' },
  { id: 'egnyte', name: 'Egnyte', category: 'storage', purpose: 'galAppEgnyte', connect: { kind: 'registry', name: 'com.egnyte/mcp-server', url: 'https://mcp-server.egnyte.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'cloudinary', name: 'Cloudinary', category: 'storage', purpose: 'galAppCloudinary', connect: { kind: 'registry', name: 'com.cloudinary/asset-management-mcp', url: 'https://asset-management.mcp.cloudinary.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'dropbox', name: 'Dropbox', category: 'storage', purpose: 'galAppDropbox', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'box', name: 'Box', category: 'storage', purpose: 'galAppBox', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'onedrive', name: 'OneDrive', category: 'storage', purpose: 'galAppOnedrive', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'github', name: 'GitHub', category: 'code', purpose: 'galAppGithub', connect: { kind: 'own', app: 'github' }, source: 'Majarra\'s own sign-in (P6-B3, P6-B5, P6-B7)' },
  { id: 'gitlab', name: 'GitLab', category: 'code', purpose: 'galAppGitlab', connect: { kind: 'vetted', url: 'https://gitlab.com/api/v4/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'sentry', name: 'Sentry', category: 'code', purpose: 'galAppSentry', connect: { kind: 'vetted', url: 'https://mcp.sentry.dev/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'context7', name: 'Context7', category: 'code', purpose: 'galAppContext7', connect: { kind: 'vetted', url: 'https://mcp.context7.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'postman', name: 'Postman', category: 'code', purpose: 'galAppPostman', connect: { kind: 'registry', name: 'com.postman/postman-mcp-server', url: 'https://mcp.postman.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'huggingface', name: 'Hugging Face', category: 'code', purpose: 'galAppHuggingface', connect: { kind: 'registry', name: 'co.huggingface/hf-mcp-server', url: 'https://huggingface.co/mcp?login' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'circleci', name: 'CircleCI', category: 'code', purpose: 'galAppCircleci', connect: { kind: 'registry', name: 'com.circleci/mcp', url: 'https://mcp.circleci.com/v1/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'jam', name: 'Jam', category: 'code', purpose: 'galAppJam', connect: { kind: 'registry', name: 'dev.jam/jam', url: 'https://mcp.jam.dev/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'bitbucket', name: 'Bitbucket', category: 'code', purpose: 'galAppBitbucket', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'figma', name: 'Figma', category: 'design', purpose: 'galAppFigma', connect: { kind: 'vetted', url: 'https://mcp.figma.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'canva', name: 'Canva', category: 'design', purpose: 'galAppCanva', connect: { kind: 'vetted', url: 'https://mcp.canva.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'miro', name: 'Miro', category: 'design', purpose: 'galAppMiro', connect: { kind: 'registry', name: 'io.github.miroapp/mcp-server', url: 'https://mcp.miro.com/' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'lucid', name: 'Lucid', category: 'design', purpose: 'galAppLucid', connect: { kind: 'registry', name: 'app.lucid.mcp/lucid', url: 'https://mcp.lucid.app/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'whimsical', name: 'Whimsical', category: 'design', purpose: 'galAppWhimsical', connect: { kind: 'registry', name: 'com.whimsical/mcp', url: 'https://mcp.whimsical.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'adobe', name: 'Adobe Express', category: 'design', purpose: 'galAppAdobe', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'framer', name: 'Framer', category: 'design', purpose: 'galAppFramer', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'jira', name: 'Jira', category: 'projects', purpose: 'galAppJira', connect: { kind: 'vetted', url: 'https://mcp.atlassian.com/v2/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'linear', name: 'Linear', category: 'projects', purpose: 'galAppLinear', connect: { kind: 'vetted', url: 'https://mcp.linear.app/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'monday', name: 'monday.com', category: 'projects', purpose: 'galAppMonday', connect: { kind: 'vetted', url: 'https://mcp.monday.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'todoist', name: 'Todoist', category: 'projects', purpose: 'galAppTodoist', connect: { kind: 'registry', name: 'net.todoist/mcp', url: 'https://ai.todoist.net/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'basecamp', name: 'Basecamp', category: 'projects', purpose: 'galAppBasecamp', connect: { kind: 'registry', name: 'com.basecamp/mcp', url: 'https://mcp.basecamp.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'productboard', name: 'Productboard', category: 'projects', purpose: 'galAppProductboard', connect: { kind: 'registry', name: 'com.productboard/productboard', url: 'https://mcp.productboard.com' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'asana', name: 'Asana', category: 'projects', purpose: 'galAppAsana', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'clickup', name: 'ClickUp', category: 'projects', purpose: 'galAppClickup', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'trello', name: 'Trello', category: 'projects', purpose: 'galAppTrello', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'close', name: 'Close', category: 'crm', purpose: 'galAppClose', connect: { kind: 'registry', name: 'com.close/close-mcp', url: 'https://mcp.close.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'apollo', name: 'Apollo', category: 'crm', purpose: 'galAppApollo', connect: { kind: 'registry', name: 'io.github.apolloio/apollo-mcp', url: 'https://mcp.apollo.io/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'hubspot', name: 'HubSpot', category: 'crm', purpose: 'galAppHubspot', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'salesforce', name: 'Salesforce', category: 'crm', purpose: 'galAppSalesforce', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'pipedrive', name: 'Pipedrive', category: 'crm', purpose: 'galAppPipedrive', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'intercom', name: 'Intercom', category: 'crm', purpose: 'galAppIntercom', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'zendesk', name: 'Zendesk', category: 'crm', purpose: 'galAppZendesk', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'stripe', name: 'Stripe', category: 'payments', purpose: 'galAppStripe', connect: { kind: 'vetted', url: 'https://mcp.stripe.com' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'paypal', name: 'PayPal', category: 'payments', purpose: 'galAppPaypal', connect: { kind: 'vetted', url: 'https://mcp.paypal.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'salla', name: 'Salla', category: 'payments', purpose: 'galAppSalla', connect: { kind: 'registry', name: 'dev.salla/merchant', url: 'https://mcp.salla.dev/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'paddle', name: 'Paddle', category: 'payments', purpose: 'galAppPaddle', connect: { kind: 'registry', name: 'com.paddle/mcp', url: 'https://mcp.paddle.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'checkout', name: 'Checkout.com', category: 'payments', purpose: 'galAppCheckout', connect: { kind: 'registry', name: 'io.github.checkout/mcp', url: 'https://mcp.checkout.com' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'shopify', name: 'Shopify', category: 'payments', purpose: 'galAppShopify', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'square', name: 'Square', category: 'payments', purpose: 'galAppSquare', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'quickbooks', name: 'QuickBooks', category: 'payments', purpose: 'galAppQuickbooks', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'xero', name: 'Xero', category: 'payments', purpose: 'galAppXero', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'airtable', name: 'Airtable', category: 'data', purpose: 'galAppAirtable', connect: { kind: 'vetted', url: 'https://mcp.airtable.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'supabase', name: 'Supabase', category: 'data', purpose: 'galAppSupabase', connect: { kind: 'vetted', url: 'https://mcp.supabase.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'neon', name: 'Neon', category: 'data', purpose: 'galAppNeon', connect: { kind: 'vetted', url: 'https://mcp.neon.tech/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'planetscale', name: 'PlanetScale', category: 'data', purpose: 'galAppPlanetscale', connect: { kind: 'registry', name: 'io.github.planetscale/mcp-server', url: 'https://mcp.pscale.dev/mcp/planetscale' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'prisma', name: 'Prisma', category: 'data', purpose: 'galAppPrisma', connect: { kind: 'registry', name: 'io.prisma/mcp', url: 'https://mcp.prisma.io/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'upstash', name: 'Upstash', category: 'data', purpose: 'galAppUpstash', connect: { kind: 'registry', name: 'io.github.upstash/upstash-mcp-server', url: 'https://mcp.upstash.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'motherduck', name: 'MotherDuck', category: 'data', purpose: 'galAppMotherduck', connect: { kind: 'registry', name: 'io.github.motherduckdb/motherduck', url: 'https://api.motherduck.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'firestore', name: 'Firestore', category: 'data', purpose: 'galAppFirestore', connect: { kind: 'registry', name: 'com.googleapis.firestore/mcp', url: 'https://firestore.googleapis.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'algolia', name: 'Algolia', category: 'data', purpose: 'galAppAlgolia', connect: { kind: 'registry', name: 'io.github.algolia/algolia-productivity', url: 'https://mcp.algolia.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'posthog', name: 'PostHog', category: 'data', purpose: 'galAppPosthog', connect: { kind: 'registry', name: 'com.posthog/mcp', url: 'https://mcp.posthog.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'amplitude', name: 'Amplitude', category: 'data', purpose: 'galAppAmplitude', connect: { kind: 'registry', name: 'com.amplitude/mcp-server', url: 'https://mcp.amplitude.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'grafana', name: 'Grafana', category: 'data', purpose: 'galAppGrafana', connect: { kind: 'registry', name: 'io.github.grafana/mcp-grafana', url: 'https://mcp.grafana.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'honeycomb', name: 'Honeycomb', category: 'data', purpose: 'galAppHoneycomb', connect: { kind: 'registry', name: 'io.honeycomb/mcp', url: 'https://mcp.honeycomb.io/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'axiom', name: 'Axiom', category: 'data', purpose: 'galAppAxiom', connect: { kind: 'registry', name: 'co.axiom/mcp', url: 'https://mcp.axiom.co/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'pagerduty', name: 'PagerDuty', category: 'data', purpose: 'galAppPagerduty', connect: { kind: 'registry', name: 'io.github.PagerDuty/pagerduty-mcp', url: 'https://mcp.pagerduty.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'rootly', name: 'Rootly', category: 'data', purpose: 'galAppRootly', connect: { kind: 'registry', name: 'com.rootly/mcp-server', url: 'https://mcp.rootly.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'mongodb', name: 'MongoDB', category: 'data', purpose: 'galAppMongodb', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'snowflake', name: 'Snowflake', category: 'data', purpose: 'galAppSnowflake', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'datadog', name: 'Datadog', category: 'data', purpose: 'galAppDatadog', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'mixpanel', name: 'Mixpanel', category: 'data', purpose: 'galAppMixpanel', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'vercel', name: 'Vercel', category: 'cloud', purpose: 'galAppVercel', connect: { kind: 'vetted', url: 'https://mcp.vercel.com' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'cloudflare', name: 'Cloudflare', category: 'cloud', purpose: 'galAppCloudflare', connect: { kind: 'registry', name: 'com.cloudflare.mcp/mcp', url: 'https://docs.mcp.cloudflare.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'railway', name: 'Railway', category: 'cloud', purpose: 'galAppRailway', connect: { kind: 'registry', name: 'com.railway/mcp', url: 'https://mcp.railway.com/' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'fly', name: 'Fly.io', category: 'cloud', purpose: 'galAppFly', connect: { kind: 'registry', name: 'io.fly/fly-mcp', url: 'https://mcp.fly.io' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'digitalocean', name: 'DigitalOcean', category: 'cloud', purpose: 'galAppDigitalocean', connect: { kind: 'registry', name: 'com.digitalocean/mcp', url: 'https://mcp.digitalocean.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'cloudrun', name: 'Google Cloud Run', category: 'cloud', purpose: 'galAppCloudrun', connect: { kind: 'registry', name: 'com.googleapis.run/mcp', url: 'https://run.googleapis.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'hostinger', name: 'Hostinger', category: 'cloud', purpose: 'galAppHostinger', connect: { kind: 'registry', name: 'io.github.hostinger/hostinger-api-mcp', url: 'https://mcp.hostinger.com' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'netlify', name: 'Netlify', category: 'cloud', purpose: 'galAppNetlify', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'aws', name: 'AWS', category: 'cloud', purpose: 'galAppAws', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'webflow', name: 'Webflow', category: 'sites', purpose: 'galAppWebflow', connect: { kind: 'vetted', url: 'https://mcp.webflow.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'wix', name: 'Wix', category: 'sites', purpose: 'galAppWix', connect: { kind: 'vetted', url: 'https://mcp.wix.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'namecheap', name: 'Namecheap', category: 'sites', purpose: 'galAppNamecheap', connect: { kind: 'vetted', url: 'https://mcp.namecheap.com/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'sanity', name: 'Sanity', category: 'sites', purpose: 'galAppSanity', connect: { kind: 'registry', name: 'io.sanity.www/mcp', url: 'https://mcp.sanity.io' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'wordpress', name: 'WordPress', category: 'sites', purpose: 'galAppWordpress', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'squarespace', name: 'Squarespace', category: 'sites', purpose: 'galAppSquarespace', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'buffer', name: 'Buffer', category: 'social', purpose: 'galAppBuffer', connect: { kind: 'registry', name: 'com.buffer/mcp', url: 'https://mcp.buffer.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'beehiiv', name: 'beehiiv', category: 'social', purpose: 'galAppBeehiiv', connect: { kind: 'registry', name: 'com.beehiiv/beehiiv', url: 'https://mcp.beehiiv.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'producthunt', name: 'Product Hunt', category: 'social', purpose: 'galAppProducthunt', connect: { kind: 'registry', name: 'com.producthunt/mcp', url: 'https://mcp.producthunt.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'bitly', name: 'Bitly', category: 'social', purpose: 'galAppBitly', connect: { kind: 'registry', name: 'com.bitly/mcp', url: 'https://api-ssl.bitly.com/v4/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'ahrefs', name: 'Ahrefs', category: 'social', purpose: 'galAppAhrefs', connect: { kind: 'registry', name: 'com.ahrefs/mcp', url: 'https://api.ahrefs.com/mcp/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'mailchimp', name: 'Mailchimp', category: 'social', purpose: 'galAppMailchimp', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'x', name: 'X', category: 'social', purpose: 'galAppX', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'linkedin', name: 'LinkedIn', category: 'social', purpose: 'galAppLinkedin', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'youtube', name: 'YouTube', category: 'social', purpose: 'galAppYoutube', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'instagram', name: 'Instagram', category: 'social', purpose: 'galAppInstagram', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'elevenlabs', name: 'ElevenLabs', category: 'media', purpose: 'galAppElevenlabs', connect: { kind: 'registry', name: 'io.elevenlabs/mcp', url: 'https://api.us.elevenlabs.io/v1/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'descript', name: 'Descript', category: 'media', purpose: 'galAppDescript', connect: { kind: 'registry', name: 'io.github.descriptinc/descript', url: 'https://api.descript.com/v2/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'mux', name: 'Mux', category: 'media', purpose: 'galAppMux', connect: { kind: 'registry', name: 'com.mux/mcp', url: 'https://mcp.mux.com' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'zapier', name: 'Zapier', category: 'automation', purpose: 'galAppZapier', connect: { kind: 'vetted', url: 'https://mcp.zapier.com/api/v1/connect' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'composio', name: 'Composio', category: 'automation', purpose: 'galAppComposio', connect: { kind: 'vetted', url: 'https://connect.composio.dev/mcp' }, source: 'Majarra\'s checked list (core/src/mcp/catalogue/catalogue.ts)' },
  { id: 'make', name: 'Make', category: 'automation', purpose: 'galAppMake', connect: { kind: 'registry', name: 'com.make/mcp-server', url: 'https://mcp.make.com/v2' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'ifttt', name: 'IFTTT', category: 'automation', purpose: 'galAppIfttt', connect: { kind: 'registry', name: 'com.ifttt/mcp', url: 'https://ifttt.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'n8n', name: 'n8n', category: 'automation', purpose: 'galAppN8n', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
  { id: 'exa', name: 'Exa', category: 'research', purpose: 'galAppExa', connect: { kind: 'registry', name: 'ai.exa/exa', url: 'https://mcp.exa.ai/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'firecrawl', name: 'Firecrawl', category: 'research', purpose: 'galAppFirecrawl', connect: { kind: 'registry', name: 'io.github.firecrawl/firecrawl-mcp-server', url: 'https://mcp.firecrawl.dev/v2/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'apify', name: 'Apify', category: 'research', purpose: 'galAppApify', connect: { kind: 'registry', name: 'com.apify/apify-mcp-server', url: 'https://mcp.apify.com/' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'serpapi', name: 'SerpApi', category: 'research', purpose: 'galAppSerpapi', connect: { kind: 'registry', name: 'io.github.serpapi/serpapi-mcp', url: 'https://mcp.serpapi.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'browserless', name: 'Browserless', category: 'research', purpose: 'galAppBrowserless', connect: { kind: 'registry', name: 'io.browserless/mcp', url: 'https://mcp.browserless.io/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'googlemaps', name: 'Google Maps', category: 'research', purpose: 'galAppGooglemaps', connect: { kind: 'registry', name: 'com.googleapis.mapstools/mcp', url: 'https://mapstools.googleapis.com/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'mslearn', name: 'Microsoft Learn', category: 'research', purpose: 'galAppMslearn', connect: { kind: 'registry', name: 'com.microsoft/microsoft-learn-mcp', url: 'https://learn.microsoft.com/api/mcp' }, source: 'Official MCP registry, the vendor\'s own entry, checked 2026-12-16' },
  { id: 'perplexity', name: 'Perplexity', category: 'research', purpose: 'galAppPerplexity', connect: { kind: 'none' }, source: 'No vendor-hosted server in the official MCP registry on 2026-12-16' },
] satisfies GalleryApp[]);
