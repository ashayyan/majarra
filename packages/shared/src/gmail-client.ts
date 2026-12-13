import { z } from 'zod';

/**
 * Gmail with the person's own Google Cloud client (P6-B5). The person makes a Desktop OAuth client
 * in their own Google Cloud project and gives Majarra its client id (typed, it is not a secret) and
 * its client secret, which goes straight from the clipboard into the vault in main: no secret is
 * typed into Majarra's window, and none, nor any token, ever crosses IPC. Connect signs in in the
 * person's own browser; the Gmail connection then shows among the connected apps.
 */

/** A Google OAuth client id: the project number, a dash, a lower-case key, then Google's domain. */
export const GOOGLE_CLIENT_ID_PATTERN = /^[0-9]{6,30}-[a-z0-9]{8,64}\.apps\.googleusercontent\.com$/;
export const GOOGLE_CLIENT_ID_MAX = 140;

/**
 * The Google apps that sign in with the person's own client (P6-B5 Gmail; P6-B3 Calendar and
 * Drive). Each is its own sign-in with its own scopes, so each has its own Connect and Revoke.
 */
export const GOOGLE_APPS = ['gmail', 'calendar', 'drive'] as const;
export type GoogleApp = (typeof GOOGLE_APPS)[number];

/** none: never signed in (or revoked); needs_sign_in: the sign-in ended, Connect again. */
export const GMAIL_CLIENT_STATUSES = ['none', 'connected', 'needs_sign_in'] as const;
export type GmailClientStatus = (typeof GMAIL_CLIENT_STATUSES)[number];

/**
 * Refusals of gmailClient.*. Never carries the clipboard's text. A sign-in that did not finish
 * answers connection.connect's CONNECT_* codes.
 */
export const GMAIL_CLIENT_ERROR_CODES = Object.freeze(['GMAIL_CLIPBOARD_EMPTY', 'GMAIL_SECRET_SHAPE', 'GMAIL_NEEDS_CLIENT'] as const);
export type GmailClientErrorCode = (typeof GMAIL_CLIENT_ERROR_CODES)[number];

const clientId = z
  .string()
  .max(GOOGLE_CLIENT_ID_MAX)
  .refine((v) => v === '' || GOOGLE_CLIENT_ID_PATTERN.test(v), { message: 'Not a Google client id' });

export const gmailClientViewSchema = z.strictObject({
  /** Empty when not set yet. */
  clientId,
  /** Whether the client secret is in the vault. Never the secret itself. */
  secretSaved: z.boolean(),
  /** Gmail's sign-in. */
  status: z.enum(GMAIL_CLIENT_STATUSES),
  /** Google Calendar's sign-in with the same client (P6-B3). */
  calendar: z.enum(GMAIL_CLIENT_STATUSES),
  /** Google Drive's sign-in with the same client (P6-B3). */
  drive: z.enum(GMAIL_CLIENT_STATUSES),
});
export type GmailClientView = z.output<typeof gmailClientViewSchema>;

export const gmailClientRequestSchemas = {
  'gmailClient.get': z.strictObject({}),
  /** Save the client id; empty clears it. A changed id ends the sign-in made with the old one. */
  'gmailClient.setClientId': z.strictObject({ clientId }),
  /** Main reads the clipboard once, keeps the secret if it has Google's shape, and clears the clipboard. */
  'gmailClient.pasteSecret': z.strictObject({}),
  /**
   * Sign one app in, in the person's browser, with the saved client (GMAIL_NEEDS_CLIENT without
   * both parts). No app: Gmail.
   */
  'gmailClient.connect': z.strictObject({ app: z.enum(GOOGLE_APPS).optional() }),
  /**
   * End one app's sign-in and forget its tokens; the client stays for the next Connect. Google
   * ends every sign-in of one client at once, so while another of the apps is still signed in
   * the tokens are only forgotten here, and the last Revoke ends the grant at Google. No app: Gmail.
   */
  'gmailClient.revoke': z.strictObject({ app: z.enum(GOOGLE_APPS).optional() }),
  /** Revoke every app, then forget the client id and delete the client secret from the vault. */
  'gmailClient.forget': z.strictObject({}),
} as const;

export const gmailClientResponseSchemas = {
  'gmailClient.get': gmailClientViewSchema,
  'gmailClient.setClientId': gmailClientViewSchema,
  'gmailClient.pasteSecret': gmailClientViewSchema,
  'gmailClient.connect': gmailClientViewSchema,
  'gmailClient.revoke': gmailClientViewSchema,
  'gmailClient.forget': gmailClientViewSchema,
} as const;

export type GmailClientChannel = keyof typeof gmailClientRequestSchemas;
