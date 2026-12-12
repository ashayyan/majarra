import { z } from 'zod';

/**
 * P5-B3: checking for a new Majarra version. Off by default. Main asks GitHub for the newest
 * published release of Majarra's own repository and compares it with this build's version. It
 * never downloads or installs anything: when a newer version is out, the person opens its page in
 * their own browser and runs the installer themselves, while the builds are not code-signed.
 * Drafts and pre-releases are never offered, so nothing shows until a release is published.
 */

/** Majarra's own repository. Main builds every address it opens from this, never from a reply. */
export const UPDATE_REPOSITORY = 'ashayyan/majarra';

/** How often the check runs on its own while it is on. */
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** A released version: three numbers, no pre-release part. */
export const RELEASE_VERSION_PATTERN = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

/** This build's own version, which may carry a pre-release part (0.2.0-beta.1). */
const buildVersion = z
  .string()
  .max(64)
  .regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}(-[0-9A-Za-z.-]{1,40})?$/);

export const updateSettingsSchema = z.strictObject({ check: z.boolean() });

export type UpdateSettings = z.output<typeof updateSettingsSchema>;

export const DEFAULT_UPDATE_SETTINGS: UpdateSettings = Object.freeze({ check: false });

/**
 * `off`: the check is off and has not run. `checking`: a check is under way. `current`: this is
 * the newest published version (also when nothing is published yet). `available`: `latest` is
 * newer. `failed`: the last check could not reach GitHub or read its answer.
 */
export const UPDATE_STATES = ['off', 'checking', 'current', 'available', 'failed'] as const;
export type UpdateState = (typeof UPDATE_STATES)[number];

export const updateStatusSchema = z.strictObject({
  check: z.boolean(),
  state: z.enum(UPDATE_STATES),
  current: buildVersion,
  latest: z.string().regex(RELEASE_VERSION_PATTERN).nullable(),
  /** When the last check finished, ms since the epoch. */
  checkedAt: z.number().int().nonnegative().nullable(),
});

export type UpdateStatus = z.output<typeof updateStatusSchema>;

export const updateRequestSchemas = {
  'updates.status': z.strictObject({}),
  // Turn the daily check on or off. On also checks once now.
  'updates.setCheck': updateSettingsSchema,
  // Check now, on the person's press, whether or not the daily check is on.
  'updates.checkNow': z.strictObject({}),
  // Open the newer version's release page in the default browser. Main builds the address.
  'updates.openPage': z.strictObject({}),
} as const;

export const updateResponseSchemas = {
  'updates.status': updateStatusSchema,
  'updates.setCheck': updateStatusSchema,
  'updates.checkNow': updateStatusSchema,
  'updates.openPage': z.strictObject({ opened: z.boolean() }),
} as const;

export type UpdateChannel = keyof typeof updateRequestSchemas;
export const UPDATE_CHANNELS: readonly UpdateChannel[] = Object.freeze(Object.keys(updateRequestSchemas) as UpdateChannel[]);

export type UpdateOpenPageResponse = z.output<(typeof updateResponseSchemas)['updates.openPage']>;

/** The release page for a released version, on Majarra's own repository. */
export function releasePageUrl(version: string): string | null {
  if (!RELEASE_VERSION_PATTERN.test(version)) return null;
  return `https://github.com/${UPDATE_REPOSITORY}/releases/tag/v${version}`;
}

const parts = (version: string): [number, number, number, string | null] | null => {
  const m = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-([0-9A-Za-z.-]{1,40}))?$/.exec(version);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? null];
};

/**
 * Whether released version `latest` is newer than this build's `current`. A pre-release build
 * (1.2.0-beta.1) is older than its release (1.2.0). Anything unreadable is never newer.
 */
export function isNewerRelease(latest: string, current: string): boolean {
  if (!RELEASE_VERSION_PATTERN.test(latest)) return false;
  const a = parts(latest);
  const b = parts(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return (a[i] as number) > (b[i] as number);
  }
  return b[3] !== null;
}
