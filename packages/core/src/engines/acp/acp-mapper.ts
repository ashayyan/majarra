/**
 * Pure mapping from ACP v1 messages to Majarra engine terms (P3-B8). Shapes follow the official
 * schema (@agentclientprotocol/sdk 2.14.0, schema/v1/schema.json, read 2026-12-11). Agent output
 * is untrusted: every field is checked before use and anything unexpected is dropped.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { PolicyRisk } from '../../policy/approval-policy.js';
import type { EngineContextReading } from '../types.js';

/** The ACP major version this client speaks (`initialize.protocolVersion`). */
export const ACP_PROTOCOL_VERSION = 1;

/** Longest text_delta the shared schema takes; longer chunks are split. */
export const MAX_DELTA_CHARS = 64_000;
const MAX_TOOL_NAME = 200;
const MAX_SUMMARY = 4_000;

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const count = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined;

/** ToolKind from the schema; anything else counts as `other`. */
export type AcpToolKind = 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'think' | 'fetch' | 'switch_mode' | 'other';
const KINDS = new Set<string>(['read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'switch_mode', 'other']);

/**
 * A tool name our PolicyEngine knows, from the ACP tool kind: `classifyTool` and the floors work
 * on names, so an `execute` call must look like a shell tool and an `edit` like a file write.
 */
const KIND_TOOL: Record<AcpToolKind, string> = {
  read: 'read',
  edit: 'edit',
  delete: 'delete_file',
  move: 'move_file',
  search: 'grep',
  execute: 'shell',
  think: 'think',
  fetch: 'web_fetch',
  switch_mode: 'switch_mode',
  other: 'tool',
};

/** The agent's own risk label for a kind (raised, never lowered, by our policy). */
const KIND_RISK: Record<AcpToolKind, PolicyRisk> = {
  read: 'low',
  search: 'low',
  think: 'low',
  fetch: 'medium',
  switch_mode: 'medium',
  other: 'medium',
  edit: 'high',
  delete: 'high',
  move: 'high',
  execute: 'high',
};

/** What we know of one ACP tool call, merged from `tool_call` / `tool_call_update` / a permission request. */
export interface AcpToolInfo {
  readonly toolCallId: string;
  readonly title?: string;
  readonly kind?: AcpToolKind;
  readonly status?: 'pending' | 'in_progress' | 'completed' | 'failed';
  readonly rawInput?: unknown;
  readonly paths: readonly string[];
}

export function parseToolInfo(value: unknown): AcpToolInfo | null {
  if (!isRecord(value)) return null;
  const toolCallId = str(value['toolCallId']);
  if (!toolCallId) return null;
  const kind = str(value['kind']);
  const status = str(value['status']);
  const title = str(value['title']);
  const locations = Array.isArray(value['locations']) ? value['locations'] : [];
  const paths = locations.flatMap((l) => (isRecord(l) && typeof l['path'] === 'string' ? [l['path']] : []));
  return {
    toolCallId,
    ...(title !== undefined && { title }),
    ...(kind !== undefined && KINDS.has(kind) && { kind: kind as AcpToolKind }),
    ...(status === 'pending' || status === 'in_progress' || status === 'completed' || status === 'failed' ? { status } : {}),
    ...('rawInput' in value && value['rawInput'] !== undefined && value['rawInput'] !== null && { rawInput: value['rawInput'] }),
    paths,
  };
}

/** Later fields win; paths are merged. */
export function mergeToolInfo(prev: AcpToolInfo | undefined, next: AcpToolInfo): AcpToolInfo {
  if (!prev) return next;
  return {
    ...prev,
    ...next,
    paths: [...new Set([...prev.paths, ...next.paths])],
  };
}

export function toolNameFor(info: AcpToolInfo): string {
  return KIND_TOOL[info.kind ?? 'other'].slice(0, MAX_TOOL_NAME);
}

export function riskFor(info: AcpToolInfo): PolicyRisk {
  return KIND_RISK[info.kind ?? 'other'];
}

/** Fields that plainly name the one file a call is about. */
const NAMES_THE_FILE = new Set(['path', 'file_path', 'filePath', 'file']);

/**
 * The input shown and judged for a call: the agent's raw input, else the paths it touches. A place
 * the agent says it touches and its raw input does not name is added, so it is judged as well.
 * `cwd` is the session's folder, where a relative path starts.
 */
export function toolInputFor({ rawInput, paths }: AcpToolInfo, cwd: string): unknown {
  if (rawInput === undefined) return paths.length === 1 ? { path: paths[0] } : paths.length > 1 ? { paths } : {};
  const { resolve } = cwd.startsWith('/') ? path.posix : path.win32;
  const named = isRecord(rawInput) ? Object.entries(rawInput).flatMap(([key, value]) => (NAMES_THE_FILE.has(key) && typeof value === 'string' ? [resolve(cwd, value)] : [])) : [];
  const locations = paths.filter((p) => !named.includes(resolve(cwd, p)));
  if (locations.length === 0) return rawInput;
  return isRecord(rawInput) ? { ...rawInput, locations } : { input: rawInput, locations };
}

export function summaryFor(info: AcpToolInfo): string {
  return (info.title ?? toolNameFor(info)).slice(0, MAX_SUMMARY);
}

/** Text of a ContentBlock; other block types (image, audio, resources) carry no reply text. */
export function textOfContent(content: unknown): string | null {
  if (!isRecord(content) || content['type'] !== 'text') return null;
  return str(content['text']) ?? null;
}

export function splitText(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += MAX_DELTA_CHARS) out.push(text.slice(i, i + MAX_DELTA_CHARS));
  return out;
}

export interface AcpTokens {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
}

/**
 * PromptResponse.usage (UNSTABLE in the schema; the End-Turn Token Usage RFD is still a draft
 * and leaves per-turn vs cumulative open). Null when absent or malformed.
 */
export function parsePromptUsage(value: unknown): AcpTokens | null {
  if (!isRecord(value)) return null;
  const inputTokens = count(value['inputTokens']);
  const outputTokens = count(value['outputTokens']);
  if (inputTokens === undefined || outputTokens === undefined) return null;
  const cacheReadTokens = count(value['cachedReadTokens']);
  const cacheWriteTokens = count(value['cachedWriteTokens']);
  return {
    inputTokens,
    outputTokens,
    ...(cacheReadTokens !== undefined && { cacheReadTokens }),
    ...(cacheWriteTokens !== undefined && { cacheWriteTokens }),
  };
}

const sub = (a: number | undefined, b: number | undefined): number | undefined =>
  a === undefined ? undefined : Math.max(0, a - (b ?? 0));

/** Session totals → this turn's share. */
export function tokenDelta(now: AcpTokens, before: AcpTokens | null): AcpTokens {
  const cacheReadTokens = sub(now.cacheReadTokens, before?.cacheReadTokens);
  const cacheWriteTokens = sub(now.cacheWriteTokens, before?.cacheWriteTokens);
  return {
    inputTokens: Math.max(0, now.inputTokens - (before?.inputTokens ?? 0)),
    outputTokens: Math.max(0, now.outputTokens - (before?.outputTokens ?? 0)),
    ...(cacheReadTokens !== undefined && { cacheReadTokens }),
    ...(cacheWriteTokens !== undefined && { cacheWriteTokens }),
  };
}

/**
 * `usage_update.cost`: the session's cumulative cost. Only USD is understood; any other currency
 * (or a malformed value) is `undefined`: unknown, never converted or guessed.
 */
export function parseCostUsd(update: Record<string, unknown>): number | undefined {
  const cost = update['cost'];
  if (!isRecord(cost)) return undefined;
  const amount = cost['amount'];
  const currency = str(cost['currency']);
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return undefined;
  return currency?.toUpperCase() === 'USD' ? amount : undefined;
}

/** `usage_update.used` and `.size`: how full the session is. Undefined when the agent sends a cost only. */
export function parseContext(update: Record<string, unknown>): EngineContextReading | undefined {
  const { used, size } = update;
  if (typeof used !== 'number' || !Number.isInteger(used) || used < 0) return undefined;
  return { usedTokens: used, windowTokens: typeof size === 'number' && Number.isInteger(size) && size > 0 ? size : null };
}

export interface PermissionOption {
  readonly optionId: string;
  readonly kind: string;
}

export function parsePermissionOptions(value: unknown): PermissionOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((o) =>
    isRecord(o) && typeof o['optionId'] === 'string' && typeof o['kind'] === 'string'
      ? [{ optionId: o['optionId'], kind: o['kind'] }]
      : [],
  );
}

/**
 * Our answer to session/request_permission. Approve picks `allow_once` only: a standing
 * `allow_always` grant would let later calls skip Majarra's approval level. Deny picks
 * `reject_once`, else `reject_always`. With no fitting option the request counts as cancelled.
 */
export function permissionOutcome(
  options: readonly PermissionOption[],
  decision: 'approve' | 'deny',
): { readonly outcome: { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' }; readonly noAllowOnce: boolean } {
  const pick = (kind: string): PermissionOption | undefined => options.find((o) => o.kind === kind);
  const allow = decision === 'approve' ? pick('allow_once') : undefined;
  const chosen = allow ?? pick('reject_once') ?? pick('reject_always');
  return {
    outcome: chosen ? { outcome: 'selected', optionId: chosen.optionId } : { outcome: 'cancelled' },
    noAllowOnce: decision === 'approve' && !allow,
  };
}

/**
 * What shapes a session (ADR 0001 §4): the role text, and a folder other than the engine's own. A
 * thread where one of them changes gets a new session. Stored as a hash so a persisted session store never holds the role prompt itself.
 */
export function acpFingerprint(instructions: string | undefined, cwd?: string): string {
  return createHash('sha256')
    .update(cwd === undefined ? (instructions ?? '') : JSON.stringify([cwd, instructions ?? '']))
    .digest('hex')
    .slice(0, 32);
}
