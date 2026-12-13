import { randomBytes } from 'node:crypto';
import { GOOGLE_CLIENT_ID_PATTERN, type GoogleApp } from '@majarra/shared';
import { McpError } from '../client/mcp-errors.js';
import {
  OAUTH_SIGN_IN_TIMEOUT_MS,
  canonicalResource,
  createPkce,
  exchangeCode,
  startLoopbackRedirect,
  type AuthServerMetadata,
  type OAuthDeps,
  type SignInResult,
} from '../client/mcp-oauth.js';

/**
 * Gmail through the person's own Google Cloud client (P6-B5, ROADMAP R1 option (a)).
 *
 * Google's Gmail MCP server registers no clients by itself, and Gmail's scopes are restricted, so
 * Majarra ships no Google client of its own. The person makes a Desktop OAuth client in their own
 * Google Cloud project, pastes its client id, and puts its client secret in the vault; this module
 * signs them in with it.
 *
 * - Google's endpoints are fixed here, not discovered, so the client secret only ever goes to
 *   Google's own token endpoint.
 * - RFC 8252: the sign-in opens in the person's default browser and comes back to a one-time
 *   listener on 127.0.0.1 with PKCE S256 and a random state (the same listener as P6-B1).
 * - Only reading mail and writing drafts are asked for. gmail.compose also lets a draft be sent,
 *   but every send is a connector send and waits for the person's yes (P6-B4).
 * - Google takes no RFC 8707 resource indicator, so none is sent (`noResourceIndicator`).
 *
 * Google Calendar and Google Drive (P6-B3) sign in the same way with the same client: each app is
 * its own sign-in with its own narrowest scopes, at Google's own MCP server for that app.
 *
 * Tokens come back to the caller only; keeping them is the connection store's job.
 */

/**
 * Google's Gmail MCP server, at the address for apps that do not answer form questions
 * (elicitation): Majarra's MCP client answers none, and asks the person itself instead.
 */
export const GMAIL_MCP_URL = 'https://gmailmcp.googleapis.com/mcp/v1self';

/** The name the connection gets: the bots then see its tools as `gmail__<tool>`. */
export const GMAIL_CONNECTION_NAME = 'Gmail';

/** Read mail; write drafts. Nothing that labels, deletes, files or changes settings. */
export const GMAIL_SCOPES: readonly string[] = Object.freeze([
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
]);

const READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

/** Google's Calendar MCP server, at the address for apps without form questions (no delete_event there). */
export const GOOGLE_CALENDAR_MCP_URL = 'https://calendarmcp.googleapis.com/mcp/v1self';
/** The bots see its tools as `googlecalendar__<tool>`, which the calendar readers (P12-G1, brief) find. */
export const GOOGLE_CALENDAR_CONNECTION_NAME = 'Google Calendar';
/**
 * Read and write events (creating, moving, answering), and see which calendars there are. Never
 * the whole calendar scope (sharing a calendar, its settings, deleting calendars).
 */
export const GOOGLE_CALENDAR_SCOPES: readonly string[] = Object.freeze([
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
]);

/** Google's Drive MCP server, at the address for apps without form questions (no share_file there). */
export const GOOGLE_DRIVE_MCP_URL = 'https://drivemcp.googleapis.com/mcp/v1self';
export const GOOGLE_DRIVE_CONNECTION_NAME = 'Google Drive';
/**
 * Read the person's files, and make and change only the files Majarra itself made (drive.file).
 * Never full Drive: an existing file of theirs can be read but not changed, trashed or shared.
 */
export const GOOGLE_DRIVE_SCOPES: readonly string[] = Object.freeze([
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
]);

export interface GoogleAppSpec {
  readonly url: string;
  readonly name: string;
  readonly scopes: readonly string[];
  /** A sign-in that grants none of these is no use and is refused (Google lets the person untick scopes). */
  readonly needsOneOf: readonly string[];
  /** For the refusal's message only (English, never shown as is). */
  readonly what: string;
}

export const GOOGLE_OWN_APPS: Readonly<Record<GoogleApp, GoogleAppSpec>> = Object.freeze({
  gmail: Object.freeze({ url: GMAIL_MCP_URL, name: GMAIL_CONNECTION_NAME, scopes: GMAIL_SCOPES, needsOneOf: [READ_SCOPE], what: 'Reading mail' }),
  calendar: Object.freeze({
    url: GOOGLE_CALENDAR_MCP_URL,
    name: GOOGLE_CALENDAR_CONNECTION_NAME,
    scopes: GOOGLE_CALENDAR_SCOPES,
    needsOneOf: ['https://www.googleapis.com/auth/calendar.events'],
    what: 'Reading events',
  }),
  drive: Object.freeze({ url: GOOGLE_DRIVE_MCP_URL, name: GOOGLE_DRIVE_CONNECTION_NAME, scopes: GOOGLE_DRIVE_SCOPES, needsOneOf: GOOGLE_DRIVE_SCOPES, what: 'Using Drive' }),
});

/** The Google app a server address belongs to (exactly one of the fixed addresses), or null. */
export function googleAppFor(serverUrl: string): GoogleApp | null {
  for (const [app, spec] of Object.entries(GOOGLE_OWN_APPS) as [GoogleApp, GoogleAppSpec][]) if (spec.url === serverUrl) return app;
  return null;
}

export const GOOGLE_AUTH_SERVER: AuthServerMetadata = Object.freeze({
  issuer: 'https://accounts.google.com',
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  noResourceIndicator: true,
});

/** RFC 7009 token revocation at Google: a revoked refresh token ends the whole grant. */
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

/** A Google OAuth client secret as Google has issued them since 2021. */
const CLIENT_SECRET = /^GOCSPX-[A-Za-z0-9_-]{20,64}$/;

export const isGoogleClientId = (text: string): boolean => GOOGLE_CLIENT_ID_PATTERN.test(text);
export const isGoogleClientSecret = (text: string): boolean => CLIENT_SECRET.test(text);

/** The page in Google's sign-in where the person agrees; the secret is never in it. */
export function buildGoogleAuthorizationUrl(input: {
  clientId: string;
  redirectUri: string;
  challenge: string;
  state: string;
  /** The app's scopes; default Gmail's. */
  scopes?: readonly string[];
}): string {
  const url = new URL(GOOGLE_AUTH_SERVER.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('code_challenge', input.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', input.state);
  url.searchParams.set('scope', (input.scopes ?? GMAIL_SCOPES).join(' '));
  // A refresh token, also when the person agreed before (Google gives one only on consent).
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

/**
 * The whole sign-in with the person's own client. `openBrowser` opens Google's page in their
 * default browser (Electron's shell.openExternal); nothing here shows a web page itself.
 */
export async function signInWithOwnGoogleClient(
  input: {
    /** Which app to sign in to; default Gmail. */
    app?: GoogleApp;
    clientId: string;
    clientSecret: string;
    openBrowser: (url: string) => Promise<void> | void;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
  deps: OAuthDeps = {},
): Promise<SignInResult> {
  if (!isGoogleClientId(input.clientId)) throw new McpError('BAD_URL', 'The Google client id does not have the right shape');
  if (!isGoogleClientSecret(input.clientSecret)) throw new McpError('BAD_URL', 'The Google client secret does not have the right shape');
  const spec = GOOGLE_OWN_APPS[input.app ?? 'gmail'];
  const client = { clientId: input.clientId, clientSecret: input.clientSecret };
  const loopback = await startLoopbackRedirect();
  try {
    const pkce = createPkce();
    const state = randomBytes(32).toString('base64url');
    const url = buildGoogleAuthorizationUrl({ clientId: client.clientId, redirectUri: loopback.redirectUri, challenge: pkce.challenge, state, scopes: spec.scopes });
    const code = loopback.waitForCode(state, {
      timeoutMs: input.timeoutMs ?? OAUTH_SIGN_IN_TIMEOUT_MS,
      ...(input.signal !== undefined && { signal: input.signal }),
    });
    // Handled here too: if the browser cannot open, the wait is closed below and must not go unheard.
    code.catch(() => undefined);
    // Listening before the browser opens, so a fast answer is not lost.
    await input.openBrowser(url);
    const tokens = await exchangeCode(
      { authServer: GOOGLE_AUTH_SERVER, client, code: await code, pkce, redirectUri: loopback.redirectUri, resource: canonicalResource(spec.url) },
      deps,
    );
    // Google lets the person untick scopes: without the app's main scope the connection is no use.
    const granted = tokens.scope?.split(/\s+/) ?? spec.needsOneOf;
    if (!spec.needsOneOf.some((s) => granted.includes(s))) throw new McpError('AUTH_REQUIRED', `${spec.what} was not allowed`, { detail: 'scope' });
    return { discovery: { resource: canonicalResource(spec.url), authServer: GOOGLE_AUTH_SERVER, scopes: spec.scopes }, client, tokens };
  } finally {
    await loopback.close();
  }
}
