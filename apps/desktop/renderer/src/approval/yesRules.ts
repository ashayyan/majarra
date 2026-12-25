/**
 * Which actions need a yes (P12-L1), over the bridge. Checked and never throws, like askbar/api.ts.
 * Spend and passwords are always 'ask'; an answer that says otherwise is not believed.
 */
import { YES_RULE_CHOICES, type MajarraBridge, type YesRuleChoice, type YesRulesView } from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isChoice = (v: unknown): v is YesRuleChoice => (YES_RULE_CHOICES as readonly unknown[]).includes(v);

/** The kinds of action the person can change, in the order the screen lists them. */
export const EDITABLE_ACTIONS = ['send', 'publish', 'delete', 'write'] as const;
export type EditableAction = (typeof EDITABLE_ACTIONS)[number];

export type YesRulesResult = { ok: true; rules: YesRulesView } | { ok: false; code: string };

/** One settings.getYesRules / settings.setYesRules answer, exactly. */
export function readYesRules(raw: unknown): YesRulesView | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 6) return null;
  const { send, publish, delete: del, write, spend, password } = raw;
  if (!isChoice(send) || !isChoice(publish) || !isChoice(del) || !isChoice(write)) return null;
  if (spend !== 'ask' || password !== 'ask') return null;
  return { send, publish, delete: del, write, spend, password };
}

async function answer(run: () => Promise<unknown>): Promise<YesRulesResult> {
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
  const rules = readYesRules(reply.data);
  return rules ? { ok: true, rules } : { ok: false, code: 'BAD_RESPONSE' };
}

export function getYesRules(bridge: MajarraBridge): Promise<YesRulesResult> {
  if (!bridge.channels.includes('settings.getYesRules')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return answer(() => bridge.invoke('settings.getYesRules', {}));
}

export function setYesRules(bridge: MajarraBridge, rules: YesRulesView): Promise<YesRulesResult> {
  return answer(() => bridge.invoke('settings.setYesRules', { ...rules, spend: 'ask', password: 'ask' }));
}

export interface AutoReview {
  enabled: boolean;
  /** The review may also let a step through that it finds low risk. */
  allowLow: boolean;
}
export type AutoReviewResult = { ok: true; review: AutoReview } | { ok: false; code: string };

async function autoReviewAnswer(run: () => Promise<unknown>): Promise<AutoReviewResult> {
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
  const data = reply.data;
  if (!isRecord(data) || !Object.keys(data).every((k) => k === 'enabled' || k === 'allowLow') || typeof data.enabled !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (data.allowLow !== undefined && typeof data.allowLow !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, review: { enabled: data.enabled, allowLow: data.allowLow === true } };
}

/** P12-L3: whether the auto review's second opinion is on, and whether it may let low-risk steps through. */
export function getAutoReview(bridge: MajarraBridge): Promise<AutoReviewResult> {
  if (!bridge.channels.includes('settings.getAutoReview')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return autoReviewAnswer(() => bridge.invoke('settings.getAutoReview', {}));
}

export function setAutoReview(bridge: MajarraBridge, review: AutoReview): Promise<AutoReviewResult> {
  return autoReviewAnswer(() => bridge.invoke('settings.setAutoReview', { ...review }));
}
