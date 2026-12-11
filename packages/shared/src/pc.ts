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
