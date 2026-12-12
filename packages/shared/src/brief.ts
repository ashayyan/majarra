import { z } from 'zod';
import { OFFER_TITLE_MAX } from './offers.js';

/**
 * P12-G4: a morning brief at a set time, made from the person's connected calendar and Gmail and
 * Majarra's own jobs: today's meetings, recent mail that names a deadline, and how many jobs wait
 * on the person. It is made in main without a model (no tokens spent) and only read: the window
 * shows it, and "Plan my day" puts a draft in a new chat for the person to send. Off until the
 * person turns it on.
 */

export const BRIEF_MEETINGS_MAX = 20;
export const BRIEF_DEADLINES_MAX = 10;
export const BRIEF_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const briefSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  /** Local time, 24-hour HH:MM. */
  time: z.string().regex(BRIEF_TIME),
});

const title = z.string().min(1).max(OFFER_TITLE_MAX);

export const briefViewSchema = z.strictObject({
  /** The local day it is for, YYYY-MM-DD. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  madeAt: z.iso.datetime({ offset: true }),
  meetings: z.array(z.strictObject({ title, at: z.iso.datetime({ offset: true }) })).max(BRIEF_MEETINGS_MAX),
  deadlines: z.array(title).max(BRIEF_DEADLINES_MAX),
  /** Jobs waiting on the person now. */
  waiting: z.int().min(0),
  /** Which sources could be read: a brief with none says to connect an app. */
  calendar: z.boolean(),
  mail: z.boolean(),
});

export const briefRequestSchemas = {
  'brief.get': z.strictObject({}),
  'brief.set': briefSettingsSchema,
  // Make today's brief now, whatever the set time.
  'brief.now': z.strictObject({}),
} as const;

export const briefResponseSchemas = {
  'brief.get': z.strictObject({ settings: briefSettingsSchema, today: briefViewSchema.nullable() }),
  'brief.set': z.strictObject({ settings: briefSettingsSchema }),
  'brief.now': z.strictObject({ today: briefViewSchema }),
} as const;

export type BriefChannel = keyof typeof briefRequestSchemas;
export const BRIEF_CHANNELS: readonly BriefChannel[] = Object.freeze(Object.keys(briefRequestSchemas) as BriefChannel[]);

export type BriefSettings = z.output<typeof briefSettingsSchema>;
export type BriefView = z.output<typeof briefViewSchema>;
export type BriefGetResponse = z.output<(typeof briefResponseSchemas)['brief.get']>;
export type BriefSetResponse = z.output<(typeof briefResponseSchemas)['brief.set']>;
export type BriefNowResponse = z.output<(typeof briefResponseSchemas)['brief.now']>;
