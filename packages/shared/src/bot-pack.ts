import { z } from 'zod';
import { APP_KEY } from './job.js';
import { APPROVAL_LEVELS, BOT_ABOUT_MAX, BOT_AVATARS, BOT_ENGINES, BOT_ROLE_PROMPT_MAX, BOT_TONES, MAX_BOTS, botNameSchema, botSchema, isBotModelId } from './bot.js';

/**
 * P12-B13: bot packs. A pack is a small JSON file that carries bots from one Majarra to another:
 * each bot's name, planet, description, role, tone, engine and model, and the apps it expects to
 * be connected. It never carries a secret, a budget, PC apps or anything else that grants access:
 * a pack whose text holds something shaped like a secret is refused, and every imported bot starts
 * at Ask every time, whatever the pack suggests. A pack signed with one of Majarra's keys is
 * "checked"; any other pack is "community".
 */

export const BOT_PACK_FORMAT = 'majarra.bot-pack';
export const BOT_PACK_VERSION = 1;
/** Longest pack text the app reads, in characters. */
export const BOT_PACK_TEXT_MAX = 100_000;
export const BOT_PACK_TITLE_MAX = 80;
/** Most apps one bot in a pack may list. */
export const BOT_PACK_APPS_MAX = 20;
/** An Ed25519 signature, base64: 88 characters with padding. */
const SIGNATURE = /^[A-Za-z0-9+/]{86}==$/;

export const BOT_PACK_TIERS = Object.freeze(['checked', 'community'] as const);
export type BotPackTier = (typeof BOT_PACK_TIERS)[number];

const packTitle = z
  .string()
  .trim()
  .min(1)
  .max(BOT_PACK_TITLE_MAX)
  // eslint-disable-next-line no-control-regex
  .refine((t) => !/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/.test(t), { message: 'Title has control characters' });

/** A bot's tone; the two tones older versions wrote are read as none, so their packs still import. */
const packTone = z.union([z.enum(BOT_TONES), z.enum(['fusha', 'khaleeji']).transform(() => null)]);

/** One bot in a pack. `approvalLevel` is only what the author suggests: imports start at ask_always. */
export const botPackBotSchema = z.strictObject({
  name: botNameSchema,
  avatar: z.enum(BOT_AVATARS),
  description: z.string().trim().max(BOT_ABOUT_MAX),
  rolePrompt: z.string().max(BOT_ROLE_PROMPT_MAX),
  tone: packTone.nullable(),
  engine: z.enum(BOT_ENGINES),
  model: z.string().refine(isBotModelId, { message: 'Not a model id' }).nullable(),
  /** Apps the bot expects the person to connect, as steps name them (`slack`, `google-calendar`). */
  apps: z.array(z.string().regex(APP_KEY)).max(BOT_PACK_APPS_MAX),
  approvalLevel: z.enum(APPROVAL_LEVELS),
});
export type BotPackBot = z.infer<typeof botPackBotSchema>;

export const botPackSchema = z.strictObject({
  format: z.literal(BOT_PACK_FORMAT),
  version: z.literal(BOT_PACK_VERSION),
  title: packTitle,
  bots: z.array(botPackBotSchema).min(1).max(MAX_BOTS),
  /** Ed25519 over the pack without this field, as canonical JSON (core/bots/bot-pack.ts). */
  signature: z.string().regex(SIGNATURE).optional(),
});
export type BotPack = z.infer<typeof botPackSchema>;

/** What the person sees before they import: the pack as read, its tier, and how many bots fit. */
export const botPackPreviewSchema = z.strictObject({
  title: z.string().min(1).max(BOT_PACK_TITLE_MAX),
  tier: z.enum(BOT_PACK_TIERS),
  bots: z.array(botPackBotSchema).min(1).max(MAX_BOTS),
  /** Every app the pack's bots expect, once each, in pack order. */
  apps: z.array(z.string().regex(APP_KEY)).max(BOT_PACK_APPS_MAX * MAX_BOTS),
  /** How many more live bots there is room for now. */
  room: z.number().int().min(0).max(MAX_BOTS),
});
export type BotPackPreview = z.infer<typeof botPackPreviewSchema>;

const packText = z.string().min(1).max(BOT_PACK_TEXT_MAX);

/** P12-B14: how many templates the app ships at most, and the shape of a template's id. */
export const BOT_TEMPLATES_MAX = 20;
export const BOT_TEMPLATE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** P12-B14: a built-in template: a pack the app ships, with what the list shows of it. */
export const botTemplateSchema = z.strictObject({
  id: z.string().regex(BOT_TEMPLATE_ID),
  title: z.string().min(1).max(BOT_PACK_TITLE_MAX),
  /** Every app its bots expect, once each. */
  apps: z.array(z.string().regex(APP_KEY)).max(BOT_PACK_APPS_MAX * MAX_BOTS),
  bots: z.number().int().min(1).max(MAX_BOTS),
  /** The pack itself, to preview and import like any other. */
  text: packText,
});
export type BotTemplateSummary = z.infer<typeof botTemplateSchema>;

export const botPackRequestSchemas = {
  // The chosen bots as a pack, unsigned; refused when a bot's text holds a secret.
  'bot.packExport': z.strictObject({ botIds: z.array(z.uuid()).min(1).max(MAX_BOTS), title: packTitle }),
  // Reads a pack and says what importing it would do; it creates nothing.
  'bot.packPreview': z.strictObject({ text: packText }),
  // Creates the pack's bots, each at Ask every time.
  'bot.packImport': z.strictObject({ text: packText }),
  // P12-B14: the job and industry templates the app ships.
  'bot.templates': z.strictObject({}),
} as const;

export const botPackResponseSchemas = {
  'bot.packExport': z.strictObject({ text: packText }),
  'bot.packPreview': botPackPreviewSchema,
  'bot.packImport': z.strictObject({ bots: z.array(botSchema).min(1).max(MAX_BOTS) }),
  'bot.templates': z.strictObject({ templates: z.array(botTemplateSchema).max(BOT_TEMPLATES_MAX) }),
} as const;

export type BotPackChannel = keyof typeof botPackRequestSchemas;
export type BotPackExportResponse = z.output<(typeof botPackResponseSchemas)['bot.packExport']>;
export type BotTemplatesResponse = z.output<(typeof botPackResponseSchemas)['bot.templates']>;
export type BotPackImportResponse = z.output<(typeof botPackResponseSchemas)['bot.packImport']>;
