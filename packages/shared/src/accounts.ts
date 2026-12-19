import { z } from 'zod';
import { API_ENGINES } from './bot.js';

/**
 * Accounts and handover (owner, 2026-12-17): the person connects several AI accounts (Claude Code
 * and Codex plans, Copilot, Devin, model API keys, models on this PC), sets a limit on each
 * (default 90%), and puts them in the order to use, for every bot or for one bot. When a chat's
 * account reaches its limit, Majarra lets the step finish, writes HANDOVER.md into the chat's
 * folder and carries on with the next account, which starts with the handover as context.
 *
 * Several plans of one CLI (two Claude Code plans) are separate profiles: Majarra starts the CLI
 * with its own config folder (CLAUDE_CONFIG_DIR, CODEX_HOME) in a folder Majarra made, and the
 * person signs in once in a terminal window running the CLI's own login. Majarra never reads,
 * copies or moves anything inside those folders. An account row holds no e-mail, key or token.
 */

/** What an account is. Each kind runs on one bot engine (BOT_ENGINES). */
export const ACCOUNT_KINDS = Object.freeze([
  'claude_plan',
  'codex_plan',
  'copilot',
  'devin',
  'api_key',
  'local',
  'google_plan',
  'grok_plan',
  'cursor_plan',
] as const);
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

/** Engines that run models on this PC; every other API engine needs the person's key. */
export const LOCAL_ENGINES = Object.freeze(['ollama', 'lmstudio'] as const);
/** Engines an api_key account may name. */
export const KEY_ENGINES = Object.freeze(API_ENGINES.filter((e) => !(LOCAL_ENGINES as readonly string[]).includes(e)));

/** The engine each plan kind runs on; api_key and local name theirs. */
export const KIND_ENGINE: Readonly<Partial<Record<AccountKind, string>>> = Object.freeze({
  claude_plan: 'claude',
  codex_plan: 'codex',
  copilot: 'copilot',
  devin: 'devin',
  google_plan: 'antigravity',
  grok_plan: 'grok',
  cursor_plan: 'cursor',
});

/** Kinds whose CLI can run as a separate profile with its own config folder. */
export const PROFILE_KINDS = Object.freeze(['claude_plan', 'codex_plan'] as const satisfies readonly AccountKind[]);
/** Subscription kinds: two of one company in a row is the "same company rotation" setting. */
export const PLAN_KINDS = Object.freeze([
  'claude_plan',
  'codex_plan',
  'copilot',
  'devin',
  'google_plan',
  'grok_plan',
  'cursor_plan',
] as const satisfies readonly AccountKind[]);
/**
 * Subscriptions the person signs in to with the vendor's own CLI (owner, 2026-12-19: "sign in to
 * use your own subscription, not an API key"). Devin is a plan too, but connects with a token
 * pasted in its own section, so it is not here.
 */
export const SIGN_IN_KINDS = Object.freeze([
  'claude_plan',
  'codex_plan',
  'copilot',
  'google_plan',
  'grok_plan',
  'cursor_plan',
] as const satisfies readonly AccountKind[]);
export type SignInKind = (typeof SIGN_IN_KINDS)[number];

/** Whether an account of this kind is a subscription (judged by plan limits, never by money caps). */
export function isPlanKind(kind: AccountKind): boolean {
  return (PLAN_KINDS as readonly string[]).includes(kind);
}

export const ACCOUNTS_MAX = 20;
export const ACCOUNT_LABEL_MAX = 40;
export const ACCOUNT_PLAN_NAME_MAX = 40;
export const ACCOUNT_LIMIT_MIN = 50;
export const ACCOUNT_LIMIT_MAX = 100;
export const ACCOUNT_LIMIT_DEFAULT = 90;
export const ACCOUNT_CAP_USD_MAX = 100_000;
export const ACCOUNT_CAP_TOKENS_MAX = 100_000_000_000;
/** Most switches one chat's notice list carries (newest first). */
export const ACCOUNT_SWITCHES_MAX = 20;

/** Which company runs an account, for the same-company rule and the card's logo. */
export function accountCompany(kind: AccountKind, engine: string): string {
  switch (kind) {
    case 'claude_plan':
      return 'anthropic';
    case 'codex_plan':
      return 'openai';
    case 'copilot':
      return 'github';
    case 'devin':
      return 'cognition';
    case 'google_plan':
      return 'google';
    case 'grok_plan':
      return 'xai';
    case 'cursor_plan':
      return 'cursor';
    case 'local':
      return 'local';
    case 'api_key':
      return engine === 'gemini' ? 'google' : engine;
  }
}

/** Whether an account of this kind may name this engine. */
export function accountEngineValid(kind: AccountKind, engine: string): boolean {
  const fixed = KIND_ENGINE[kind];
  if (fixed !== undefined) return engine === fixed;
  if (kind === 'local') return (LOCAL_ENGINES as readonly string[]).includes(engine);
  return (KEY_ENGINES as readonly string[]).includes(engine);
}

const id = z.uuid();
/** C0/C1 controls and bidi embedding, override and isolate marks (same rule as bot names). */
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const label = z
  .string()
  .trim()
  .min(1)
  .max(ACCOUNT_LABEL_MAX)
  .refine((s) => !UNSAFE_CHARS.test(s), { message: 'bad_characters' });
const planName = z
  .string()
  .trim()
  .min(1)
  .max(ACCOUNT_PLAN_NAME_MAX)
  .refine((s) => !UNSAFE_CHARS.test(s), { message: 'bad_characters' });
const limitPercent = z.int().min(ACCOUNT_LIMIT_MIN).max(ACCOUNT_LIMIT_MAX);
const capUsd = z.number().min(0).max(ACCOUNT_CAP_USD_MAX).finite();
const capTokens = z.int().min(0).max(ACCOUNT_CAP_TOKENS_MAX);
const engine = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);

/** Where an account's meter comes from. */
export const ACCOUNT_USAGE_SOURCES = Object.freeze(['reported', 'spend', 'tokens', 'none'] as const);
export type AccountUsageSource = (typeof ACCOUNT_USAGE_SOURCES)[number];

export const accountUsageSchema = z.strictObject({
  /** Share used, 0 to 100 (capped for the meter); null when nothing measures it. */
  percent: z.number().min(0).max(100).nullable(),
  source: z.enum(ACCOUNT_USAGE_SOURCES),
  /** When the tool said the window starts over (ms since 1970), if it did. */
  resetsAt: z.int().min(0).nullable(),
  /** This calendar month on this account, from Majarra's own records. */
  monthUsd: z.number().min(0),
  monthTokens: z.int().min(0),
});
export type AccountUsage = z.output<typeof accountUsageSchema>;

export const accountViewSchema = z.strictObject({
  accountId: id,
  kind: z.enum(ACCOUNT_KINDS),
  engine,
  company: z.string().min(1).max(64),
  label,
  planName: planName.nullable(),
  limitPercent,
  capUsd: capUsd.nullable(),
  capTokens: capTokens.nullable(),
  /** Runs with its own config folder (a second plan of the same CLI). */
  ownProfile: z.boolean(),
  /** The engine refused its sign-in on the last run: the person signs in again. */
  needsSignIn: z.boolean(),
  usage: accountUsageSchema,
});
export type AccountView = z.output<typeof accountViewSchema>;

export const accountSettingsSchema = z.strictObject({
  /** Ask in the chat before switching (off: switch on its own and say so). */
  askBeforeSwitch: z.boolean(),
  /** Switch between two accounts of the same company (off by default: may break its terms). */
  sameCompany: z.boolean(),
});
export type AccountSettings = z.output<typeof accountSettingsSchema>;

/** One switch in a chat, as its notice shows it. Labels are the person's own account names. */
export const accountSwitchSchema = z.strictObject({
  switchId: id,
  fromLabel: z.string().min(1).max(ACCOUNT_LABEL_MAX),
  toLabel: z.string().min(1).max(ACCOUNT_LABEL_MAX),
  /** The share the old account was at when it switched, 0 to 100 (rounded). */
  percent: z.int().min(0).max(100),
  /** Whether HANDOVER.md was written (main opens it; the path stays in main). */
  handover: z.boolean(),
  at: z.iso.datetime(),
});
export type AccountSwitch = z.output<typeof accountSwitchSchema>;

/** A switch waiting for the person's yes ("ask before switching"). */
export const accountSwitchAskSchema = z.strictObject({
  fromLabel: z.string().min(1).max(ACCOUNT_LABEL_MAX),
  toLabel: z.string().min(1).max(ACCOUNT_LABEL_MAX),
  percent: z.int().min(0).max(100),
});
export type AccountSwitchAsk = z.output<typeof accountSwitchAskSchema>;

export const ACCOUNT_SIGN_IN_PROBLEMS = Object.freeze(['not_a_profile', 'no_terminal', 'failed'] as const);
export type AccountSignInProblem = (typeof ACCOUNT_SIGN_IN_PROBLEMS)[number];

/**
 * Whether a subscription account is signed in (owner, 2026-12-19), as main last checked it by
 * asking the vendor's own CLI (its status command, or the ACP agent's session/new); never by
 * reading a credential file. `unknown`: the check could not tell (timed out, or no way to ask).
 */
export const ACCOUNT_SIGN_IN_STATES = Object.freeze(['signed_in', 'signed_out', 'not_installed', 'unknown'] as const);
export type AccountSignInState = (typeof ACCOUNT_SIGN_IN_STATES)[number];
/** Most accounts one sign-in check answers for. */
export const ACCOUNT_SIGN_IN_CHECKS_MAX = ACCOUNTS_MAX;

export const accountRequestSchemas = {
  /** Accounts in the order a bot uses them (its own order, else the global one); no botId: global. */
  'accounts.list': z.strictObject({ botId: id.optional() }),
  'accounts.add': z
    .strictObject({
      kind: z.enum(ACCOUNT_KINDS),
      engine,
      label,
      planName: planName.optional(),
      /** A second plan of the same CLI: its own config folder and sign-in. */
      ownProfile: z.boolean().optional(),
    })
    .refine((a) => accountEngineValid(a.kind, a.engine), { message: 'engine_kind', path: ['engine'] })
    .refine((a) => a.ownProfile !== true || (PROFILE_KINDS as readonly string[]).includes(a.kind), {
      message: 'no_profile',
      path: ['ownProfile'],
    }),
  'accounts.update': z
    .strictObject({
      accountId: id,
      label: label.optional(),
      planName: planName.nullable().optional(),
      limitPercent: limitPercent.optional(),
      capUsd: capUsd.nullable().optional(),
      capTokens: capTokens.nullable().optional(),
    })
    .refine((u) => Object.keys(u).length > 1, { message: 'empty' }),
  'accounts.remove': z.strictObject({ accountId: id }),
  /**
   * The order to use: every account id once. With botId, that bot's own order; `accountIds: []`
   * with a botId puts the bot back on the global order.
   */
  'accounts.reorder': z.strictObject({ accountIds: z.array(id).max(ACCOUNTS_MAX), botId: id.optional() }),
  'accounts.setSettings': z
    .strictObject({ askBeforeSwitch: z.boolean().optional(), sameCompany: z.boolean().optional() })
    .refine((s) => Object.keys(s).length > 0, { message: 'empty' }),
  /** Open a terminal window running the CLI's own login for this profile. */
  'accounts.signIn': z.strictObject({ accountId: id }),
  /**
   * Ask each subscription account's CLI whether it is signed in (no accountId: every subscription
   * account). Short timeouts; the answer is kept on the account as needsSignIn.
   */
  'accounts.checkSignIn': z.strictObject({ accountId: id.optional() }),
  /** The chat's account, its switches (newest first) and a switch waiting for a yes. */
  'accounts.chat': z.strictObject({ threadId: id }),
  /** Answer a waiting switch: yes switches now, no stays on the account until it is full. */
  'accounts.answerSwitch': z.strictObject({ threadId: id, switchNow: z.boolean() }),
  /** Open the chat's latest HANDOVER.md in the system's viewer. */
  'accounts.openHandover': z.strictObject({ threadId: id }),
} as const;

export const accountResponseSchemas = {
  'accounts.list': z.strictObject({
    accounts: z.array(accountViewSchema).max(ACCOUNTS_MAX),
    /** The bot has its own order (false: it follows the global one). */
    ownOrder: z.boolean(),
    settings: accountSettingsSchema,
  }),
  'accounts.add': z.strictObject({ account: accountViewSchema }),
  'accounts.update': z.strictObject({ account: accountViewSchema }),
  'accounts.remove': z.strictObject({ removed: z.boolean() }),
  'accounts.reorder': z.strictObject({ ok: z.literal(true) }),
  'accounts.setSettings': accountSettingsSchema,
  'accounts.signIn': z.strictObject({ opened: z.boolean(), problem: z.enum(ACCOUNT_SIGN_IN_PROBLEMS).nullable() }),
  'accounts.checkSignIn': z.strictObject({
    results: z.array(z.strictObject({ accountId: id, state: z.enum(ACCOUNT_SIGN_IN_STATES) })).max(ACCOUNT_SIGN_IN_CHECKS_MAX),
  }),
  'accounts.chat': z.strictObject({
    account: z.strictObject({ label: z.string().min(1).max(ACCOUNT_LABEL_MAX), kind: z.enum(ACCOUNT_KINDS) }).nullable(),
    switches: z.array(accountSwitchSchema).max(ACCOUNT_SWITCHES_MAX),
    ask: accountSwitchAskSchema.nullable(),
  }),
  'accounts.answerSwitch': z.strictObject({ switched: z.boolean() }),
  'accounts.openHandover': z.strictObject({ opened: z.boolean() }),
} as const;

export type AccountChannel = keyof typeof accountRequestSchemas;
export type AccountsListResponse = z.output<(typeof accountResponseSchemas)['accounts.list']>;
export type AccountsChatResponse = z.output<(typeof accountResponseSchemas)['accounts.chat']>;
export type AccountsSignInResponse = z.output<(typeof accountResponseSchemas)['accounts.signIn']>;
export type AccountsCheckSignInResponse = z.output<(typeof accountResponseSchemas)['accounts.checkSignIn']>;
