/**
 * Always allow (P12-L2) over the bridge: the scope an approval card may offer, and the saved
 * rules for the settings list. Checked and never throws, like yesRules.ts. Main decides whether
 * a step may be offered at all; the renderer only shows what main sends, after checking its shape.
 */
import type { MajarraBridge } from '../bridge';

export const ALLOW_SCOPE_KINDS = ['tool', 'host', 'command'] as const;
export type AllowScopeKind = (typeof ALLOW_SCOPE_KINDS)[number];
export const ALLOW_RULES_MAX = 20;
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
  if (!isRecord(raw) || !hasOnly(raw, ['id', 'botId', 'scope', 'createdAt'])) return null;
  const { id, botId, createdAt } = raw;
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  if (botId !== null && (typeof botId !== 'string' || botId === '' || botId.length > BOT_MAX)) return null;
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) return null;
  const scope = readAllowScope(raw.scope);
  return scope ? { id, botId, scope, createdAt } : null;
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
      if (!isRecord(data) || !hasOnly(data, ['rules']) || !Array.isArray(data.rules) || data.rules.length > ALLOW_RULES_MAX) return null;
      const rules = data.rules.map(readAllowRule);
      return rules.some((r) => r === null) ? null : (rules as AllowRuleView[]);
    },
  );
}

export function removeAllowRule(bridge: MajarraBridge, id: string): Promise<Answer<boolean>> {
  return call(
    bridge,
    () => bridge.invoke('settings.removeAllowRule', { id }),
    (data) => (isRecord(data) && hasOnly(data, ['removed']) && typeof data.removed === 'boolean' ? data.removed : null),
  );
}
