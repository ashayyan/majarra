import { z } from 'zod';
import { API_ENGINES, BOT_BUDGET_MAX_USD, botNameSchema } from './bot.js';
import { ROUTINE_CAP_MAX_USD, ROUTINE_CATCH_UP, ROUTINE_PROMPT_MAX, ROUTINE_THREAD_MODES, routineNameSchema, scheduleSchema, timeZoneSchema } from './routine.js';

/**
 * P10-B5 / P10-B2: Majarra's runtime on the person's own Linux server, and the wire protocol the
 * desktop speaks to it. TLS with the server's own certificate, pinned by its SHA-256 at pairing;
 * every request after pairing is signed with the desktop's Ed25519 key. Only model APIs (the
 * person's own keys) and model servers on that machine run there.
 */

export const OWN_SERVER_PORT = 47720;
export const OWN_SERVER_PROTOCOL = 1;
export const PAIRING_PREFIX = 'majarra-pair:1:';
/** Crockford base32 (no I, L, O, U), so a code read aloud or retyped stays unambiguous. */
export const PAIRING_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PAIRING_CODE_LENGTH = 12;
export const PAIRING_CODE_TTL_MS = 10 * 60_000;
export const PAIRING_CODE_TRIES = 5;
/** How far a signed request's clock may be from the server's. */
export const SIGNATURE_WINDOW_MS = 60_000;
export const OWN_SERVER_BODY_MAX = 64 * 1024;
export const OWN_SERVER_REPLY_MAX = 4000;

export const OWN_SERVER_HEADERS = Object.freeze({
  device: 'x-majarra-device',
  time: 'x-majarra-time',
  nonce: 'x-majarra-nonce',
  signature: 'x-majarra-signature',
});

/** The bytes a request's signature covers. */
export function ownServerSigningText(input: { method: string; path: string; time: string; nonce: string; bodySha256: string }): string {
  return ['majarra-own-server/1', input.method.toUpperCase(), input.path, input.time, input.nonce, input.bodySha256].join('\n');
}

const HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$|^\[[0-9A-Fa-f:.]{2,45}\]$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const CODE = new RegExp(`^[${PAIRING_CODE_ALPHABET}]{${String(PAIRING_CODE_LENGTH)}}$`);

export const pairingCodeSchema = z.string().regex(CODE);
export const certFingerprintSchema = z.string().regex(FINGERPRINT);

export const pairingInfoSchema = z.strictObject({
  host: z.string().max(253).regex(HOST),
  port: z.int().min(1).max(65_535),
  fingerprint: certFingerprintSchema,
  code: pairingCodeSchema,
});
export type PairingInfo = z.output<typeof pairingInfoSchema>;

/** "AB:CD:…" (Node's fingerprint256) or bare hex, as lowercase hex; null when not a SHA-256. */
export function normalizeFingerprint(text: string): string | null {
  const hex = text.replace(/:/g, '').toLowerCase();
  return FINGERPRINT.test(hex) ? hex : null;
}

/** An Ed25519 public key as base64 SPKI DER (44 bytes). */
export const devicePublicKeySchema = z.string().regex(/^[A-Za-z0-9+/]{59}[A-Za-z0-9+/=]$/);

export const pairRequestSchema = z.strictObject({
  code: pairingCodeSchema,
  publicKey: devicePublicKeySchema,
  name: botNameSchema,
});
export const pairResponseSchema = z.strictObject({
  deviceId: z.uuid(),
  version: z.string().max(40),
  protocol: z.int(),
});

export const OWN_SERVER_ENGINES = API_ENGINES;
export const ownServerEngineSchema = z.enum(OWN_SERVER_ENGINES);
export type OwnServerEngine = z.output<typeof ownServerEngineSchema>;

export const keyPutSchema = z.strictObject({ key: z.string().min(1).max(400) });

export const routinePushSchema = z.strictObject({
  bot: z.strictObject({
    name: botNameSchema,
    rolePrompt: z.string().max(8000).optional(),
    engine: ownServerEngineSchema,
    model: z.string().min(1).max(200).regex(/^[A-Za-z0-9._:/@+-]+$/),
    /** The bot's daily budget in US dollars; null or absent: none. */
    budgetDaily: z.number().finite().min(0).max(BOT_BUDGET_MAX_USD).nullable().optional(),
  }),
  routine: z.strictObject({
    name: routineNameSchema,
    prompt: z.string().max(ROUTINE_PROMPT_MAX).refine((t) => t.trim().length > 0),
    // No desktop events reach the server: a time is the only trigger there.
    schedule: scheduleSchema.refine((s) => s.kind !== 'event'),
    timezone: timeZoneSchema.optional(),
    enabled: z.boolean().optional(),
    capDaily: z.number().finite().min(0).max(ROUTINE_CAP_MAX_USD).nullable().optional(),
    catchUp: z.enum(ROUTINE_CATCH_UP).optional(),
    threadMode: z.enum(ROUTINE_THREAD_MODES).optional(),
  }),
});
export type RoutinePush = z.output<typeof routinePushSchema>;

export const routinePushResponseSchema = z.strictObject({ id: z.uuid() });
export const runNowResponseSchema = z.strictObject({ runId: z.uuid() });

const RUN_STATUSES = ['queued', 'running', 'done', 'error', 'cancelled'] as const;

export const ownServerRunSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(RUN_STATUSES),
  errorCode: z.string().max(80).nullable(),
  startedAt: z.string().max(64),
  endedAt: z.string().max(64).nullable(),
  /** The bot's last reply in that run, cut to OWN_SERVER_REPLY_MAX. */
  reply: z.string().max(OWN_SERVER_REPLY_MAX).nullable(),
});
export type OwnServerRun = z.output<typeof ownServerRunSchema>;

export const ownServerStatusSchema = z.strictObject({
  version: z.string().max(40),
  protocol: z.int(),
  /** Engines with a key saved on the server (local model servers need none). */
  keys: z.array(ownServerEngineSchema),
  routines: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string().max(200),
      engine: z.string().max(40),
      enabled: z.boolean(),
      nextRunAt: z.string().max(64).nullable(),
      lastRun: ownServerRunSchema.nullable(),
    }),
  ),
});
export type OwnServerStatus = z.output<typeof ownServerStatusSchema>;

export const ownServerErrorSchema = z.strictObject({ error: z.string().max(80) });

/** Refusal codes the server answers with (HTTP 4xx), never with its own words. */
export const OWN_SERVER_ERRORS = Object.freeze([
  'BAD_REQUEST',
  'NOT_FOUND',
  'TOO_LARGE',
  'PAIRING_CLOSED',
  'PAIRING_REFUSED',
  'UNSIGNED',
  'BAD_SIGNATURE',
  'STALE',
  'REPLAYED',
  'UNKNOWN_DEVICE',
  'KEY_SHAPE',
  'NO_KEY_NEEDED',
  'BUSY',
  'REFUSED',
] as const);
export type OwnServerError = (typeof OWN_SERVER_ERRORS)[number];

/**
 * Phone chats on the person's own server (2026-12-19). The small page the server serves calls
 * these, signed with the phone's own Ed25519 key exactly like the desktop's requests: pairing is
 * the only unsigned call. Texts are cut and redacted before they leave the server.
 */
export const PHONE_TEXT_MAX = 8000;
/** Most chats one list holds, and most messages one chat shows (the newest). */
export const PHONE_CHATS_MAX = 50;
export const PHONE_MESSAGES_MAX = 100;

const phoneText = z
  .string()
  .max(PHONE_TEXT_MAX)
  .refine((t) => t.trim().length > 0);

export const phoneStartSchema = z.strictObject({ botId: z.uuid(), text: phoneText });
export const phoneSendSchema = z.strictObject({ text: phoneText });

export interface PhoneBot {
  readonly id: string;
  readonly name: string;
  readonly engine: string;
}

export interface PhoneChatSummary {
  readonly id: string;
  readonly title: string;
  readonly botId: string | null;
  readonly updatedAt: string;
}

export interface PhoneMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly at: string;
}

export interface PhoneChat extends PhoneChatSummary {
  readonly running: boolean;
  readonly messages: readonly PhoneMessage[];
  /** The newest run ended in an error: its code only. */
  readonly error: string | null;
}

/**
 * The desktop's side (P10-B5): Settings > Your own server. The pairing text goes from the
 * clipboard to main, which makes this PC's device key, pairs and keeps the key in the vault; no
 * key, pairing code or API key ever crosses IPC. A key goes to the server only when the person
 * presses Send for that provider, straight from this PC's vault.
 */
export const OWN_SERVER_IPC_ERRORS = Object.freeze([
  'OWN_SERVER_CLIPBOARD_EMPTY',
  'OWN_SERVER_TEXT_SHAPE',
  'OWN_SERVER_PAIRED',
  'OWN_SERVER_NOT_PAIRED',
  'OWN_SERVER_UNREACHABLE',
  'OWN_SERVER_WRONG_SERVER',
  'OWN_SERVER_PAIRING_REFUSED',
  'OWN_SERVER_DEVICE_GONE',
  'OWN_SERVER_NO_KEY',
  'OWN_SERVER_ENGINE',
  'OWN_SERVER_EVENT',
  'OWN_SERVER_SKILL',
  'OWN_SERVER_REFUSED',
] as const);
export type OwnServerIpcError = (typeof OWN_SERVER_IPC_ERRORS)[number];

/** Routines the screen lists from the server, at most. */
export const OWN_SERVER_ROUTINES_MAX = 200;

export const ownServerViewSchema = z.strictObject({
  /** The paired server, or null. Never its device key. */
  server: z
    .strictObject({
      host: z.string().min(1).max(260),
      port: z.int().min(1).max(65535),
      version: z.string().max(40),
      pairedAt: z.iso.datetime(),
    })
    .nullable(),
  /** Whether the server answered just now; false while not paired. */
  reachable: z.boolean(),
  /** Providers with a key in this PC's vault, which can be sent. Never the keys. */
  keysHere: z.array(ownServerEngineSchema),
  /** Providers with a key on the server. */
  keysThere: z.array(ownServerEngineSchema),
  routines: z
    .array(
      z.strictObject({
        id: z.uuid(),
        name: z.string().max(200),
        engine: z.string().max(40),
        enabled: z.boolean(),
        nextRunAt: z.string().max(64).nullable(),
        lastStatus: z.enum(RUN_STATUSES).nullable(),
        lastAt: z.string().max(64).nullable(),
      }),
    )
    .max(OWN_SERVER_ROUTINES_MAX),
});
export type OwnServerView = z.output<typeof ownServerViewSchema>;

const serverRoutineId = z.strictObject({ id: z.uuid() });

export const ownServerRequestSchemas = {
  'ownServer.get': z.strictObject({}),
  /** Main reads the pairing text from the clipboard once, pairs, and clears the clipboard. */
  'ownServer.pastePairing': z.strictObject({}),
  /** Send this PC's key for the provider to the server (OWN_SERVER_NO_KEY without one). */
  'ownServer.sendKey': z.strictObject({ engine: ownServerEngineSchema }),
  'ownServer.removeKey': z.strictObject({ engine: ownServerEngineSchema }),
  /** Copy one of this PC's routines to the server; its bot must run on a model API. */
  'ownServer.pushRoutine': z.strictObject({ routineId: z.string().min(1).max(128) }),
  'ownServer.removeRoutine': serverRoutineId,
  'ownServer.runRoutine': serverRoutineId,
  /** Unpair on the server when it answers, then delete this PC's device key either way. */
  'ownServer.forget': z.strictObject({}),
} as const;

export const ownServerResponseSchemas = Object.fromEntries(
  Object.keys(ownServerRequestSchemas).map((channel) => [channel, ownServerViewSchema]),
) as { readonly [K in keyof typeof ownServerRequestSchemas]: typeof ownServerViewSchema };

export type OwnServerChannel = keyof typeof ownServerRequestSchemas;
