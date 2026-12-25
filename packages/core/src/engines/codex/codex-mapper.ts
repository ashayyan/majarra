import { createHash } from 'node:crypto';
import type { EngineErrorCode, EngineEventBody } from '@majarra/shared';
import type { CodexPlanSnapshot, CodexRateWindow } from './codex-state.js';
import type { EngineAccess } from '../types.js';
import type { TokenUsageBreakdown } from './protocol.js';

/** Pure mapping from app-server messages to Majarra's engine events (P3-B1, ADR 0004). */

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

const MAX_SUMMARY = 4_000;
const MAX_ERROR = 2_000;
const MAX_NAME = 200;
const MAX_VERSION = 64;

/**
 * Stable hash of the role text, what the turn may touch and a folder other than the engine's own: a
 * different value starts a new Codex thread.
 */
export function codexFingerprint(instructions: string | undefined, access?: EngineAccess, cwd?: string): string {
  return createHash('sha256')
    .update(access === undefined && cwd === undefined ? (instructions ?? '') : JSON.stringify([access ?? null, cwd ?? null, instructions ?? '']))
    .digest('hex')
    .slice(0, 32);
}

/** CLI version from the handshake's userAgent (`codex_cli_rs/0.175.0 (Linux; x86_64) …`). */
export function versionFromUserAgent(result: unknown): string | undefined {
  const ua = isRecord(result) ? str(result['userAgent']) : undefined;
  const version = ua ? /\/(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)/.exec(ua)?.[1] : undefined;
  return version?.slice(0, MAX_VERSION);
}

// ------------------------------------------------------------------------------------ account

export interface CodexAccountStatus {
  readonly signedIn: boolean;
  readonly accountType: string | null;
  readonly planType: string | null;
}

/** `account/read`: only the account type and plan; e-mail, user id and workspace are dropped. */
export function parseAccount(result: unknown): CodexAccountStatus {
  if (!isRecord(result)) return { signedIn: false, accountType: null, planType: null };
  const account = isRecord(result['account']) ? result['account'] : null;
  const requiresAuth = result['requiresOpenaiAuth'] !== false;
  return {
    signedIn: account !== null || !requiresAuth,
    accountType: account ? (str(account['type']) ?? null) : null,
    planType: account ? (str(account['planType']) ?? null) : null,
  };
}

function parseWindow(v: unknown): CodexRateWindow | null {
  if (!isRecord(v)) return null;
  const usedPercent = num(v['usedPercent']);
  if (usedPercent === undefined) return null;
  return { usedPercent, windowDurationMins: num(v['windowDurationMins']) ?? null, resetsAt: num(v['resetsAt']) ?? null };
}

/** Merge a (possibly sparse) RateLimitSnapshot into the last plan snapshot. */
export function mergeRateLimits(prev: CodexPlanSnapshot | null, snapshot: unknown, now: number): CodexPlanSnapshot | null {
  if (!isRecord(snapshot)) return null;
  return {
    accountType: prev?.accountType ?? null,
    planType: str(snapshot['planType']) ?? prev?.planType ?? null,
    primary: parseWindow(snapshot['primary']) ?? prev?.primary ?? null,
    secondary: parseWindow(snapshot['secondary']) ?? prev?.secondary ?? null,
    limitReached: 'rateLimitReachedType' in snapshot ? (str(snapshot['rateLimitReachedType']) ?? null) : (prev?.limitReached ?? null),
    updatedAt: now,
  };
}

export function withAccount(prev: CodexPlanSnapshot | null, account: CodexAccountStatus, now: number): CodexPlanSnapshot {
  return {
    accountType: account.accountType,
    planType: account.planType ?? (account.signedIn ? (prev?.planType ?? null) : null),
    primary: prev?.primary ?? null,
    secondary: prev?.secondary ?? null,
    limitReached: prev?.limitReached ?? null,
    updatedAt: now,
  };
}

// -------------------------------------------------------------------------------------- usage

export type Tokens = TokenUsageBreakdown;

export function parseTokens(v: unknown): Tokens | null {
  if (!isRecord(v)) return null;
  const n = (k: string): number => Math.max(0, num(v[k]) ?? 0);
  return {
    totalTokens: n('totalTokens'),
    inputTokens: n('inputTokens'),
    cachedInputTokens: n('cachedInputTokens'),
    cacheWriteInputTokens: n('cacheWriteInputTokens'),
    outputTokens: n('outputTokens'),
    reasoningOutputTokens: n('reasoningOutputTokens'),
  };
}

export function subtractTokens(a: Tokens, b: Tokens): Tokens {
  const d = (k: keyof Tokens): number => Math.max(0, a[k] - b[k]);
  return {
    totalTokens: d('totalTokens'),
    inputTokens: d('inputTokens'),
    cachedInputTokens: d('cachedInputTokens'),
    cacheWriteInputTokens: d('cacheWriteInputTokens'),
    outputTokens: d('outputTokens'),
    reasoningOutputTokens: d('reasoningOutputTokens'),
  };
}

/**
 * A turn's usage event from its token delta. Codex counts cached (and cache-write) input inside
 * `inputTokens`; Majarra keeps them apart so a ledger sum counts each token once. Reasoning output
 * is already inside `outputTokens`. No costUsd: Codex reports no money, and cost is never invented.
 */
export function usageBody(delta: Tokens, model?: string | null): Extract<EngineEventBody, { type: 'usage' }> {
  const cached = delta.cachedInputTokens;
  const written = delta.cacheWriteInputTokens;
  return {
    type: 'usage',
    inputTokens: Math.max(0, delta.inputTokens - cached - written),
    outputTokens: delta.outputTokens,
    cacheReadTokens: cached,
    cacheWriteTokens: written,
    // The model the turn ran on, which Codex picks itself when the run names none.
    ...(model ? { model } : {}),
  };
}

// ------------------------------------------------------------------------------------- errors

/** The tag of a `codexErrorInfo`: the string itself, or the one key of the object form. */
export function errorTag(info: unknown): string | null {
  if (typeof info === 'string') return info;
  if (isRecord(info)) return Object.keys(info)[0] ?? null;
  return null;
}

const NETWORK_TAGS = new Set(['httpConnectionFailed', 'responseStreamConnectionFailed', 'responseStreamDisconnected', 'serverOverloaded', 'internalServerError']);

export function turnErrorBody(error: unknown): Extract<EngineEventBody, { type: 'error' }> {
  const tag = isRecord(error) ? errorTag(error['codexErrorInfo']) : null;
  const message = (isRecord(error) ? str(error['message']) : undefined) ?? 'The turn failed';
  let code: EngineErrorCode = 'UNKNOWN';
  if (tag === 'unauthorized') code = 'AUTH_REQUIRED';
  else if (tag === 'usageLimitExceeded') code = 'RATE_LIMITED';
  else if (tag !== null && NETWORK_TAGS.has(tag)) code = 'NETWORK';
  return {
    type: 'error',
    code,
    message: `Codex turn failed${tag ? ` (${tag.slice(0, 64)})` : ''}: ${message}`.slice(0, MAX_ERROR),
    retryable: code === 'RATE_LIMITED' || code === 'NETWORK',
  };
}

// -------------------------------------------------------------------------------------- tools

const MAX_ID = 128;

/** An item id as a tool-call id: kept as is when the event schema takes it, else hashed. */
export function toolCallIdFor(raw: string): string {
  return raw.length > 0 && raw.length <= MAX_ID ? raw : `codex-${createHash('sha256').update(raw).digest('hex').slice(0, 40)}`;
}

/** One step of Codex's plan, as `turn/plan/updated` sends it (status: pending, inProgress, completed). */
export interface PlanStep {
  readonly step: string;
  readonly status: string;
}

const PLAN_STEPS_MAX = 50;
const PLAN_TEXT_MAX = 500;

/**
 * P8-F2: a `turn/plan/updated` notification's plan, kept to the steps and an explanation
 * (bounded; engine text, shown as data). Null when the plan is not a list of steps.
 */
export function planOf(params: Record<string, unknown>): { explanation?: string; plan: PlanStep[] } | null {
  const plan = params['plan'];
  if (!Array.isArray(plan)) return null;
  const steps: PlanStep[] = [];
  for (const entry of plan.slice(0, PLAN_STEPS_MAX)) {
    if (!isRecord(entry)) continue;
    const step = str(entry['step']);
    const status = str(entry['status']);
    if (step === undefined || status === undefined) continue;
    steps.push({ step: step.slice(0, PLAN_TEXT_MAX), status: status.slice(0, 32) });
  }
  const explanation = str(params['explanation']);
  return { ...(explanation !== undefined && explanation !== '' && { explanation: explanation.slice(0, PLAN_TEXT_MAX) }), plan: steps };
}

export interface ToolInfo {
  readonly toolCallId: string;
  readonly name: string;
  readonly input: unknown;
  readonly summary: string;
  readonly risk: 'low' | 'medium' | 'high';
}

/** One file of a change: `kind` is Codex's own word for it, or 'move' for the place an updated file goes to. */
interface ChangedFile {
  readonly path: string;
  readonly kind?: string;
}

/** Every file a change touches, the target of a move as a file of its own, so each one is judged and shown. */
function changedFiles(changes: unknown): { files: ChangedFile[]; summary: string } {
  const files: ChangedFile[] = [];
  const edited: string[] = [];
  const said: string[] = [];
  for (const change of Array.isArray(changes) ? changes : []) {
    const path = isRecord(change) ? str(change['path']) : undefined;
    if (!isRecord(change) || path === undefined) continue;
    const update = isRecord(change['kind']) ? change['kind'] : { type: change['kind'] };
    const kind = str(update['type']);
    const target = str(update['move_path']);
    files.push({ path, ...(kind !== undefined && { kind: kind.slice(0, 32) }) });
    if (target !== undefined) files.push({ path: target, kind: 'move' });
    if (kind === 'delete') said.push(`Delete ${path}`);
    else if (target !== undefined) said.push(`Move ${path} to ${target}`);
    else edited.push(path);
  }
  if (edited.length > 0) said.unshift(`Edit ${edited.join(', ')}`);
  return { files, summary: said.join('. ') || 'Edit files' };
}

/**
 * The tool behind a thread item, named so the PolicyEngine classifies it (`shell`, `edit_file`,
 * `web_search`, `mcp__server__tool`). Null for items that are not tool calls.
 */
export function toolOfItem(item: unknown): ToolInfo | null {
  if (!isRecord(item)) return null;
  const raw = str(item['id']);
  if (!raw) return null;
  const id = toolCallIdFor(raw);
  switch (item['type']) {
    case 'commandExecution': {
      const command = str(item['command']) ?? '';
      const cwd = str(item['cwd']);
      return { toolCallId: id, name: 'shell', input: { command, ...(cwd !== undefined && { cwd }) }, summary: `Run: ${command}`.slice(0, MAX_SUMMARY), risk: 'high' };
    }
    case 'fileChange': {
      const { files, summary } = changedFiles(item['changes']);
      return { toolCallId: id, name: 'edit_file', input: { changes: files }, summary: summary.slice(0, MAX_SUMMARY), risk: 'high' };
    }
    case 'mcpToolCall': {
      const server = str(item['server']) ?? 'unknown';
      const tool = str(item['tool']) ?? 'unknown';
      const name = `mcp__${server}__${tool}`.slice(0, MAX_NAME);
      return { toolCallId: id, name, input: item['arguments'] ?? {}, summary: name, risk: 'medium' };
    }
    case 'webSearch': {
      const query = str(item['query']) ?? '';
      return { toolCallId: id, name: 'web_search', input: { query }, summary: `Search: ${query}`.slice(0, MAX_SUMMARY), risk: 'medium' };
    }
    default:
      return null;
  }
}

/** `item/completed` status → onToolResult; null while the item is still running. */
export function toolResultOf(item: unknown): 'done' | 'error' | null {
  if (!isRecord(item)) return null;
  const status = item['status'];
  if (status === 'completed') return 'done';
  if (status === 'failed' || status === 'declined') return 'error';
  return null;
}

/** The tool for a command approval when the item was never announced. */
export function commandApprovalTool(params: Record<string, unknown>): ToolInfo {
  const command = str(params['command']) ?? '';
  const cwd = str(params['cwd']);
  const reason = str(params['reason']);
  return {
    toolCallId: toolCallIdFor(str(params['itemId']) ?? 'unknown'),
    name: 'shell',
    input: { command, ...(cwd !== undefined && { cwd }) },
    summary: `Run: ${command}${reason ? ` (${reason})` : ''}`.slice(0, MAX_SUMMARY),
    risk: 'high',
  };
}

/** The permissions a request asks for, without the null (not asked) parts. */
export function requestedPermissions(params: Record<string, unknown>): Record<string, unknown> {
  const asked = isRecord(params['permissions']) ? params['permissions'] : {};
  const out: Record<string, unknown> = {};
  for (const key of ['network', 'fileSystem']) {
    const v = asked[key];
    if (v !== null && v !== undefined) out[key] = v;
  }
  return out;
}

export function permissionsTool(params: Record<string, unknown>): ToolInfo {
  const permissions = requestedPermissions(params);
  const reason = str(params['reason']);
  return {
    toolCallId: toolCallIdFor(str(params['itemId']) ?? 'unknown'),
    name: 'request_permissions',
    input: { permissions, ...(reason !== undefined && { reason }) },
    summary: `Grant ${Object.keys(permissions).join(' and ') || 'permissions'} for this turn${reason ? `: ${reason}` : ''}`.slice(0, MAX_SUMMARY),
    risk: 'high',
  };
}
