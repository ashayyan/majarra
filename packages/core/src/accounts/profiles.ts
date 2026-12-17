/**
 * Accounts (owner, 2026-12-17): a second plan of the same CLI runs as its own profile. Majarra
 * makes an empty folder for it and starts the CLI with the CLI's own documented variable pointing
 * there; the CLI keeps its sign-in in that folder. Majarra never reads, copies or moves anything
 * inside it: it only passes the folder's path to the CLI.
 */
export const PROFILE_ENV: Readonly<Record<string, string>> = Object.freeze({
  claude: 'CLAUDE_CONFIG_DIR',
  codex: 'CODEX_HOME',
});

/** The environment that points the engine's CLI at the profile folder; null when it has no profiles. */
export function profileEnv(engine: string, dir: string): Record<string, string> | null {
  const name = PROFILE_ENV[engine];
  return name === undefined ? null : { [name]: dir };
}
