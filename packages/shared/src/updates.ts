import { z } from 'zod';

/**
 * P5-B3: new Majarra versions. On by default for installed release builds (2026-12-17, the owner:
 * "I don't want to install the app by hand every time"); the person can turn it off in Settings.
 *
 * Two modes, chosen by main for the build it runs in:
 * - `auto` (the Windows installer): electron-updater checks Majarra's own GitHub releases, downloads
 *   a newer version in the background, checks its sha512 against the release's latest.yml, and
 *   installs it when the person restarts (Restart now) or quits (Later). A beta build follows newer
 *   betas and releases; a release build follows releases only.
 * - `notify` (macOS, Linux, builds that cannot update themselves): main asks GitHub for the newest
 *   published release and only tells the person, who opens its page in their own browser.
 * Drafts are never offered, so nothing shows until a release is published.
 */

/** Majarra's own repository. Main builds every address it opens from this, never from a reply. */
export const UPDATE_REPOSITORY = 'ashayyan/majarra';

/** How often the check runs on its own while it is on. */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** A released version: three numbers, no pre-release part. */
export const RELEASE_VERSION_PATTERN = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

/** This build's own version, which may carry a pre-release part (0.2.0-beta.1). */
const buildVersion = z
  .string()
  .max(64)
  .regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}(-[0-9A-Za-z.-]{1,40})?$/);

export const updateSettingsSchema = z.strictObject({ check: z.boolean() });

export type UpdateSettings = z.output<typeof updateSettingsSchema>;

export const DEFAULT_UPDATE_SETTINGS: UpdateSettings = Object.freeze({ check: true });

/**
 * `off`: updates are off and nothing has run. `checking`: a check is under way. `current`: this is
 * the newest published version (also when nothing is published yet). `available` (notify mode):
 * `latest` is newer; its page can be opened. `downloading` (auto mode): `latest` is coming down in
 * the background, `progress` per cent. `ready` (auto mode): `latest` is downloaded and checked;
 * it installs on Restart now or when Majarra quits. `failed`: the last check or download failed.
 */
export const UPDATE_STATES = ['off', 'checking', 'current', 'available', 'downloading', 'ready', 'failed'] as const;
export type UpdateState = (typeof UPDATE_STATES)[number];

export const UPDATE_MODES = ['auto', 'notify'] as const;
export type UpdateMode = (typeof UPDATE_MODES)[number];

export const updateStatusSchema = z.strictObject({
  check: z.boolean(),
  state: z.enum(UPDATE_STATES),
  mode: z.enum(UPDATE_MODES),
  current: buildVersion,
  latest: buildVersion.nullable(),
  /** Per cent downloaded while `downloading`, else null. */
  progress: z.number().int().min(0).max(100).nullable(),
  /** True while a downloaded update waits and the person has not said Later to it. */
  notice: z.boolean(),
  /** When the last check finished, ms since the epoch. */
  checkedAt: z.number().int().nonnegative().nullable(),
});

/** Main pushes the whole status on UPDATES_CHANGED_CHANNEL whenever it changes. */
export const updatesChangedSchema = updateStatusSchema;

export type UpdatesChangedParseResult =
  | { ok: true; payload: UpdateStatus }
  | { ok: false; issues: Array<{ path: string; code: string }> };

export function parseUpdatesChangedPayload(payload: unknown): UpdatesChangedParseResult {
  const result = updatesChangedSchema.safeParse(payload);
  if (result.success) return { ok: true, payload: result.data };
  return { ok: false, issues: result.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}

export type UpdateStatus = z.output<typeof updateStatusSchema>;

export const updateRequestSchemas = {
  'updates.status': z.strictObject({}),
  // Turn the daily check on or off. On also checks once now.
  'updates.setCheck': updateSettingsSchema,
  // Check now, on the person's press, whether or not the daily check is on.
  'updates.checkNow': z.strictObject({}),
  // Open the newer version's release page in the default browser. Main builds the address.
  'updates.openPage': z.strictObject({}),
  // Auto mode, an update ready: quit and install it now, then start Majarra again.
  'updates.restart': z.strictObject({}),
  // Auto mode, an update ready: hide the notice; it installs when Majarra quits.
  'updates.later': z.strictObject({}),
} as const;

export const updateResponseSchemas = {
  'updates.status': updateStatusSchema,
  'updates.setCheck': updateStatusSchema,
  'updates.checkNow': updateStatusSchema,
  'updates.openPage': z.strictObject({ opened: z.boolean() }),
  'updates.restart': z.strictObject({ restarting: z.boolean() }),
  'updates.later': updateStatusSchema,
} as const;

export type UpdateChannel = keyof typeof updateRequestSchemas;
export const UPDATE_CHANNELS: readonly UpdateChannel[] = Object.freeze(Object.keys(updateRequestSchemas) as UpdateChannel[]);

export type UpdateOpenPageResponse = z.output<(typeof updateResponseSchemas)['updates.openPage']>;
export type UpdateRestartResponse = z.output<(typeof updateResponseSchemas)['updates.restart']>;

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
