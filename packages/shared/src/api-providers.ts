import { z } from 'zod';
import { API_ENGINES, isBotModelId } from './bot.js';

/**
 * Model APIs in the app (P3-F1, P3-B7): the person's own key for a cloud model API, or a model
 * server on this PC, and the model each one runs when a bot names none. A key goes straight from
 * the clipboard into the vault in main, the way Slack tokens do: no key is typed into Majarra's
 * window, and none ever crosses IPC, the logs or the model.
 */

/** Refusals of the apiProviders.* channels. Never carries the clipboard's text. */
export const API_PROVIDER_ERROR_CODES = Object.freeze([
  'API_PROVIDER_UNKNOWN',
  'API_PROVIDER_NO_KEY_NEEDED',
  'API_PROVIDER_CLIPBOARD_EMPTY',
  'API_PROVIDER_KEY_SHAPE',
  'API_PROVIDER_VAULT_CLOSED',
] as const);
export type ApiProviderErrorCode = (typeof API_PROVIDER_ERROR_CODES)[number];

/** What a check of one provider found (P3-B7): it lists the provider's models, sending no prompt. */
export const API_PROVIDER_HEALTH = Object.freeze(['ready', 'no_key', 'key_refused', 'not_running', 'unreachable'] as const);
export type ApiProviderHealth = (typeof API_PROVIDER_HEALTH)[number];

const providerId = z.enum(API_ENGINES);
/** A model id, or empty for none picked yet. */
const modelId = z.union([z.literal(''), z.string().max(100).refine(isBotModelId, { message: 'Not a model id' })]);

export const apiProviderViewSchema = z.strictObject({
  id: providerId,
  /** A cloud API, or a model server on this PC (no key). */
  place: z.enum(['cloud', 'local']),
  /** Whether a key is in the vault. Never the key itself. Always false for a local server. */
  hasKey: z.boolean(),
  /** The model a bot on this engine runs when it names none; empty until picked. */
  model: modelId,
});
export type ApiProviderView = z.output<typeof apiProviderViewSchema>;

export const apiProvidersViewSchema = z.strictObject({
  providers: z.array(apiProviderViewSchema).max(API_ENGINES.length),
});
export type ApiProvidersView = z.output<typeof apiProvidersViewSchema>;

export const apiProviderRequestSchemas = {
  'apiProviders.get': z.strictObject({}),
  /** Main reads the clipboard once, keeps the key if it has the provider's shape, and clears the clipboard. */
  'apiProviders.pasteKey': z.strictObject({ id: providerId }),
  /** Delete the provider's key from the vault. */
  'apiProviders.forget': z.strictObject({ id: providerId }),
  /** The model a bot on this engine runs when it names none; empty clears it. */
  'apiProviders.setModel': z.strictObject({ id: providerId, model: modelId }),
  /** Try the provider now: key saved, server answering. Sends no prompt. */
  'apiProviders.check': z.strictObject({ id: providerId }),
} as const;

export const apiProviderResponseSchemas = {
  'apiProviders.get': apiProvidersViewSchema,
  'apiProviders.pasteKey': apiProvidersViewSchema,
  'apiProviders.forget': apiProvidersViewSchema,
  'apiProviders.setModel': apiProvidersViewSchema,
  'apiProviders.check': z.strictObject({ id: providerId, health: z.enum(API_PROVIDER_HEALTH) }),
} as const;

export type ApiProviderChannel = keyof typeof apiProviderRequestSchemas;
