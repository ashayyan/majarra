import { z } from 'zod';

/**
 * Always allow (P12-L2). From an approval card the person can let one bot run the same kind of
 * step again without asking, in a narrow scope main works out from the step itself:
 *
 * - tool: this tool, inside the workspace (a step outside it still asks).
 * - host: this tool on this one site.
 * - command: commands that start with these words (one or two), with no pipes or chaining.
 *
 * Never offered or applied for spending money, passwords, deletes, a step past a safety floor, a
 * kind of action the person set to always ask, a bot set to always ask, or after the chat read a
 * web page, a mail or another app's data. At most ALLOW_RULES_MAX rules; each one is listed in
 * settings and can be removed.
 */

export const ALLOW_RULES_MAX = 20;
export const ALLOW_SCOPE_KINDS = ['tool', 'host', 'command'] as const;
export type AllowScopeKind = (typeof ALLOW_SCOPE_KINDS)[number];
export const ALLOW_TOOL_MAX = 128;
export const ALLOW_VALUE_MAX = 200;
export const ALLOW_BOT_MAX = 128;

export const allowScopeSchema = z
  .strictObject({
    kind: z.enum(ALLOW_SCOPE_KINDS),
    tool: z.string().min(1).max(ALLOW_TOOL_MAX),
    /** The site for host, the command's first words for command, empty for tool. */
    value: z.string().max(ALLOW_VALUE_MAX),
  })
  .refine((s) => (s.kind === 'tool' ? s.value === '' : s.value.trim() !== ''), { message: 'Scope value does not fit its kind' });
export type AllowScope = z.output<typeof allowScopeSchema>;

export const allowRuleSchema = z.strictObject({
  id: z.uuid(),
  /** The bot the rule is for; null for a chat with no bot. */
  botId: z.string().min(1).max(ALLOW_BOT_MAX).nullable(),
  scope: allowScopeSchema,
  createdAt: z.iso.datetime(),
});
export type AllowRule = z.output<typeof allowRuleSchema>;

export const alwaysAllowRequestSchemas = {
  // Whether the card for this approval may offer Always allow, and for what scope.
  'approval.alwaysOffer': z.strictObject({ approvalId: z.string().min(1).max(128) }),
  'settings.listAllowRules': z.strictObject({}),
  'settings.removeAllowRule': z.strictObject({ id: z.uuid() }),
} as const;

export interface AlwaysOfferResponse {
  scope: AllowScope | null;
}
export interface AllowRulesResponse {
  rules: AllowRule[];
}
export interface RemoveAllowRuleResponse {
  removed: boolean;
}
