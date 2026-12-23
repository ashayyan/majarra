import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import {
  AVAILABLE_BOT_ENGINES,
  BOT_PACK_APPS_MAX,
  BOT_PACK_FORMAT,
  BOT_PACK_TEXT_MAX,
  BOT_PACK_VERSION,
  MAX_BOTS,
  botPackSchema,
  type Bot,
  type BotCreateInput,
  type BotPack,
  type BotPackBot,
  type BotPackPreview,
  type BotPackTier,
} from '@majarra/shared';
import { redactSecrets } from '../secrets/redact.js';
import { freeName } from './bot-draft.js';

/**
 * P12-B13: bot packs. Export turns chosen bots into a pack (never a secret, budget or PC app);
 * import reads a pack, refuses one that holds anything shaped like a secret, says whether it is
 * signed by one of Majarra's keys ("checked") or not ("community"), and plans the new bots: each
 * starts at Ask every time with no budget, whatever the pack suggests, under a free name.
 */

export type BotPackErrorCode = 'BOT_PACK_INVALID' | 'BOT_PACK_SECRET';

export class BotPackError extends Error {
  constructor(readonly code: BotPackErrorCode) {
    super(code === 'BOT_PACK_SECRET' ? 'The pack holds something shaped like a secret' : 'Not a bot pack Majarra can read');
    this.name = 'BotPackError';
  }
}

/** Keys sorted at every level, no spaces: the bytes a signature covers. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** What a signature covers: the pack without its signature. */
const unsigned = (pack: BotPack): Omit<BotPack, 'signature'> => {
  const rest: Partial<BotPack> = { ...pack };
  delete rest.signature;
  return rest as Omit<BotPack, 'signature'>;
};
const signedBytes = (pack: BotPack): Buffer => Buffer.from(canonicalJson(unsigned(pack)), 'utf8');

/** Signs a pack with an Ed25519 private key (release tooling and tests; the app never signs). */
export function signPack(pack: BotPack, privateKey: KeyObject): BotPack {
  return { ...unsigned(pack), signature: sign(null, signedBytes(pack), privateKey).toString('base64') };
}

/**
 * "checked" when the signature verifies with one of `keys` (Ed25519 public keys, PEM), else
 * "community". A key that does not parse is skipped; nothing here throws.
 */
export function packTier(pack: BotPack, keys: readonly string[]): BotPackTier {
  if (pack.signature === undefined) return 'community';
  const bytes = signedBytes(pack);
  const signature = Buffer.from(pack.signature, 'base64');
  for (const pem of keys) {
    try {
      const key = createPublicKey(pem);
      if (key.asymmetricKeyType === 'ed25519' && verify(null, bytes, key, signature)) return 'checked';
    } catch {
      // Not a usable key: try the next one.
    }
  }
  return 'community';
}

/** Every string in the value, at any depth. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (value !== null && typeof value === 'object') for (const [k, v] of Object.entries(value)) strings(v, strings(k, out));
  return out;
}

/** True when any text holds something the redactor would mask (token shapes or a vault value). */
export function holdsSecret(value: unknown, known: Iterable<string> = []): boolean {
  const values = [...known];
  return strings(value).some((s) => redactSecrets(s, { known: values }) !== s);
}

export interface PackOptions {
  /** Majarra's public keys for checked packs (PEM). */
  readonly keys?: readonly string[];
  /** The vault's values: a pack that holds one is refused like any other secret. */
  readonly known?: Iterable<string>;
  /** P12-B14: packs the app itself ships (templates); one of these, unchanged, is "checked". */
  readonly builtin?: readonly BotPack[];
}

/** True when the pack, signature aside, is exactly one the app ships. */
function isBuiltin(pack: BotPack, builtin: readonly BotPack[]): boolean {
  const text = canonicalJson(unsigned(pack));
  return builtin.some((b) => canonicalJson(unsigned(b)) === text);
}

/** A pack read from text, checked, with its tier. Throws BotPackError. */
export function readPack(text: string, options: PackOptions = {}): { readonly pack: BotPack; readonly tier: BotPackTier } {
  if (text.length > BOT_PACK_TEXT_MAX) throw new BotPackError('BOT_PACK_INVALID');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BotPackError('BOT_PACK_INVALID');
  }
  // Checked before the schema, so a secret anywhere in the file is named as such.
  if (holdsSecret(raw, options.known)) throw new BotPackError('BOT_PACK_SECRET');
  const parsed = botPackSchema.safeParse(raw);
  if (!parsed.success) throw new BotPackError('BOT_PACK_INVALID');
  // The signature covers the file as written: the schema reads an old tone as none.
  const tier = isBuiltin(parsed.data, options.builtin ?? []) ? 'checked' : packTier(raw as BotPack, options.keys ?? []);
  return { pack: parsed.data, tier };
}

/** The chosen bots as a pack's text, unsigned. Throws BOT_PACK_SECRET when a bot's text holds a secret. */
export function exportPack(bots: readonly Bot[], title: string, options: Pick<PackOptions, 'known'> = {}): string {
  const entries: BotPackBot[] = bots.slice(0, MAX_BOTS).map((b) => ({
    name: b.name,
    avatar: b.avatar,
    description: b.description,
    rolePrompt: b.rolePrompt,
    tone: b.tone,
    engine: b.engine,
    model: b.model,
    apps: [],
    approvalLevel: b.approvalLevel,
  }));
  const pack = botPackSchema.safeParse({ format: BOT_PACK_FORMAT, version: BOT_PACK_VERSION, title, bots: entries });
  if (!pack.success) throw new BotPackError('BOT_PACK_INVALID');
  if (holdsSecret(pack.data, options.known)) throw new BotPackError('BOT_PACK_SECRET');
  const text = JSON.stringify(pack.data, null, 2);
  if (text.length > BOT_PACK_TEXT_MAX) throw new BotPackError('BOT_PACK_INVALID');
  return text;
}

/** What importing would show: the pack, its tier, every app its bots expect, and the room left. */
export function previewPack(pack: BotPack, tier: BotPackTier, liveBots: number): BotPackPreview {
  const apps: string[] = [];
  for (const bot of pack.bots) for (const app of bot.apps.slice(0, BOT_PACK_APPS_MAX)) if (!apps.includes(app)) apps.push(app);
  return { title: pack.title, tier, bots: pack.bots, apps, room: Math.max(0, MAX_BOTS - liveBots) };
}

/**
 * The bots to create: every one at Ask every time with no budget (a pack, checked or not, never
 * raises the approval level), on an engine the app can run, under a name no live bot has.
 */
export function importInputs(pack: BotPack, takenNames: readonly string[]): BotCreateInput[] {
  const taken = [...takenNames];
  const engines: readonly string[] = AVAILABLE_BOT_ENGINES;
  return pack.bots.map((b) => {
    const name = freeName(b.name, taken);
    taken.push(name);
    const engineOk = engines.includes(b.engine);
    return {
      name,
      avatar: b.avatar,
      rolePrompt: b.rolePrompt,
      description: b.description,
      engine: engineOk ? (b.engine as NonNullable<BotCreateInput['engine']>) : 'claude',
      model: engineOk ? b.model : null,
      approvalLevel: 'ask_always',
      budgetDaily: null,
      tone: b.tone,
    };
  });
}
