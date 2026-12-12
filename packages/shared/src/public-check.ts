/**
 * Public channel check (P12-L9): before a bot posts somewhere public (a public channel, a public
 * post), Majarra looks for private data in what it would post. When it finds any, the step asks,
 * whatever the yes rules, the level or an earlier yes say, and the card names the kinds found.
 * Only the kinds travel; never the text that matched.
 */
import { z } from 'zod';

export const PRIVATE_DATA_KINDS = ['email', 'phone', 'card', 'iban', 'secret', 'id_number'] as const;
export type PrivateDataKind = (typeof PRIVATE_DATA_KINDS)[number];

export const publicCheckRequestSchemas = {
  // The kinds of private data found in a public post this approval holds; empty when none.
  'approval.privateCheck': z.strictObject({ approvalId: z.string().min(1).max(128) }),
} as const;

export interface PrivateCheckResponse {
  kinds: PrivateDataKind[];
}
