/**
 * Accounts and handover over the bridge (owner, 2026-12-17). Every answer is read field by field;
 * calls never throw: the screen gets a value or a code (main's NOT_FOUND, NOT_IMPLEMENTED…, or
 * UNAVAILABLE / BAD_RESPONSE here). No call carries a key or token: an account is a name, a kind,
 * a limit and its usage.
 */
import {
  ACCOUNT_KINDS,
  ACCOUNT_SIGN_IN_PROBLEMS,
  ACCOUNT_SIGN_IN_STATES,
  type AccountSignInState,
  ACCOUNT_USAGE_SOURCES,
  type AccountChatView,
  type AccountKind,
  type AccountSettingsView,
  type AccountSwitchView,
  type AccountView,
  type MajarraBridge,
} from '../bridge';

export type AccountsResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v !== '';
const nullableNum = (v: unknown): v is number | null => v === null || isNum(v);
const nullableStr = (v: unknown): v is string | null => v === null || isStr(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

async function answerOf(run: () => Promise<unknown>): Promise<AccountsResult<unknown>> {
  let answer: unknown;
  try {
    answer = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) return { ok: false, code: isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE' };
  return { ok: true, value: answer.data };
}

export function readAccount(raw: unknown): AccountView | null {
  if (!isRecord(raw) || !isRecord(raw.usage)) return null;
  const { accountId, kind, engine, company, label, planName, limitPercent, capUsd, capTokens, ownProfile, needsSignIn } = raw;
  const u = raw.usage;
  if (!isStr(accountId) || !oneOf(ACCOUNT_KINDS, kind) || !isStr(engine) || !isStr(company) || !isStr(label) || !nullableStr(planName)) return null;
  if (!isNum(limitPercent) || !nullableNum(capUsd) || !nullableNum(capTokens) || typeof ownProfile !== 'boolean' || typeof needsSignIn !== 'boolean') return null;
  if (!nullableNum(u.percent) || !oneOf(ACCOUNT_USAGE_SOURCES, u.source) || !nullableNum(u.resetsAt) || !isNum(u.monthUsd) || !isNum(u.monthTokens)) return null;
  return {
    accountId,
    kind,
    engine,
    company,
    label,
    planName,
    limitPercent,
    capUsd,
    capTokens,
    ownProfile,
    needsSignIn,
    usage: { percent: u.percent, source: u.source, resetsAt: u.resetsAt, monthUsd: u.monthUsd, monthTokens: u.monthTokens },
  };
}

function readSettings(raw: unknown): AccountSettingsView | null {
  if (!isRecord(raw) || typeof raw.askBeforeSwitch !== 'boolean' || typeof raw.sameCompany !== 'boolean') return null;
  return { askBeforeSwitch: raw.askBeforeSwitch, sameCompany: raw.sameCompany };
}

export interface AccountsList {
  accounts: AccountView[];
  ownOrder: boolean;
  settings: AccountSettingsView;
}

export async function listAccounts(bridge: MajarraBridge, botId?: string): Promise<AccountsResult<AccountsList>> {
  if (!bridge.channels.includes('accounts.list')) return { ok: false, code: 'NOT_IMPLEMENTED' };
  const a = await answerOf(() => bridge.invoke('accounts.list', botId === undefined ? {} : { botId }));
  if (!a.ok) return a;
  const v = a.value;
  if (!isRecord(v) || !Array.isArray(v.accounts) || typeof v.ownOrder !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  const accounts = v.accounts.map(readAccount);
  const settings = readSettings(v.settings);
  if (accounts.some((x) => x === null) || settings === null) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, value: { accounts: accounts as AccountView[], ownOrder: v.ownOrder, settings } };
}

async function accountOf(run: () => Promise<unknown>): Promise<AccountsResult<AccountView>> {
  const a = await answerOf(run);
  if (!a.ok) return a;
  const account = isRecord(a.value) ? readAccount(a.value.account) : null;
  return account ? { ok: true, value: account } : { ok: false, code: 'BAD_RESPONSE' };
}

export const addAccount = (
  bridge: MajarraBridge,
  input: { kind: AccountKind; engine: string; label: string; planName?: string; ownProfile?: boolean },
) => accountOf(() => bridge.invoke('accounts.add', input));

export const updateAccount = (
  bridge: MajarraBridge,
  input: { accountId: string; label?: string; planName?: string | null; limitPercent?: number; capUsd?: number | null; capTokens?: number | null },
) => accountOf(() => bridge.invoke('accounts.update', input));

export async function removeAccount(bridge: MajarraBridge, accountId: string): Promise<boolean> {
  const a = await answerOf(() => bridge.invoke('accounts.remove', { accountId }));
  return a.ok && isRecord(a.value) && a.value.removed === true;
}

export async function reorderAccounts(bridge: MajarraBridge, accountIds: string[], botId?: string): Promise<boolean> {
  const a = await answerOf(() => bridge.invoke('accounts.reorder', botId === undefined ? { accountIds } : { accountIds, botId }));
  return a.ok;
}

export async function setAccountSettings(bridge: MajarraBridge, patch: Partial<AccountSettingsView>): Promise<AccountsResult<AccountSettingsView>> {
  const a = await answerOf(() => bridge.invoke('accounts.setSettings', patch));
  if (!a.ok) return a;
  const s = readSettings(a.value);
  return s ? { ok: true, value: s } : { ok: false, code: 'BAD_RESPONSE' };
}

export async function signInAccount(
  bridge: MajarraBridge,
  accountId: string,
): Promise<AccountsResult<{ opened: boolean; problem: (typeof ACCOUNT_SIGN_IN_PROBLEMS)[number] | null }>> {
  const a = await answerOf(() => bridge.invoke('accounts.signIn', { accountId }));
  if (!a.ok) return a;
  const v = a.value;
  if (!isRecord(v) || typeof v.opened !== 'boolean' || !(v.problem === null || oneOf(ACCOUNT_SIGN_IN_PROBLEMS, v.problem))) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, value: { opened: v.opened, problem: v.problem } };
}

/**
 * Subscriptions (owner, 2026-12-19): ask main whether each subscription account's CLI is signed in
 * (one account, or all without an id). Main asks the CLI itself; nothing here reads a credential.
 */
export async function checkSignIn(
  bridge: MajarraBridge,
  accountId?: string,
): Promise<AccountsResult<{ accountId: string; state: AccountSignInState }[]>> {
  const a = await answerOf(() => bridge.invoke('accounts.checkSignIn', accountId === undefined ? {} : { accountId }));
  if (!a.ok) return a;
  const v = a.value;
  if (!isRecord(v) || !Array.isArray(v.results)) return { ok: false, code: 'BAD_RESPONSE' };
  const results: { accountId: string; state: AccountSignInState }[] = [];
  for (const r of v.results) {
    if (!isRecord(r) || !isStr(r.accountId) || !oneOf(ACCOUNT_SIGN_IN_STATES, r.state)) return { ok: false, code: 'BAD_RESPONSE' };
    results.push({ accountId: r.accountId, state: r.state });
  }
  return { ok: true, value: results };
}

function readSwitch(raw: unknown): AccountSwitchView | null {
  if (!isRecord(raw)) return null;
  const { switchId, fromLabel, toLabel, percent, handover, at } = raw;
  if (!isStr(switchId) || !isStr(fromLabel) || !isStr(toLabel) || !isNum(percent) || typeof handover !== 'boolean' || !isStr(at)) return null;
  return { switchId, fromLabel, toLabel, percent, handover, at };
}

export async function readAccountChat(bridge: MajarraBridge, threadId: string): Promise<AccountsResult<AccountChatView>> {
  if (!bridge.channels.includes('accounts.chat')) return { ok: false, code: 'NOT_IMPLEMENTED' };
  const a = await answerOf(() => bridge.invoke('accounts.chat', { threadId }));
  if (!a.ok) return a;
  const v = a.value;
  if (!isRecord(v) || !Array.isArray(v.switches)) return { ok: false, code: 'BAD_RESPONSE' };
  const account =
    v.account === null ? null : isRecord(v.account) && isStr(v.account.label) && oneOf(ACCOUNT_KINDS, v.account.kind) ? { label: v.account.label, kind: v.account.kind } : undefined;
  const switches = v.switches.map(readSwitch);
  const ask =
    v.ask === null
      ? null
      : isRecord(v.ask) && isStr(v.ask.fromLabel) && isStr(v.ask.toLabel) && isNum(v.ask.percent)
        ? { fromLabel: v.ask.fromLabel, toLabel: v.ask.toLabel, percent: v.ask.percent }
        : undefined;
  if (account === undefined || ask === undefined || switches.some((s) => s === null)) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, value: { account, switches: switches as AccountSwitchView[], ask } };
}

export async function answerSwitch(bridge: MajarraBridge, threadId: string, switchNow: boolean): Promise<boolean> {
  const a = await answerOf(() => bridge.invoke('accounts.answerSwitch', { threadId, switchNow }));
  return a.ok && isRecord(a.value) && a.value.switched === true;
}

export async function openHandover(bridge: MajarraBridge, threadId: string): Promise<boolean> {
  const a = await answerOf(() => bridge.invoke('accounts.openHandover', { threadId }));
  return a.ok && isRecord(a.value) && a.value.opened === true;
}
