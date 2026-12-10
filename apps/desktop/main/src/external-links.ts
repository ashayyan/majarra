/**
 * Links the renderer may open in the user's browser (Reviewer, PR #21). https only, exact
 * hosts, no credentials, default port. Everything else is dropped; no Electron window ever opens.
 */
const ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  // Claude Code install and sign-in docs.
  'docs.claude.com',
  'code.claude.com',
  // Codex CLI docs.
  'developers.openai.com',
]);

export function isAllowedExternalUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'https:' &&
    ALLOWED_HOSTS.has(parsed.hostname) &&
    parsed.port === '' &&
    parsed.username === '' &&
    parsed.password === ''
  );
}

export type OpenExternal = (url: string) => Promise<void>;

/** For webContents.setWindowOpenHandler: allowed links go to shell.openExternal, nothing opens in-app. */
export function createWindowOpenHandler(openExternal: OpenExternal): (details: { url: string }) => { action: 'deny' } {
  return ({ url }) => {
    if (isAllowedExternalUrl(url)) {
      // Normalised form, so what opens is exactly what was checked.
      void openExternal(new URL(url).href).catch(() => undefined);
    }
    return { action: 'deny' };
  };
}
