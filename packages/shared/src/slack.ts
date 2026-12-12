import { z } from 'zod';

/**
 * Bots in Slack (P12-I1). The person makes their own Slack app with Socket Mode on and gives
 * Majarra its two tokens, which go straight from the clipboard into the vault in main: no token is
 * typed into Majarra's window, and none ever crosses IPC. Only direct messages from the one Slack
 * user named here count as asks, and answers go back only to that direct message.
 */

/** A Slack user id: U or W, then capital letters and digits. Empty means not set yet. */
export const SLACK_OWNER_PATTERN = /^([UW][A-Z0-9]{2,20})?$/;

export const SLACK_STATES = ['off', 'connecting', 'on', 'failed'] as const;
export type SlackStateView = (typeof SLACK_STATES)[number];

/** Why Slack stopped: a refused token, a missing token, or an app without Socket Mode. */
export const SLACK_FAILURES = ['SLACK_AUTH', 'SLACK_NO_TOKENS', 'SLACK_NOT_SOCKET_MODE'] as const;

/** Refusals of slack.pasteToken and slack.set. Never carries the clipboard's text. */
export const SLACK_ERROR_CODES = Object.freeze([
  'SLACK_CLIPBOARD_EMPTY',
  'SLACK_TOKEN_SHAPE',
  'SLACK_NEEDS_OWNER',
  'SLACK_NEEDS_TOKENS',
] as const);
export type SlackErrorCode = (typeof SLACK_ERROR_CODES)[number];

const ownerId = z.string().max(21).regex(SLACK_OWNER_PATTERN);

export const slackViewSchema = z.strictObject({
  /** Listening at all. Off until the person turns it on. */
  enabled: z.boolean(),
  ownerId,
  /** The bot that answers, or null for a plain chat. */
  botId: z.uuid().nullable(),
  /** Whether each token is in the vault. Never the token itself. */
  appToken: z.boolean(),
  botToken: z.boolean(),
  state: z.enum(SLACK_STATES),
  failure: z.enum(SLACK_FAILURES).nullable(),
});
export type SlackView = z.output<typeof slackViewSchema>;

export const slackRequestSchemas = {
  'slack.get': z.strictObject({}),
  /** Save the choices; turning on needs an owner and both tokens (SLACK_NEEDS_*). */
  'slack.set': z.strictObject({ enabled: z.boolean(), ownerId, botId: z.uuid().nullable() }),
  /** Main reads the clipboard once, keeps the token if it has the right shape, and clears the clipboard. */
  'slack.pasteToken': z.strictObject({ kind: z.enum(['app', 'bot']) }),
  /** Turn off and delete both tokens from the vault. */
  'slack.forget': z.strictObject({}),
} as const;

export const slackResponseSchemas = {
  'slack.get': slackViewSchema,
  'slack.set': slackViewSchema,
  'slack.pasteToken': slackViewSchema,
  'slack.forget': slackViewSchema,
} as const;

export type SlackChannel = keyof typeof slackRequestSchemas;
