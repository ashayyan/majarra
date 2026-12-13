import { z } from 'zod';
import { CONNECTION_ERROR_CODES } from './connection.js';

/**
 * GitHub through the person's own GitHub OAuth app (P6-B3, ROADMAP R1). GitHub registers no
 * clients by itself, so Majarra ships none: the person makes an OAuth app in their GitHub settings
 * with device flow on, and types its client id here (not a secret: GitHub shows it in every
 * sign-in). The sign-in is GitHub's device flow: GitHub's page opens in the person's own browser,
 * Majarra shows a short code, and the person types it there. No client secret exists in this flow,
 * and no token ever crosses IPC: the tokens go to the encrypted connection store in main.
 */

/** GitHub's own MCP server (ROADMAP R1, github/github-mcp-server). */
export const GITHUB_MCP_URL = 'https://api.githubcopilot.com/mcp/';

/** Where the person types the code; main opens it, the screen names it. */
export const GITHUB_DEVICE_PAGE = 'https://github.com/login/device';

/**
 * A GitHub client id: an OAuth app's (Ov23…, or 20 hex for older apps) or a GitHub App's
 * (Iv23…, or Iv1. and 16 hex). Both sign in the same way through the device flow.
 */
export const GITHUB_CLIENT_ID_PATTERN = /^(?:(?:Ov|Iv)23[A-Za-z0-9]{16}|Iv1\.[a-f0-9]{16}|[a-f0-9]{20})$/;
export const GITHUB_CLIENT_ID_MAX = 40;

/** The code GitHub asks the person to type: eight letters or digits with a dash in the middle. */
export const GITHUB_USER_CODE_PATTERN = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;

/**
 * none: never signed in (or revoked); waiting: the code is out, GitHub has not said yes yet;
 * needs_sign_in: the sign-in ended (the refresh token died), Connect again.
 */
export const GITHUB_CLIENT_STATUSES = ['none', 'waiting', 'connected', 'needs_sign_in'] as const;
export type GithubClientStatus = (typeof GITHUB_CLIENT_STATUSES)[number];

/** Refusals of githubClient.*. A sign-in that did not finish answers connection.connect's CONNECT_* codes. */
export const GITHUB_CLIENT_ERROR_CODES = Object.freeze(['GITHUB_NEEDS_CLIENT', 'GITHUB_DEVICE_FLOW_OFF', 'GITHUB_BAD_CLIENT'] as const);
export type GithubClientErrorCode = (typeof GITHUB_CLIENT_ERROR_CODES)[number];

/** Why the last sign-in did not finish, shown on the screen once the wait is over. */
export const GITHUB_PROBLEMS = Object.freeze([...CONNECTION_ERROR_CODES, 'GITHUB_DEVICE_FLOW_OFF', 'GITHUB_BAD_CLIENT', 'SECRET_STORE_UNAVAILABLE'] as const);
export type GithubProblem = (typeof GITHUB_PROBLEMS)[number];

const clientId = z
  .string()
  .max(GITHUB_CLIENT_ID_MAX)
  .refine((v) => v === '' || GITHUB_CLIENT_ID_PATTERN.test(v), { message: 'Not a GitHub client id' });

export const githubClientViewSchema = z.strictObject({
  /** Empty when not set yet. */
  clientId,
  status: z.enum(GITHUB_CLIENT_STATUSES),
  /** Only while waiting: the code to type on GitHub's page, and when it stops working (ms since the epoch). */
  code: z.strictObject({ userCode: z.string().regex(GITHUB_USER_CODE_PATTERN), expiresAt: z.number().int().nonnegative() }).nullable(),
  /** Why the last sign-in did not finish; null after a good one, a cancel or a new client. */
  problem: z.enum(GITHUB_PROBLEMS).nullable(),
});
export type GithubClientView = z.output<typeof githubClientViewSchema>;

export const githubClientRequestSchemas = {
  'githubClient.get': z.strictObject({}),
  /** Save the client id; empty clears it. A changed id forgets the sign-in made with the old one. */
  'githubClient.setClientId': z.strictObject({ clientId }),
  /** Start GitHub's device flow: answers once the code is out (status waiting); the wait goes on in main. */
  'githubClient.connect': z.strictObject({}),
  /** Stop a sign-in that is waiting for the code. */
  'githubClient.cancel': z.strictObject({}),
  /** Forget the sign-in's tokens here; the client id stays for the next Connect. */
  'githubClient.revoke': z.strictObject({}),
} as const;

export const githubClientResponseSchemas = {
  'githubClient.get': githubClientViewSchema,
  'githubClient.setClientId': githubClientViewSchema,
  'githubClient.connect': githubClientViewSchema,
  'githubClient.cancel': githubClientViewSchema,
  'githubClient.revoke': githubClientViewSchema,
} as const;

export type GithubClientChannel = keyof typeof githubClientRequestSchemas;
