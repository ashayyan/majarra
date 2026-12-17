import { z } from 'zod';

/**
 * Devin as a bot engine (owner, 2026-12-17). The person's own Devin token (a personal access
 * token, `cog_…`) goes straight from the clipboard into the vault in main, the way model API keys
 * do: it is never typed into Majarra's window, and never crosses IPC, the logs or a model. Devin
 * runs on Cognition's servers and is billed by Devin, in ACUs.
 * Refusals reuse the model APIs' codes (API_PROVIDER_CLIPBOARD_EMPTY, _KEY_SHAPE, _VAULT_CLOSED).
 */

/** What a check of the saved token found: it reads who the token is, starting no session. */
export const DEVIN_HEALTH = Object.freeze(['ready', 'no_key', 'key_refused', 'no_org', 'unreachable'] as const);
export type DevinHealthState = (typeof DEVIN_HEALTH)[number];

export const devinViewSchema = z.strictObject({
  /** Whether a token is in the vault. Never the token itself. */
  hasKey: z.boolean(),
});
export type DevinView = z.output<typeof devinViewSchema>;

export const devinRequestSchemas = {
  'devin.get': z.strictObject({}),
  /** Main reads the clipboard once, keeps it if it is a Devin token, and clears the clipboard. */
  'devin.pasteKey': z.strictObject({}),
  /** Delete the token from the vault. */
  'devin.forget': z.strictObject({}),
  /** Ask Devin who the token is (GET /v3/self). Starts no session and costs nothing. */
  'devin.check': z.strictObject({}),
} as const;

export const devinResponseSchemas = {
  'devin.get': devinViewSchema,
  'devin.pasteKey': devinViewSchema,
  'devin.forget': devinViewSchema,
  'devin.check': z.strictObject({ health: z.enum(DEVIN_HEALTH) }),
} as const;

export type DevinChannel = keyof typeof devinRequestSchemas;
