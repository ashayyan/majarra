import { z } from 'zod';

/** What a pasted secret looks like. Only the kind crosses to the window, never the text. */
export const PASTED_SECRET_KINDS = ['api_key', 'access_token', 'private_key', 'connection_string'] as const;
export type PastedSecretKind = (typeof PASTED_SECRET_KINDS)[number];
/** The error code of every request that carries the person's own words and holds a secret. */
export const SECRET_IN_TEXT = 'SECRET_IN_TEXT';
/** On those requests: the person read the notice and wants the words sent as they are. */
export const secretOk = z.literal(true).optional();
