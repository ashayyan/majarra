import { z } from 'zod';
import { secretOk } from './paste.js';

/**
 * Bots (P2-B1, PLAN §3): a name, a planet avatar, a role prompt, an engine and model, an approval
 * level, a daily budget and a tone. Up to MAX_BOTS live bots (PLAN §2 v1 limits).
 */

/** v1 limit (PLAN §2): live bots; archived ones do not count. */
export const MAX_BOTS = 8;
export const BOT_NAME_MAX = 40;
export const BOT_ROLE_PROMPT_MAX = 4000;
/** P12-B12: a bot's short description of itself, shown on its card and used to say who it is. */
export const BOT_ABOUT_MAX = 300;
/** Highest daily budget a bot may have, in US dollars. */
export const BOT_BUDGET_MAX_USD = 1000;
const BOT_MODEL_MAX = 100;

/**
 * A bot's planet, one for each of the MAX_BOTS bots, in the order new bots take them. What each
 * looks like is the renderer's (planets/looks.ts). Ids are stored and travel in packs: add, never rename.
 */
export const BOT_AVATARS = Object.freeze(['sky', 'oasis', 'rose', 'gold', 'ember', 'violet', 'silver', 'sulphur'] as const);
/**
 * Engines a stored bot may name (D26). New bots can pick AVAILABLE_BOT_ENGINES only: an engine
 * joins that list once the app can run it and its terms row is checked (D24). `copilot` is the
 * GitHub Copilot CLI over ACP (agent `github-copilot-cli`); `opencode` is the person's OpenCode
 * CLI over ACP (`opencode acp`, P3-B6), offered only once it is found installed; `codex` is the
 * person's Codex CLI driven as `codex app-server` (P3-B1); `devin` is Devin in Cognition's cloud,
 * driven through Devin's API v3 with the person's own token (owner, 2026-12-17).
 * Subscriptions (owner, 2026-12-19): `antigravity` is Google Antigravity (`agy acp`, the person's
 * Google sign-in, chat only, Gemini models only), `grok` is xAI's Grok Build (`grok agent stdio`)
 * and `cursor` is the Cursor CLI (`cursor-agent acp`), each over ACP with the CLI's own sign-in.
 */
export const BOT_ENGINES = Object.freeze([
  'claude',
  'codex',
  'copilot',
  'opencode',
  'devin',
  'antigravity',
  'grok',
  'cursor',
  'anthropic',
  'openai',
  'gemini',
  'deepseek',
  'xai',
  'mistral',
  'groq',
  'openrouter',
  'ollama',
  'lmstudio',
] as const);
export const AVAILABLE_BOT_ENGINES = BOT_ENGINES;
/**
 * Engines that call a model's own API with the person's key, or a model server on this PC (P3-B2
 * to P3-B5, P3-F1). Each matches a provider preset in core's `engines/api/providers.ts`.
 */
export const API_ENGINES = Object.freeze([
  'anthropic',
  'openai',
  'gemini',
  'deepseek',
  'xai',
  'mistral',
  'groq',
  'openrouter',
  'ollama',
  'lmstudio',
] as const);
export type ApiEngineId = (typeof API_ENGINES)[number];
/** PLAN §3: Ask every time / Ask for risky / Just do it (the bot table's CHECK). */
export const APPROVAL_LEVELS = Object.freeze(['ask_always', 'ask_risky', 'just_do_it'] as const);
/**
 * What a chat can pick when it starts (owner, 2026-12-11): Ask every time, Ask for risky steps, or
 * Full access. Full access runs commands and edits in the workspace without asking, and still
 * asks before anything that cannot be undone: a send, a delete or a payment through an app, any
 * path outside the workspace, credentials and passwords, and system changes.
 */
export const CHAT_MODES = Object.freeze(['ask_always', 'ask_risky', 'full_access'] as const);
/** Every level the approval policy knows: a bot's levels and a chat's modes. */
export const POLICY_LEVELS = Object.freeze(['ask_always', 'ask_risky', 'just_do_it', 'full_access'] as const);
/** PLAN §5 per-bot tone override. Null keeps the app default. */
export const BOT_TONES = Object.freeze(['brief'] as const);

export type BotAvatar = (typeof BOT_AVATARS)[number];
export type BotEngine = (typeof BOT_ENGINES)[number];
export type ApprovalLevel = (typeof APPROVAL_LEVELS)[number];
export type ChatMode = (typeof CHAT_MODES)[number];
export type PolicyLevel = (typeof POLICY_LEVELS)[number];
export type BotTone = (typeof BOT_TONES)[number];

/**
 * Never starts with '-', so it cannot pose as a flag. A '/' is allowed for API models named by
 * their maker (OpenRouter's "vendor/model"); the Claude argv builder still refuses it.
 */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]/]*$/;

export function isBotModelId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= BOT_MODEL_MAX && MODEL_ID.test(value);
}

/** C0/C1 controls and the bidi embedding, override and isolate marks, which can disguise a name. */
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

export const botNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(BOT_NAME_MAX)
  .refine((n) => !UNSAFE_NAME_CHARS.test(n), { message: 'Name has control characters' });

/** P3-B7: most backups a bot may list, tried in order when its engine fails before answering. */
export const BOT_FALLBACKS_MAX = 2;

const modelField = z.string().max(BOT_MODEL_MAX).regex(MODEL_ID).nullable();

/** One backup: an engine and, optionally, its model (null: that engine's default). */
export const botFallbackSchema = z.strictObject({
  engine: z.enum(AVAILABLE_BOT_ENGINES),
  model: modelField,
});
export type BotFallback = z.infer<typeof botFallbackSchema>;

const fallbackKey = (f: BotFallback): string => `${f.engine}\u0000${f.model ?? ''}`;

/** Backups in the order they are tried; the same engine and model never twice. */
export const botFallbacksSchema = z
  .array(botFallbackSchema)
  .max(BOT_FALLBACKS_MAX)
  .refine((list) => new Set(list.map(fallbackKey)).size === list.length, { message: 'A backup is listed twice' });

/** Whether a backup repeats the bot's own engine and model, which would only fail the same way. */
export function fallbackRepeatsMain(main: { engine: string; model: string | null }, list: readonly BotFallback[]): boolean {
  return list.some((f) => f.engine === main.engine && (f.model ?? null) === (main.model ?? null));
}

/** Whether an engine calls a model's own API or a model server on this PC (not a subscription CLI). */
export function isApiEngine(engine: string): engine is ApiEngineId {
  return (API_ENGINES as readonly string[]).includes(engine);
}

/**
 * P3-B7 / P9-B8: why a bot's light model can't be kept: only an API engine may switch models
 * between turns (a subscription CLI is never rerouted), and a light model that is the bot's own
 * model would change nothing. Null when it is fine or there is none.
 */
export function lightModelProblem(bot: { engine: string; model: string | null; lightModel: string | null }): 'notApi' | 'same' | null {
  if (bot.lightModel === null) return null;
  if (!isApiEngine(bot.engine)) return 'notApi';
  return bot.lightModel === bot.model ? 'same' : null;
}

const fields = {
  avatar: z.enum(BOT_AVATARS),
  rolePrompt: z.string().max(BOT_ROLE_PROMPT_MAX),
  description: z.string().trim().max(BOT_ABOUT_MAX),
  model: modelField,
  fallbacks: botFallbacksSchema,
  /** P3-B7: the model an API engine answers short messages with, and every message near the bot's budget; null: none. */
  lightModel: modelField,
  /**
   * P3-B12: when the bot's own plan is known to be out of room (the tool said so, or it hit its
   * limit lately), its first backup with room takes the turn at once. Off by default.
   */
  skipFullPlan: z.boolean(),
  approvalLevel: z.enum(APPROVAL_LEVELS),
  budgetDaily: z.number().finite().min(0).max(BOT_BUDGET_MAX_USD).nullable(),
  tone: z.enum(BOT_TONES).nullable(),
};

/** What a new bot may set. Omitted: empty role prompt, Claude, CLI default model, ask_risky, no budget, default tone. */
export const botCreateSchema = z.strictObject({
  name: botNameSchema,
  avatar: fields.avatar,
  rolePrompt: fields.rolePrompt.optional(),
  description: fields.description.optional(),
  engine: z.enum(AVAILABLE_BOT_ENGINES).optional(),
  model: fields.model.optional(),
  fallbacks: fields.fallbacks.optional(),
  lightModel: fields.lightModel.optional(),
  skipFullPlan: fields.skipFullPlan.optional(),
  approvalLevel: fields.approvalLevel.optional(),
  budgetDaily: fields.budgetDaily.optional(),
  tone: fields.tone.optional(),
});

const patchFields = {
  name: botNameSchema.optional(),
  avatar: fields.avatar.optional(),
  rolePrompt: fields.rolePrompt.optional(),
  description: fields.description.optional(),
  engine: z.enum(AVAILABLE_BOT_ENGINES).optional(),
  model: fields.model.optional(),
  fallbacks: fields.fallbacks.optional(),
  lightModel: fields.lightModel.optional(),
  skipFullPlan: fields.skipFullPlan.optional(),
  approvalLevel: fields.approvalLevel.optional(),
  budgetDaily: fields.budgetDaily.optional(),
  tone: fields.tone.optional(),
};

const hasAField = (patch: Record<string, unknown>): boolean => Object.keys(patch).some((k) => k !== 'botId' && k !== 'secretOk');

/** The fields bot.update changes; at least one. */
export const botPatchSchema = z
  .strictObject(patchFields)
  .refine((p) => hasAField(p), { message: 'Nothing to update' });

const botId = z.uuid();

/** P12-B10: longest description a bot may be drafted from. */
export const BOT_DESCRIPTION_MAX = 2000;

/**
 * P12-B10: a bot drafted from the person's words, for the editor to show. Nothing is created until
 * they press Create there. `source` says whether the model drafted it or only their words did.
 */
export const botDraftSchema = z.strictObject({
  name: z.string().min(1).max(BOT_NAME_MAX),
  avatar: fields.avatar,
  rolePrompt: fields.rolePrompt,
  description: z.string().max(BOT_ABOUT_MAX),
  engine: z.enum(AVAILABLE_BOT_ENGINES),
  approvalLevel: fields.approvalLevel,
  budgetDaily: fields.budgetDaily,
  tone: fields.tone,
  source: z.enum(['model', 'words']),
});

export const botRequestSchemas = {
  // Live bots, oldest first. No arguments.
  'bot.list': z.strictObject({}),
  'bot.get': z.strictObject({ botId }),
  'bot.create': botCreateSchema.extend({ secretOk }),
  'bot.update': z.strictObject({ botId, ...patchFields, secretOk }).refine((p) => hasAField(p), { message: 'Nothing to update' }),
  // A bot with history (threads or runs) is archived, not erased; one without is removed.
  'bot.delete': z.strictObject({ botId }),
  // P12-B10: a draft from the person's words; it creates nothing.
  'bot.draft': z.strictObject({ description: z.string().trim().min(1).max(BOT_DESCRIPTION_MAX), secretOk }),
} as const;

export const botSchema = z.strictObject({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(BOT_NAME_MAX),
  avatar: fields.avatar,
  rolePrompt: fields.rolePrompt,
  description: z.string().max(BOT_ABOUT_MAX),
  engine: z.enum(BOT_ENGINES),
  model: fields.model,
  fallbacks: fields.fallbacks,
  lightModel: fields.lightModel,
  skipFullPlan: fields.skipFullPlan,
  approvalLevel: fields.approvalLevel,
  budgetDaily: fields.budgetDaily,
  tone: fields.tone,
  createdAt: z.string().max(64),
  updatedAt: z.string().max(64),
});

export const botResponseSchemas = {
  'bot.list': z.strictObject({ bots: z.array(botSchema).max(MAX_BOTS) }),
  'bot.get': botSchema.nullable(),
  'bot.create': botSchema,
  'bot.update': botSchema,
  /** archived: the bot had history, so its row stays (hidden) and its threads keep their messages. */
  'bot.delete': z.strictObject({ deleted: z.literal(true), archived: z.boolean() }),
  'bot.draft': botDraftSchema,
} as const;

export type BotChannel = keyof typeof botRequestSchemas;
export const BOT_CHANNELS: readonly BotChannel[] = Object.freeze(Object.keys(botRequestSchemas) as BotChannel[]);

export type Bot = z.output<typeof botSchema>;
export type BotCreateInput = z.output<typeof botCreateSchema>;
export type BotPatch = z.output<typeof botPatchSchema>;
export type BotListResponse = z.output<(typeof botResponseSchemas)['bot.list']>;
export type BotDeleteResponse = z.output<(typeof botResponseSchemas)['bot.delete']>;
export type BotDraft = z.output<typeof botDraftSchema>;

/**
 * Error codes the bot.* channels answer with, besides the shared ones (NOT_FOUND, INVALID_PAYLOAD).
 * P12-B13: a bot pack Majarra does not read, or one that holds something shaped like a secret.
 */
export const BOT_ERROR_CODES = Object.freeze(['BOT_LIMIT', 'BOT_NAME_TAKEN', 'BOT_PACK_INVALID', 'BOT_PACK_SECRET'] as const);
export type BotErrorCode = (typeof BOT_ERROR_CODES)[number];
