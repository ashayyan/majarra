/**
 * P6-B3: Slack's own MCP server through the person's own Slack app. Slack registers no clients by
 * itself and takes only an internal or reviewed app, so the person makes one in their workspace
 * with PKCE on, user scopes only, and SLACK_REDIRECT_URI as its redirect. The sign-in goes to
 * Slack's fixed endpoints with an S256 challenge and no client secret, comes back to a fixed
 * localhost port (Slack matches the redirect exactly), and asks only to search, read and post as
 * the person: no bot scopes, no admin, no files. Every post still asks first (PolicyEngine).
 */
import { randomBytes } from 'node:crypto';
import { SLACK_CLIENT_ID_PATTERN, SLACK_MCP_URL, SLACK_REDIRECT_PORT } from '@majarra/shared';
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

export const SLACK_CONNECTION_NAME = 'Slack';

/** User scopes for searching, reading and posting (docs.slack.dev/ai/slack-mcp-server, scopes by tool). */
export const SLACK_SCOPES = Object.freeze([
  'search:read.public',
  'search:read.private',
  'search:read.mpim',
  'search:read.im',
  'search:read.users',
  'channels:history',
  'groups:history',
  'mpim:history',
  'im:history',
  'users:read',
  'chat:write',
] as const);

/** A sign-in that can neither search nor read a channel is no use (Slack lets an admin trim scopes). */
const NEEDS_ONE_OF: readonly string[] = ['search:read.public', 'channels:history'];

export const SLACK_AUTH_SERVER: AuthServerMetadata = Object.freeze({
  issuer: 'https://slack.com',
  authorizationEndpoint: 'https://slack.com/oauth/v2_user/authorize',
  tokenEndpoint: 'https://slack.com/api/oauth.v2.user.access',
  noResourceIndicator: true,
});

export const isSlackClientId = (text: string): boolean => SLACK_CLIENT_ID_PATTERN.test(text);

/** Slack's page where the person agrees. Scopes are comma-separated, all of them user scopes. */
export function buildSlackAuthorizationUrl(input: { clientId: string; redirectUri: string; challenge: string; state: string }): string {
  const url = new URL(SLACK_AUTH_SERVER.authorizationEndpoint);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('scope', SLACK_SCOPES.join(','));
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('code_challenge', input.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', input.state);
  return url.toString();
}

/**
 * The whole sign-in with the person's own Slack app. `openBrowser` opens Slack's page in their
 * default browser; nothing here shows a web page itself. `port` is for tests only.
 */
export async function signInWithOwnSlackApp(
  input: { clientId: string; openBrowser: (url: string) => Promise<void> | void; signal?: AbortSignal; timeoutMs?: number; port?: number },
  deps: OAuthDeps = {},
): Promise<SignInResult> {
  if (!isSlackClientId(input.clientId)) throw new McpError('BAD_URL', 'The Slack client id does not have the right shape');
  const client = { clientId: input.clientId };
  const loopback = await startLoopbackRedirect({ port: input.port ?? SLACK_REDIRECT_PORT, host: 'localhost' });
  try {
    const pkce = createPkce();
    const state = randomBytes(32).toString('base64url');
    const url = buildSlackAuthorizationUrl({ clientId: client.clientId, redirectUri: loopback.redirectUri, challenge: pkce.challenge, state });
    const code = loopback.waitForCode(state, {
      timeoutMs: input.timeoutMs ?? OAUTH_SIGN_IN_TIMEOUT_MS,
      ...(input.signal !== undefined && { signal: input.signal }),
    });
    code.catch(() => undefined);
    await input.openBrowser(url);
    const resource = canonicalResource(SLACK_MCP_URL);
    const tokens = await exchangeCode({ authServer: SLACK_AUTH_SERVER, client, code: await code, pkce, redirectUri: loopback.redirectUri, resource }, deps);
    const granted = tokens.scope?.split(/[\s,]+/) ?? NEEDS_ONE_OF;
    if (!NEEDS_ONE_OF.some((s) => granted.includes(s))) throw new McpError('AUTH_REQUIRED', 'Searching and reading Slack were not allowed', { detail: 'scope' });
    return { discovery: { resource, authServer: SLACK_AUTH_SERVER, scopes: SLACK_SCOPES }, client, tokens };
  } finally {
    await loopback.close();
  }
}
