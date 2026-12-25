/**
 * Always allow (P12-L2) and Ask first (P12-L4) over the bridge: the scope an approval card may
 * offer, the saved rules for the settings list, and adding an Ask first rule. Checked and never throws, like yesRules.ts. Main decides whether
 * a step may be offered at all; the renderer only shows what main sends, after checking its shape.
 */
import type { MajarraBridge } from '../bridge';

export const ALLOW_SCOPE_KINDS = ['tool', 'host', 'command'] as const;
export type AllowScopeKind = (typeof ALLOW_SCOPE_KINDS)[number];
export const ALLOW_RULES_MAX = 20;
export const ALLOW_RULE_EFFECTS = ['allow', 'ask', 'never'] as const;
export type AllowRuleEffect = (typeof ALLOW_RULE_EFFECTS)[number];
/** In an Ask first or a Never rule: any tool (scope.tool) or every bot (botId). */
export const ALLOW_ANY = '*';
const TOOL_MAX = 128;
const VALUE_MAX = 200;
const BOT_MAX = 128;

export interface AllowScopeView {
  kind: AllowScopeKind;
  tool: string;
  value: string;
}

export interface AllowRuleView {
  id: string;
  botId: string | null;
  scope: AllowScopeView;
  effect: AllowRuleEffect;
  createdAt: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasOnly = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k)) && keys.every((k) => k in o);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readAllowScope(raw: unknown): AllowScopeView | null {
  if (!isRecord(raw) || !hasOnly(raw, ['kind', 'tool', 'value'])) return null;
  const { kind, tool, value } = raw;
  if (!(ALLOW_SCOPE_KINDS as readonly unknown[]).includes(kind)) return null;
  if (typeof tool !== 'string' || tool === '' || tool.length > TOOL_MAX) return null;
  if (typeof value !== 'string' || value.length > VALUE_MAX) return null;
  if (kind === 'tool' ? value !== '' : value.trim() === '') return null;
  return { kind: kind as AllowScopeKind, tool, value };
}

export function readAllowRule(raw: unknown): AllowRuleView | null {
  if (!isRecord(raw) || !hasOnly(raw, ['id', 'botId', 'scope', 'effect', 'createdAt'])) return null;
  const { id, botId, effect, createdAt } = raw;
  if (!(ALLOW_RULE_EFFECTS as readonly unknown[]).includes(effect)) return null;
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  if (botId !== null && (typeof botId !== 'string' || botId === '' || botId.length > BOT_MAX)) return null;
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) return null;
  const scope = readAllowScope(raw.scope);
  if (!scope) return null;
  // Any tool or any bot is for rules that hold a bot back; an Always allow rule shown that way is off-shape.
  if (effect === 'allow' && (botId === ALLOW_ANY || scope.tool === ALLOW_ANY)) return null;
  return { id, botId, scope, effect: effect as AllowRuleEffect, createdAt };
}

type Answer<T> = { ok: true; value: T } | { ok: false; code: string };

async function call<T>(bridge: MajarraBridge, run: () => Promise<unknown>, read: (data: unknown) => T | null): Promise<Answer<T>> {
  let reply: unknown;
  try {
    reply = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!reply.ok) {
    const code = isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(reply.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

/** The scope this approval's card may offer; null when none, or when main has no such channel. */
export async function getAlwaysOffer(bridge: MajarraBridge, approvalId: string): Promise<AllowScopeView | null> {
  if (!bridge.channels.includes('approval.alwaysOffer')) return null;
  const r = await call(
    bridge,
    () => bridge.invoke('approval.alwaysOffer', { approvalId }),
    (data) => {
      if (!isRecord(data) || !hasOnly(data, ['scope'])) return null;
      if (data.scope === null) return { scope: null };
      const scope = readAllowScope(data.scope);
      return scope ? { scope } : null;
    },
  );
  return r.ok ? r.value.scope : null;
}

export function listAllowRules(bridge: MajarraBridge): Promise<Answer<AllowRuleView[]>> {
  if (!bridge.channels.includes('settings.listAllowRules')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return call(
    bridge,
    () => bridge.invoke('settings.listAllowRules', {}),
    (data) => {
      if (!isRecord(data) || !hasOnly(data, ['rules']) || !Array.isArray(data.rules)) return null;
      if (data.rules.length > ALLOW_RULES_MAX * ALLOW_RULE_EFFECTS.length) return null;
      const rules = data.rules.map(readAllowRule);
      if (rules.some((r) => r === null)) return null;
      const read = rules as AllowRuleView[];
      return ALLOW_RULE_EFFECTS.some((e) => read.filter((r) => r.effect === e).length > ALLOW_RULES_MAX) ? null : read;
    },
  );
}

const watching = new Set<(removed?: string) => void>();

/** Tells `listener` when this window made a rule that holds bots back, or took any rule away: `removed`, by its id. */
export function onRulesChanged(listener: (removed?: string) => void): () => void {
  watching.add(listener);
  return () => watching.delete(listener);
}

const rulesChanged = (removed?: string) => {
  for (const listener of watching) listener(removed);
};

export async function removeAllowRule(bridge: MajarraBridge, id: string): Promise<Answer<boolean>> {
  const r = await call(
    bridge,
    () => bridge.invoke('settings.removeAllowRule', { id }),
    (data) => (isRecord(data) && hasOnly(data, ['removed']) && typeof data.removed === 'boolean' ? data.removed : null),
  );
  if (r.ok) rulesChanged(id);
  return r;
}

/** Whether main can add Ask first rules (P12-L4). */
export const canAddAskRules = (bridge: MajarraBridge): boolean => bridge.channels.includes('settings.addAskRule');

/**
 * Add an Ask first rule (P12-L4). The answer's value is the saved rule, or null when 20 Ask first
 * rules already exist. A saved rule that is not an Ask first rule for what was asked is off-shape.
 */
export function addAskRule(bridge: MajarraBridge, botId: string | null, scope: AllowScopeView): Promise<Answer<AllowRuleView | null>> {
  return addRule(bridge, 'settings.addAskRule', 'ask', botId, scope);
}

/** Add a Never rule: no bot it covers may take that step, in God mode too. Null when there are 20. */
export function addNeverRule(bridge: MajarraBridge, botId: string | null, scope: AllowScopeView): Promise<Answer<AllowRuleView | null>> {
  return addRule(bridge, 'settings.addNeverRule', 'never', botId, scope);
}

async function addRule(
  bridge: MajarraBridge,
  channel: 'settings.addAskRule' | 'settings.addNeverRule',
  effect: AllowRuleEffect,
  botId: string | null,
  scope: AllowScopeView,
): Promise<Answer<AllowRuleView | null>> {
  if (!bridge.channels.includes(channel)) return { ok: false, code: 'NOT_IMPLEMENTED' };
  const r = await call(
    bridge,
    () => bridge.invoke(channel, { botId, scope }),
    (data) => {
      if (!isRecord(data) || !hasOnly(data, ['rule'])) return null;
      if (data.rule === null) return { rule: null };
      const rule = readAllowRule(data.rule);
      if (!rule || rule.effect !== effect || rule.botId !== botId) return null;
      const same = rule.scope.kind === scope.kind && rule.scope.tool === scope.tool && rule.scope.value === scope.value;
      return same ? { rule } : null;
    },
  );
  if (!r.ok) return r;
  if (r.value.rule) rulesChanged();
  return { ok: true, value: r.value.rule };
}

/** A site as typed ("https://Shop.example/cart" or "shop.example") down to its host name; null when it is not one. */
export function siteOf(typed: string): string | null {
  const text = typed.trim();
  if (text === '') return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase();
    return host.length > 0 && host.length <= VALUE_MAX && host.includes('.') ? host : null;
  } catch {
    return null;
  }
}

/** The scope the rule form describes, or null when it is not filled in well. */
export function askScopeOf(kind: AllowScopeKind, typed: string): AllowScopeView | null {
  const text = typed.trim().replace(/\s+/g, ' ');
  if (kind === 'host') {
    const host = siteOf(text);
    return host ? { kind, tool: ALLOW_ANY, value: host } : null;
  }
  if (kind === 'command') return text !== '' && text.length <= VALUE_MAX ? { kind, tool: ALLOW_ANY, value: text } : null;
  return text !== '' && text !== ALLOW_ANY && !/\s/.test(text) && text.length <= TOOL_MAX ? { kind, tool: text, value: '' } : null;
}
