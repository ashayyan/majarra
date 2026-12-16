import { z } from 'zod';

/**
 * Slack through the person's own Slack app (P6-B3, ROADMAP R1: "our app, PKCE, user scopes only").
 * Slack's MCP server takes only a registered Slack app and registers no clients by itself, and a
 * public app needs Slack's review, so Majarra ships none: the person makes an internal app in their
 * own workspace with PKCE on and this exact redirect address, and types its client id here (not a
 * secret: Slack shows it in every sign-in). With PKCE there is no client secret. The sign-in opens
 * in the person's own browser and no token ever crosses IPC: the tokens go to the encrypted
 * connection store in main.
 */

/** Slack's own MCP server (docs.slack.dev/ai/slack-mcp-server). */
export const SLACK_MCP_URL = 'https://mcp.slack.com/mcp';

/**
 * Slack matches the redirect's host and port exactly, so the sign-in comes back to one fixed
 * address on this PC, which the person adds to their app as its Redirect URL.
 */
export const SLACK_REDIRECT_PORT = 47719;
export const SLACK_REDIRECT_URI = `http://localhost:${String(SLACK_REDIRECT_PORT)}/callback`;

/** A Slack client id: two runs of digits with a dot between them. */
export const SLACK_CLIENT_ID_PATTERN = /^[0-9]{4,20}\.[0-9]{4,20}$/;
export const SLACK_CLIENT_ID_MAX = 41;

/** none: never signed in (or revoked); needs_sign_in: the sign-in ended, Connect again. */
export const SLACK_CLIENT_STATUSES = ['none', 'connected', 'needs_sign_in'] as const;
export type SlackClientStatus = (typeof SLACK_CLIENT_STATUSES)[number];

/**
 * Refusals of slackClient.*. A sign-in that did not finish otherwise answers connection.connect's
 * CONNECT_* codes. SLACK_PORT_BUSY: another program holds the redirect port.
 */
export const SLACK_CLIENT_ERROR_CODES = Object.freeze(['SLACK_NEEDS_CLIENT', 'SLACK_BAD_CLIENT', 'SLACK_PORT_BUSY'] as const);
export type SlackClientErrorCode = (typeof SLACK_CLIENT_ERROR_CODES)[number];

const clientId = z
  .string()
  .max(SLACK_CLIENT_ID_MAX)
  .refine((v) => v === '' || SLACK_CLIENT_ID_PATTERN.test(v), { message: 'Not a Slack client id' });

export const slackClientViewSchema = z.strictObject({
  /** Empty when not set yet. */
  clientId,
  status: z.enum(SLACK_CLIENT_STATUSES),
});
export type SlackClientView = z.output<typeof slackClientViewSchema>;

export const slackClientRequestSchemas = {
  'slackClient.get': z.strictObject({}),
  /** Save the client id; empty clears it. A changed id forgets the sign-in made with the old one. */
  'slackClient.setClientId': z.strictObject({ clientId }),
  /** Sign in in the person's browser with the saved app; answers once Slack has said yes or no. */
  'slackClient.connect': z.strictObject({}),
  /** Forget the sign-in's tokens here; the client id stays for the next Connect. */
  'slackClient.revoke': z.strictObject({}),
} as const;

export const slackClientResponseSchemas = {
  'slackClient.get': slackClientViewSchema,
  'slackClient.setClientId': slackClientViewSchema,
  'slackClient.connect': slackClientViewSchema,
  'slackClient.revoke': slackClientViewSchema,
} as const;

export type SlackClientChannel = keyof typeof slackClientRequestSchemas;
