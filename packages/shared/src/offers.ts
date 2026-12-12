import { z } from 'zod';

/**
 * P12-G1: Majarra notices what is coming (a meeting on the person's calendar in the next day, a
 * recent mail that names a deadline) and offers to take it. An offer never acts: taking it only
 * puts a draft in a new chat for the person to read, change and send. Titles come from the
 * person's own calendar and mail, so they are data: the renderer quotes them and never runs them.
 */

export const OFFER_SOURCES = ['calendar', 'mail'] as const;
/** Most offers open at once. */
export const OFFERS_OPEN_MAX = 10;
export const OFFER_TITLE_MAX = 120;
const OFFER_KEY = /^(calendar|mail):[\x21-\x7e]{1,180}$/;

export const offerViewSchema = z.strictObject({
  key: z.string().regex(OFFER_KEY),
  source: z.enum(OFFER_SOURCES),
  title: z.string().min(1).max(OFFER_TITLE_MAX),
  /** When it starts (calendar), or null for a mail. ISO. */
  at: z.iso.datetime({ offset: true }).nullable(),
});

export const offerRequestSchemas = {
  'offers.list': z.strictObject({}),
  // Taken or set aside: either way it is not offered again.
  'offers.close': z.strictObject({ key: z.string().regex(OFFER_KEY), taken: z.boolean() }),
} as const;

export const offerResponseSchemas = {
  'offers.list': z.strictObject({ offers: z.array(offerViewSchema).max(OFFERS_OPEN_MAX) }),
  'offers.close': z.strictObject({ closed: z.boolean() }),
} as const;

export type OfferChannel = keyof typeof offerRequestSchemas;
export const OFFER_CHANNELS: readonly OfferChannel[] = Object.freeze(Object.keys(offerRequestSchemas) as OfferChannel[]);

export type OfferSource = (typeof OFFER_SOURCES)[number];
export type OfferView = z.output<typeof offerViewSchema>;
export type OffersListResponse = z.output<(typeof offerResponseSchemas)['offers.list']>;
export type OffersCloseResponse = z.output<(typeof offerResponseSchemas)['offers.close']>;
