import { z } from 'zod';

/**
 * The connector catalogue over IPC (P11-B3, P11-F3). The renderer searches the catalogue kept on
 * the device and asks main to bring it up to date from the official MCP registry. Everything here
 * is a copy of a public list: no request carries anything but the words typed in the search box.
 * Entry text is the publisher's (for community entries) and is shown as plain text, never markup.
 */

export const CATALOGUE_QUERY_MAX = 100;
export const CATALOGUE_PAGE_MAX = 100;
export const CATALOGUE_OFFSET_MAX = 100_000;
export const CATALOGUE_TIERS = Object.freeze(['vetted', 'community'] as const);
export const CATALOGUE_CATEGORY_NAMES = Object.freeze([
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
] as const);

const httpsUrl = z
  .string()
  .min(9)
  .max(2000)
  .refine((v) => {
    try {
      const url = new URL(v);
      return url.protocol === 'https:' && url.username === '' && url.password === '' && url.hash === '';
    } catch {
      return false;
    }
  });

export const catalogueEntryViewSchema = z.strictObject({
  id: z.string().min(3).max(200),
  title: z.string().min(1).max(100),
  description: z.string().max(300),
  url: httpsUrl,
  tier: z.enum(CATALOGUE_TIERS),
  category: z.enum(CATALOGUE_CATEGORY_NAMES),
  websiteUrl: httpsUrl.nullable(),
  ownDomain: z.boolean(),
});
export type CatalogueEntryView = z.output<typeof catalogueEntryViewSchema>;

const statusSchema = z.strictObject({
  /** Community entries kept on the device. */
  count: z.number().int().nonnegative(),
  syncedAt: z.string().max(40).nullable(),
  fullAt: z.string().max(40).nullable(),
});
export type CatalogueStatusView = z.output<typeof statusSchema>;

export const catalogueRequestSchemas = {
  'catalogue.search': z.strictObject({
    query: z.string().max(CATALOGUE_QUERY_MAX).optional(),
    offset: z.number().int().min(0).max(CATALOGUE_OFFSET_MAX).optional(),
    limit: z.number().int().min(1).max(CATALOGUE_PAGE_MAX).optional(),
  }),
  /** Read the registry now (in full weekly, else what changed) and keep it. */
  'catalogue.refresh': z.strictObject({}),
} as const;

export const catalogueResponseSchemas = {
  'catalogue.search': z.strictObject({
    entries: z.array(catalogueEntryViewSchema).max(CATALOGUE_PAGE_MAX),
    total: z.number().int().nonnegative(),
    status: statusSchema,
  }),
  'catalogue.refresh': statusSchema,
} as const;

export type CatalogueChannel = keyof typeof catalogueRequestSchemas;
export type CatalogueSearchResponse = z.output<(typeof catalogueResponseSchemas)['catalogue.search']>;
export type CatalogueRefreshResponse = z.output<(typeof catalogueResponseSchemas)['catalogue.refresh']>;

/** The registry could not be read just now (offline, slow, too large or a bad answer). */
export const CATALOGUE_ERROR_CODES = Object.freeze(['CATALOGUE_UNAVAILABLE'] as const);
export type CatalogueErrorCode = (typeof CATALOGUE_ERROR_CODES)[number];
