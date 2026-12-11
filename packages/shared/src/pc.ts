import { z } from 'zod';

/**
 * P11-B10: the PC apps a bot may use, named by their program file (`spotify.exe`). Off by
 * default: an empty list means no control of the PC for that bot.
 */

/** Most apps one bot may be allowed. */
export const PC_APPS_MAX = 32;

/** A program file name: no folder, ends in .exe, plain letters, digits, dot, dash, underscore, space. */
const EXE = /^[a-z0-9][a-z0-9._ -]{0,95}\.exe$/;

/**
 * The program file as Majarra keeps it (lower case, no folder), or null when it is not one. A
 * path is cut to its file name, so `C:\\Program Files\\Spotify\\Spotify.exe` keeps `spotify.exe`.
 */
export function pcAppExe(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value
    .normalize('NFKC')
    .trim()
    .replace(/^.*[\\/]/, '')
    .toLowerCase();
  return EXE.test(name) ? name : null;
}

/** Longest name the person may type for one app, before it is cut to its program file. */
export const PC_APP_INPUT_MAX = 260;

const botId = z.uuid();
const appName = z
  .string()
  .max(PC_APP_INPUT_MAX)
  .refine((v) => pcAppExe(v) !== null, { message: 'Not a program file' });

/** Control of the PC as the window sees it (P11-B10). */
export const pcStateSchema = z.strictObject({
  /** False while the driver that clicks and types is not on this computer (P4-B1). */
  ready: z.boolean(),
  /** The bots that hold control now, for the bar with Stop. */
  active: z.array(botId).max(64),
});
export type PcState = z.infer<typeof pcStateSchema>;

export const botPcAppsSchema = z.strictObject({
  botId,
  apps: z.array(z.string().max(100)).max(PC_APPS_MAX),
});
export type BotPcAppsView = z.infer<typeof botPcAppsSchema>;

/**
 * Only the person changes these, from the window. A bot can never allow an app or start
 * control for itself: none of this is offered on the MCP bridge.
 */
export const pcRequestSchemas = {
  // Who holds control now, and whether the PC can be controlled on this computer.
  'pc.get': z.strictObject({}),
  // The apps one bot may use.
  'pc.apps': z.strictObject({ botId }),
  // Replace that list; each name is kept as its program file.
  'pc.setApps': z.strictObject({ botId, apps: z.array(appName).max(PC_APPS_MAX) }),
  // The person starts control for a bot that has apps allowed.
  'pc.start': z.strictObject({ botId }),
  // The person stops one bot, or every bot when none is named.
  'pc.stop': z.strictObject({ botId: botId.optional() }),
} as const;

export const pcResponseSchemas = {
  'pc.get': pcStateSchema,
  'pc.apps': botPcAppsSchema,
  'pc.setApps': botPcAppsSchema,
  'pc.start': pcStateSchema,
  'pc.stop': pcStateSchema,
} as const;

export type PcChannel = keyof typeof pcRequestSchemas;
