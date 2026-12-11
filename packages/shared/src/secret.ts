import { z } from 'zod';

/**
 * Secret store IPC (P0-B5). The renderer can save, check, list and delete secrets by label, but
 * no response can carry a value back: reading a value (`SecretStore.get`) exists only in main and
 * core, for engines. Subscription tokens never come here; they stay inside the provider CLIs (AC5).
 */

/** Lowercase ASCII, starts with a letter or digit, at most 64 characters. No paths, no spaces. */
export const SECRET_LABEL_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Longest value the store accepts, in UTF-8 bytes. API keys are far shorter. */
export const MAX_SECRET_VALUE_BYTES = 8192;

export function isSecretLabel(value: unknown): value is string {
  return typeof value === 'string' && SECRET_LABEL_PATTERN.test(value);
}

export function utf8Length(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export const secretLabelSchema = z.string().regex(SECRET_LABEL_PATTERN);

/**
 * Not empty, at most MAX_SECRET_VALUE_BYTES. The char-count check comes first and aborts, so an
 * oversized string is never encoded. Issues carry only paths and codes (see parseIpcRequest).
 */
export const secretValueSchema = z
  .string()
  .min(1)
  .max(MAX_SECRET_VALUE_BYTES, { abort: true })
  .refine((v) => utf8Length(v) <= MAX_SECRET_VALUE_BYTES, { message: 'Value is too large' });

export const secretRequestSchemas = {
  'secret.put': z.strictObject({ label: secretLabelSchema, value: secretValueSchema }),
  'secret.delete': z.strictObject({ label: secretLabelSchema }),
  'secret.list': z.strictObject({}),
  'secret.has': z.strictObject({ label: secretLabelSchema }),
} as const;

/** Strict response shapes. The only strings in them are labels; see secret-ipc.test.ts. */
export const secretResponseSchemas = {
  'secret.put': z.strictObject({ ok: z.literal(true) }),
  'secret.delete': z.strictObject({ deleted: z.boolean() }),
  'secret.list': z.strictObject({ labels: z.array(secretLabelSchema) }),
  'secret.has': z.strictObject({ exists: z.boolean() }),
} as const;

export type SecretChannel = keyof typeof secretRequestSchemas;

export const SECRET_CHANNELS: readonly SecretChannel[] = Object.freeze(
  Object.keys(secretRequestSchemas) as SecretChannel[],
);

export type SecretPutResponse = z.output<(typeof secretResponseSchemas)['secret.put']>;
export type SecretDeleteResponse = z.output<(typeof secretResponseSchemas)['secret.delete']>;
export type SecretListResponse = z.output<(typeof secretResponseSchemas)['secret.list']>;
export type SecretHasResponse = z.output<(typeof secretResponseSchemas)['secret.has']>;
