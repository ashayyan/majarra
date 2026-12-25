import { z } from 'zod';

/**
 * Which actions need a yes (P12-L1). The person picks, per kind of action, whether a bot always
 * asks, follows its own approval level, or goes ahead without asking. Spending money and anything
 * to do with passwords always ask: those two rules cannot be changed by anyone, including the
 * person, a bot or a pack.
 *
 * - ask: asks every time, on every bot, also in Full access.
 * - bot_level: the bot's approval level decides (what Majarra did before this setting).
 * - no_ask: goes ahead without asking, but only on a bot set to Just do it or a chat in Full
 *   access, only when nothing in the call touches a password, a key, the system or a path outside
 *   the workspace, and only before the chat read a web page, a mail or another app's data.
 */

export const ACTION_CLASSES = ['send', 'publish', 'delete', 'write', 'spend', 'password'] as const;
export type ActionClass = (typeof ACTION_CLASSES)[number];

/** These always ask. A rule for them other than ask is refused. */
export const LOCKED_ACTION_CLASSES = ['spend', 'password'] as const satisfies readonly ActionClass[];

export const YES_RULE_CHOICES = ['ask', 'bot_level', 'no_ask'] as const;
export type YesRuleChoice = (typeof YES_RULE_CHOICES)[number];

const choice = z.enum(YES_RULE_CHOICES);

export const yesRulesSchema = z.strictObject({
  send: choice,
  publish: choice,
  delete: choice,
  write: choice,
  spend: z.literal('ask'),
  password: z.literal('ask'),
});
export type YesRules = z.output<typeof yesRulesSchema>;

/** Until the person changes them: each bot's level decides, and spend and passwords ask. */
export const DEFAULT_YES_RULES: YesRules = Object.freeze({
  send: 'bot_level',
  publish: 'bot_level',
  delete: 'bot_level',
  write: 'bot_level',
  spend: 'ask',
  password: 'ask',
});

/** A stored value, read field by field; anything unknown falls back to the default for that field. */
export function readYesRules(value: unknown): YesRules {
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const pick = (key: 'send' | 'publish' | 'delete' | 'write'): YesRuleChoice => {
    const parsed = choice.safeParse(raw[key]);
    return parsed.success ? parsed.data : DEFAULT_YES_RULES[key];
  };
  return { send: pick('send'), publish: pick('publish'), delete: pick('delete'), write: pick('write'), spend: 'ask', password: 'ask' };
}

/**
 * Auto review (P12-L3): a cheap model's second opinion on steps that would run without asking.
 * Off by default. It can only make a step ask.
 */
export const autoReviewSettingSchema = z.strictObject({
  enabled: z.boolean(),
  /** The review may also let a low-risk step run. Off by default; never a send, a payment, a delete or a post. */
  allowLow: z.boolean().default(false),
});
export type AutoReviewSetting = z.infer<typeof autoReviewSettingSchema>;
export const DEFAULT_AUTO_REVIEW: AutoReviewSetting = Object.freeze({ enabled: false, allowLow: false });

export const yesRulesRequestSchemas = {
  'settings.getYesRules': z.strictObject({}),
  'settings.setYesRules': yesRulesSchema,
  'settings.getAutoReview': z.strictObject({}),
  'settings.setAutoReview': autoReviewSettingSchema,
} as const;
