import { GITHUB_CLIENT_ID_PATTERN, GITHUB_DEVICE_PAGE, GITHUB_MCP_URL, GITHUB_USER_CODE_PATTERN } from '@majarra/shared';
import { McpError } from '../client/mcp-errors.js';
import { canonicalResource, readJson, readTokens, type AuthServerMetadata, type OAuthDeps, type SignInResult } from '../client/mcp-oauth.js';

/**
 * GitHub through the person's own GitHub OAuth app (P6-B3, ROADMAP R1: "device flow or OAuth app
 * with expiring tokens").
 *
 * GitHub's MCP server (api.githubcopilot.com/mcp) takes GitHub's own tokens, and GitHub registers
 * no clients by itself, so Majarra ships no client of its own: the person makes an OAuth app in
 * their GitHub settings with "Enable Device Flow" ticked, and gives Majarra its client id.
 *
 * - The device flow (RFC 8628, GitHub's version) needs no client secret and no redirect: Majarra
 *   asks GitHub for a code, shows it, opens GitHub's own page in the person's default browser, and
 *   polls GitHub's token endpoint at the pace GitHub sets until the person says yes or no there.
 * - Scopes: `repo` (GitHub has no narrower scope that reads private repositories) and
 *   `offline_access`, which makes the token expire after eight hours with a refresh token that
 *   lasts six months; a refresh from a device-flow sign-in needs no client secret either.
 *   Nothing for org admin, workflows, gists, packages or deleting repositories.
 * - GitHub takes no RFC 8707 resource indicator, so none is sent (`noResourceIndicator`).
 * - GitHub answers a refused token request with HTTP 200 and an `error` field; mcp-oauth's token
 *   request knows that too, so a dead refresh token asks for a new sign-in.
 *
 * Tokens come back to the caller only; keeping them is the connection store's job.
 */

export { GITHUB_MCP_URL };

/** The name the connection gets: the bots then see its tools as `github__<tool>`. */
export const GITHUB_CONNECTION_NAME = 'GitHub';

/** Repositories, and an expiring sign-in with a refresh token. */
export const GITHUB_SCOPES: readonly string[] = Object.freeze(['repo', 'offline_access']);

export const GITHUB_DEVICE_CODE_URL = 'https://github.com/login/device/code';

export const GITHUB_AUTH_SERVER: AuthServerMetadata = Object.freeze({
  issuer: 'https://github.com',
  authorizationEndpoint: 'https://github.com/login/oauth/authorize',
  tokenEndpoint: 'https://github.com/login/oauth/access_token',
  noResourceIndicator: true,
});

const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
/** GitHub's own defaults and bounds: codes last 15 minutes, polls at least 5 seconds apart. */
const DEFAULT_EXPIRES_S = 900;
const MAX_EXPIRES_S = 1800;
const MIN_INTERVAL_S = 5;
const MAX_INTERVAL_S = 60;

export type GithubDeviceErrorCode = 'DEVICE_FLOW_OFF' | 'BAD_CLIENT';

/** The person's OAuth app is not set up for this: device flow is off, or the client id is not GitHub's. */
export class GithubDeviceError extends Error {
  override readonly name = 'GithubDeviceError';
  constructor(readonly code: GithubDeviceErrorCode) {
    super(code === 'DEVICE_FLOW_OFF' ? 'Device flow is not enabled for this GitHub app' : 'GitHub does not know this client id');
  }
}

export interface GithubDeviceDeps extends OAuthDeps {
  /** Waits between polls; tests pass a fake. Rejects with ABORTED when the signal stops it. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface GithubCode {
  /** What the person types on GitHub's page, like WDJB-MJHT. */
  readonly userCode: string;
  /** When the code stops working, ms since the epoch. */
  readonly expiresAt: number;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

const aborted = () => new McpError('ABORTED', 'The sign-in was stopped');

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(aborted());
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(aborted());
    };
    signal?.addEventListener('abort', stop, { once: true });
  });
}

async function postForm(url: string, form: Record<string, string>, deps: GithubDeviceDeps, signal?: AbortSignal): Promise<unknown> {
  const doFetch = deps.fetch ?? globalThis.fetch.bind(globalThis);
  if (signal?.aborted) throw aborted();
  const response = await doFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
    redirect: 'error',
    ...(signal && { signal }),
  }).catch(() => {
    throw signal?.aborted ? aborted() : new McpError('CLOSED', 'GitHub could not be reached');
  });
  const raw = await readJson(response).catch((error: unknown) => {
    if (!response.ok) return null;
    throw error;
  });
  // GitHub puts most refusals in an `error` field, with HTTP 200 or 4xx.
  if (isObject(raw) && typeof raw['error'] === 'string') return raw;
  if (!response.ok) throw new McpError('HTTP', `GitHub answered HTTP ${response.status}`, { status: response.status });
  return raw;
}

/** The refusals that mean the person's app is not set up for this, whichever request gets them. */
function setupError(code: string): GithubDeviceError | null {
  if (code === 'device_flow_disabled') return new GithubDeviceError('DEVICE_FLOW_OFF');
  if (code === 'incorrect_client_credentials' || code === 'unauthorized_client' || code === 'invalid_client') return new GithubDeviceError('BAD_CLIENT');
  return null;
}

const seconds = (v: unknown, fallback: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

/**
 * The whole sign-in. `onCode` gets the code to show as soon as GitHub gives it; `openBrowser` opens
 * GitHub's device page (Majarra's fixed address, never one from the answer) in the person's default
 * browser. Resolves once the person says yes on GitHub; rejects with AUTH_REQUIRED on a no,
 * TIMEOUT when the code runs out, ABORTED on the signal, GithubDeviceError for a bad setup.
 */
export async function signInWithGithubDevice(
  input: {
    clientId: string;
    onCode: (code: GithubCode) => void;
    openBrowser: (url: string) => Promise<void> | void;
    signal?: AbortSignal;
  },
  deps: GithubDeviceDeps = {},
): Promise<SignInResult> {
  if (!GITHUB_CLIENT_ID_PATTERN.test(input.clientId)) throw new GithubDeviceError('BAD_CLIENT');
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  const { signal } = input;

  const start = await postForm(GITHUB_DEVICE_CODE_URL, { client_id: input.clientId, scope: GITHUB_SCOPES.join(' ') }, deps, signal);
  if (isObject(start) && typeof start['error'] === 'string') {
    throw setupError(start['error']) ?? new McpError('HTTP', 'GitHub refused to start the sign-in', { detail: start['error'] });
  }
  if (
    !isObject(start) ||
    typeof start['device_code'] !== 'string' ||
    !/^[A-Za-z0-9_-]{8,200}$/.test(start['device_code']) ||
    typeof start['user_code'] !== 'string' ||
    !GITHUB_USER_CODE_PATTERN.test(start['user_code'])
  ) {
    throw new McpError('PROTOCOL', 'GitHub’s answer has no code');
  }
  const deviceCode = start['device_code'];
  const expiresAt = now() + seconds(start['expires_in'], DEFAULT_EXPIRES_S, 60, MAX_EXPIRES_S) * 1000;
  let interval = seconds(start['interval'], MIN_INTERVAL_S, MIN_INTERVAL_S, MAX_INTERVAL_S);

  input.onCode({ userCode: start['user_code'], expiresAt });
  await input.openBrowser(GITHUB_DEVICE_PAGE);

  for (;;) {
    if (now() + interval * 1000 > expiresAt) throw new McpError('TIMEOUT', 'The GitHub code ran out');
    await sleep(interval * 1000, signal);
    const answer = await postForm(GITHUB_AUTH_SERVER.tokenEndpoint, { client_id: input.clientId, device_code: deviceCode, grant_type: DEVICE_GRANT }, deps, signal);
    if (isObject(answer) && typeof answer['error'] === 'string') {
      const code = answer['error'];
      if (code === 'authorization_pending') continue;
      if (code === 'slow_down') {
        interval = seconds(answer['interval'], interval + 5, interval + 1, MAX_INTERVAL_S);
        continue;
      }
      if (code === 'access_denied') throw new McpError('AUTH_REQUIRED', 'The sign-in was refused on GitHub', { detail: code });
      if (code === 'expired_token' || code === 'token_expired') throw new McpError('TIMEOUT', 'The GitHub code ran out');
      throw setupError(code) ?? new McpError('HTTP', 'GitHub refused the sign-in', { detail: code });
    }
    const tokens = readTokens(answer, now());
    return {
      discovery: { resource: canonicalResource(GITHUB_MCP_URL), authServer: GITHUB_AUTH_SERVER, scopes: GITHUB_SCOPES },
      client: { clientId: input.clientId },
      tokens,
    };
  }
}
